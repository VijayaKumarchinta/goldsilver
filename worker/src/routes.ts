// HTTP surface. The market routes are public (the dashboard is a public page);
// logs, stats and the webhook are guarded.

import { round2 } from "./db.js";
import { num } from "./env.js";
import type { Env } from "./env.js";
import { adminAllowed, json, preflight } from "./http.js";
import { handleUpdate } from "./bot/router.js";
import { activeChatCount, countByCadence } from "./bot/store.js";
import { marketState, nextUpdateAt, parseHolidays } from "./market/calendar.js";
import { chartHistory, CHART_RANGES } from "./market/history.js";
import { calculate, GRAMS_PER_UNIT, isPurity, isWeightUnit } from "./market/calc.js";
import { appConfig } from "./config.js";
import { setPaused } from "./settings.js";
import { todayStats } from "./market/bars.js";
import { detectDeliveryGap, type GapStatus } from "./monitor/gap.js";
import { purityRows } from "./market/purity.js";
import type { Snapshot } from "./market/snapshot.js";
import { feedHealth, latestSnapshot } from "./market/store.js";
import { lastJobSummary, lastSentAt, pendingCount, recentJobs } from "./queue/jobs.js";
import { getMe } from "./telegram/api.js";
import { formatIstTime, formatIstWeekday } from "./time.js";

function quoteBody(metal: Snapshot["metals"]["XAU"] | undefined) {
  if (!metal) return null;
  return {
    // Existing shape, kept so older clients keep working.
    open: metal.open_per_10g === undefined || metal.open_per_10g === null
      ? null
      : round2(metal.open_per_10g),
    close: round2(metal.inr_per_10g),
    usd_per_oz: round2(metal.usd_per_oz),
    inr_per_gram: round2(metal.inr_per_gram),
    updated_at: metal.updated_at,
    source: metal.source,
    live: metal.live,
    estimated: false,
    spot_inr_per_10g: round2(metal.inr_per_10g),
    // International spot payload.
    usd_oz: round2(metal.usd_per_oz),
    inr_gram: round2(metal.inr_per_gram),
    inr_10g: round2(metal.inr_per_10g),
    // Indian landed price: import duty and GST applied on the backend.
    inr_tax_gram: round2(metal.tax_inr_per_gram),
    inr_tax_10g: round2(metal.tax_inr_per_10g),
    tax_percent: metal.tax_percent,
    observed_at: metal.updated_at,
    feed_status: metal.feed_status,
  };
}

function redact(env: Env, value: string | null): string | null {
  if (!value) return null;
  let text = value;
  if (env.TELEGRAM_BOT_TOKEN) text = text.split(env.TELEGRAM_BOT_TOKEN).join("[redacted]");
  text = text.replace(/https?:\/\/api\.telegram\.org\/bot[^\s/]+/g, "Telegram API");
  return text.slice(0, 240);
}

async function deliveryStatus(env: Env) {
  const interval = num(env.UPDATE_INTERVAL_MINUTES, 10);
  const [pending, lastSent, lastJob] = await Promise.all([
    pendingCount(env),
    lastSentAt(env),
    lastJobSummary(env),
  ]);
  return {
    pending_count: pending,
    last_sent_at: lastSent,
    // Market-aware: while closed, the next check is the first slot after the
    // next open, never a slot inside a closure.
    next_send_at: nextUpdateAt(new Date(), interval, marketState(new Date(), parseHolidays(env.MARKET_HOLIDAYS))),
    interval_minutes: interval,
    // Report what actually happened to the newest job; a hardcoded null made
    // the dashboard claim "Delivered" through a failing or stuck queue.
    last_periodic_attempt_at: lastJob?.updated_at ?? lastSent,
    last_periodic_status: lastJob?.status ?? null,
    last_periodic_error: redact(env, lastJob?.last_error ?? null),
    last_periodic_sent_at: lastSent,
  };
}

/**
 * POST /api/admin/config  {"paused": true}
 *
 * The token is the existing ADMIN_TOKEN, so the dashboard and /api/admin/stats
 * are protected by one credential rather than two. An unset token means the
 * endpoint is off, not open.
 */
async function adminConfig(env: Env, request: Request): Promise<Response> {
  const allowed = adminAllowed(env, request);
  if (allowed === "unconfigured") return json(env, { error: "ADMIN_TOKEN is not configured" }, 503, request);
  if (!allowed) return json(env, { error: "forbidden" }, 403, request);

  let body: { paused?: unknown };
  try {
    body = (await request.json()) as { paused?: unknown };
  } catch {
    return json(env, { error: "invalid_json" }, 400, request);
  }

  if (body.paused !== undefined) {
    if (typeof body.paused !== "boolean") {
      return json(env, { error: "paused must be true or false" }, 400, request);
    }
    await setPaused(env, body.paused);
  }

  return json(env, await appConfig(env), 200, request);
}

/**
 * GET /api/calc?price=155000&unit=10g&qty=1&purity=22K&making=8&gst=3
 *
 * The same arithmetic the bot uses. `price` is INR per gram of fine metal;
 * when omitted, the current gold price is used.
 */
async function jewelleryCalc(env: Env, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const params = url.searchParams;

  const unit = (params.get("unit") ?? "g").toLowerCase();
  if (!isWeightUnit(unit)) {
    return json(env, { error: "unsupported_unit", supported: Object.keys(GRAMS_PER_UNIT) }, 400, request);
  }

  let purity = null;
  const purityRaw = params.get("purity");
  if (purityRaw !== null) {
    const normalised = /k$/i.test(purityRaw) ? purityRaw.toUpperCase() : `${purityRaw.toUpperCase()}K`;
    if (!isPurity(normalised)) {
      return json(env, { error: "unsupported_purity", supported: ["24K", "22K", "18K"] }, 400, request);
    }
    purity = normalised;
  }

  let pricePerGram = Number(params.get("price"));
  if (!Number.isFinite(pricePerGram) || pricePerGram <= 0) {
    const snapshot = await latestSnapshot(env);
    pricePerGram = snapshot?.metals.XAU?.inr_per_gram ?? Number.NaN;
  }
  if (!Number.isFinite(pricePerGram) || pricePerGram <= 0) {
    return json(env, { error: "price_required" }, 400, request);
  }

  const quantity = Number(params.get("qty") ?? "1");
  if (!Number.isFinite(quantity) || quantity <= 0) {
    return json(env, { error: "invalid_quantity" }, 400, request);
  }

  const makingPct = Number(params.get("making") ?? "0");
  const gstRaw = params.get("gst");
  const gstPct = gstRaw === null ? Number(env.GST_PERCENT ?? "0") : Number(gstRaw);

  const result = calculate({
    pricePerGram,
    quantity,
    unit,
    purity: purity ?? undefined,
    makingPct: Number.isFinite(makingPct) ? makingPct : 0,
    gstPct: Number.isFinite(gstPct) ? gstPct : 0,
  });
  return json(env, { ...result, pricePerGram, unit, quantity }, 200, request);
}

async function pricesLatest(env: Env, request: Request): Promise<Response> {
  const snapshot = await latestSnapshot(env);
  if (!snapshot?.metals.XAU || !snapshot.metals.XAG) {
    return json(env, { error: "No current or saved market prices are available" }, 503, request);
  }
  return json(env, {
    gold: quoteBody(snapshot.metals.XAU),
    silver: quoteBody(snapshot.metals.XAG),
    fx: {
      // Four decimals: the same precision the Telegram message prints.
      USD_INR: Math.round(snapshot.fx.USD_INR * 10_000) / 10_000,
      provider: snapshot.fx.FX_PROVIDER ?? null,
      observed_at: snapshot.fx.FX_OBSERVED_AT ?? null,
      freshness: snapshot.fx.FX_FRESHNESS ?? null,
    },
    market_open: snapshot.market_open,
    market: {
      international_spot_status: snapshot.market.status,
      closed_reason: snapshot.market.closed_reason,
      next_open_at: snapshot.market.next_open_at,
      next_update_at: snapshot.market.next_update_at,
      // IST labels computed once here so no client does time arithmetic.
      next_open_ist: snapshot.market.next_open_at
        ? formatIstWeekday(snapshot.market.next_open_at)
        : null,
      next_update_ist: formatIstTime(snapshot.market.next_update_at),
    },
    captured_at: snapshot.captured_at,
    feed: await feedHealth(env),
  }, 200, request);
}

async function purity(env: Env, request: Request): Promise<Response> {
  const snapshot = await latestSnapshot(env);
  const gold = snapshot?.metals.XAU?.inr_per_gram;
  const silver = snapshot?.metals.XAG?.inr_per_gram;
  if (typeof gold !== "number" || typeof silver !== "number") {
    return json(env, { error: "No current market prices are available" }, 503, request);
  }
  return json(env, {
    purity: purityRows(gold * 10, silver * 10),
    gold_24k_per_10g: round2(gold * 10).toFixed(2),
    silver_per_10g: round2(silver * 10).toFixed(2),
  }, 200, request);
}

async function logs(env: Env, request: Request): Promise<Response> {
  // The dashboard is a public page and cannot hold ADMIN_TOKEN, so the log is
  // readable without it. Identity fields are only added for an authenticated
  // caller; the status history itself is not sensitive.
  const detailed = adminAllowed(env, request) === true;

  const rows = await recentJobs(env, 50);
  const status = await deliveryStatus(env);
  if (rows.length === 0) return json(env, { logs: [], source: "db", ...status }, 200, request);

  const entries = rows.map((row) => {
    let note = "";
    if (row.status === "failed" && row.attempts >= 3) {
      note = `Delivery failed after ${row.attempts} attempts`;
    } else if (row.attempts > 1) {
      note = `${row.attempts - 1} retry`;
    }
    // The job payload records what was actually queued for this subscriber.
    // The subscription row is only a fallback: it can still hold a legacy
    // empty selection that delivery normalized at enqueue time.
    let metals: string[] = [];
    try {
      const queued = row.payload ? (JSON.parse(row.payload) as { metals?: unknown }).metals : null;
      metals = Array.isArray(queued)
        ? queued.filter((metal): metal is string => typeof metal === "string")
        : row.metals
          ? JSON.parse(row.metals)
          : [];
    } catch {
      metals = [];
    }
    return {
      id: row.id,
      kind: row.kind,
      event_type: row.kind,
      chat_type: detailed ? row.chat_type : null,
      username: detailed ? row.username : null,
      destination: detailed
        ? row.username
          ? `@${row.username}`
          : `chat ${String(row.chat_id).slice(-4)}`
        : "Telegram",
      metals,
      cadence: row.cadence,
      sub_enabled: row.enabled === 1,
      status: row.status,
      attempts: row.attempts,
      created_at: row.created_at,
      updated_at: row.updated_at,
      sent_at: row.status === "sent" ? row.sent_at : null,
      note,
      last_error: redact(env, row.last_error),
    };
  });

  return json(env, { logs: entries, source: "db", ...status }, 200, request);
}

async function adminStats(env: Env, request: Request): Promise<Response> {
  const allowed = adminAllowed(env, request);
  if (allowed === "unconfigured") return json(env, { error: "ADMIN_TOKEN is not configured" }, 503, request);
  if (!allowed) return json(env, { error: "forbidden" }, 403, request);

  const byCadence = await countByCadence(env);
  const status = await deliveryStatus(env);
  const jobs = await recentJobs(env, 10);

  return json(env, {
    subscribers: {
      total: Object.values(byCadence).reduce((sum, count) => sum + count, 0),
      by_cadence: byCadence,
      active_chats: await activeChatCount(env),
    },
    queue: {
      pending: status.pending_count,
      last_sent_at: status.last_sent_at,
      last_periodic_sent_at: status.last_periodic_sent_at,
      next_send_at: status.next_send_at,
      interval_minutes: status.interval_minutes,
    },
    recent_jobs: jobs.map((job) => ({
      id: job.id,
      kind: job.kind,
      status: job.status,
      attempts: job.attempts,
      username: job.username,
      created_at: job.created_at,
    })),
  }, 200, request);
}

/** Ready means the database answers and the feed is not stale. */
async function ready(env: Env, request: Request): Promise<Response> {
  let db = true;
  try {
    await env.DB.prepare("SELECT 1").first();
  } catch {
    db = false;
  }
  const feed = db ? await feedHealth(env) : null;
  // Readiness also fails on a delivery gap: prices can be flowing while nothing
  // is being delivered, which is exactly the 46-hour failure. This is the
  // outside view of the same rule the tick applies, so it still works when the
  // cron is not running at all.
  const delivery: GapStatus | null = db
    ? await detectDeliveryGap(env).catch(() => null)
    : null;
  const isReady = db && feed !== null && !feed.stale && delivery !== null && !delivery.gap;
  return json(env, { ready: isReady, db, feed, delivery }, isReady ? 200 : 503, request);
}

async function telegramWebhook(env: Env, request: Request): Promise<Response> {
  if (!env.TELEGRAM_WEBHOOK_SECRET) {
    return json(env, { error: "webhook secret is not configured" }, 503, request);
  }
  // Telegram sends the secret as a query parameter on the POST URL, not a
  // header, so read it from the URL first and fall back to the header.
  let provided: string | null = request.url.includes("secret_token")
    ? new URL(request.url).searchParams.get("secret_token") ?? null
    : request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (!provided || provided !== env.TELEGRAM_WEBHOOK_SECRET) {
    return json(env, { error: "forbidden" }, 403, request);
  }

  let update: Record<string, unknown>;
  try {
    update = (await request.json()) as Record<string, unknown>;
  } catch {
    return json(env, { error: "invalid json" }, 400, request);
  }

  try {
    await handleUpdate(env, update);
  } catch (error) {
    // Telegram retries non-200 responses; a handler bug must not turn into an
    // update storm, so the failure is logged and acknowledged.
    console.error("telegram_update_failed", (error as Error).message);
  }
  return json(env, { ok: true }, 200, request);
}

async function telegramHealth(env: Env, request: Request): Promise<Response> {
  // Reports the bot's own username and whether a secret is configured; keep it
  // to operators rather than publishing it on the dashboard's origin.
  const allowed = adminAllowed(env, request);
  if (allowed === "unconfigured") return json(env, { error: "ADMIN_TOKEN is not configured" }, 503, request);
  if (!allowed) return json(env, { error: "forbidden" }, 403, request);

  const me = await getMe(env);
  return json(env, {
    token_configured: Boolean(env.TELEGRAM_BOT_TOKEN),
    bot_ok: me.ok,
    bot_username: me.username ?? null,
    bot_error: me.error ?? null,
    webhook_secret_configured: Boolean(env.TELEGRAM_WEBHOOK_SECRET),
    deliverable: me.ok,
  }, 200, request);
}

export async function handleRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "OPTIONS") return preflight(env, request);

  // Helper that includes the request for proper CORS origin reflection
  const jsonWithCors = (body: unknown, status = 200) => json(env, body, status, request);

  if (request.method === "GET") {
    switch (path) {
      case "/":
      case "/health": {
        let db = true;
        try {
          await env.DB.prepare("SELECT 1").first();
        } catch {
          db = false;
        }
        // The gap check is the only signal that survives a silent delivery
        // outage, so it belongs in the health body rather than only in logs.
        const delivery = await detectDeliveryGap(env).catch(() => null);
        return jsonWithCors(
          {
            status: db && !delivery?.gap ? "ok" : "degraded",
            db,
            feed: await feedHealth(env).catch(() => null),
            delivery,
            automation: "cron",
          },
          db ? 200 : 503,
        );
      }
      case "/api/prices/latest":
      case "/prices/latest":
        return pricesLatest(env, request);
      case "/api/prices/purity":
      case "/prices/purity":
        return purity(env, request);
      case "/api/logs":
      case "/logs":
        return logs(env, request);
      case "/api/admin/stats":
        return adminStats(env, request);
      case "/api/telegram/health":
        return telegramHealth(env, request);
      case "/api/health/ready":
        return ready(env, request);
      default:
        if (path.startsWith("/api/prices/chart/") || path.startsWith("/prices/chart/")) {
          // Both prefixes are served, and the dashboard calls the one without
          // /api (its base URL is the worker root). Stripping only the /api form
          // left the whole path as the range, which used to be hidden by the
          // silent 7D fallback and became a 400 when that fallback was removed.
          const range = path.replace(/^\/(?:api\/)?prices\/chart\//, "");
          const series = await chartHistory(env.DB, range);
          if (!series) {
            return jsonWithCors(
              { error: "unsupported_range", range, supported: CHART_RANGES },
              400,
            );
          }
          return jsonWithCors(series);
        }
        if (path === "/api/calc" || path === "/calc") {
          return jewelleryCalc(env, request);
        }
        if (path === "/api/config" || path === "/config") {
          return jsonWithCors(await appConfig(env));
        }
        if (path === "/api/prices/today" || path === "/prices/today") {
          return jsonWithCors(await todayStats(env));
        }
        return jsonWithCors({ error: "not found" }, 404);
    }
  }

  if (request.method === "POST" && path === "/api/admin/config") {
    return adminConfig(env, request);
  }

  if (request.method === "POST" && path === "/api/telegram/webhook") {
    return telegramWebhook(env, request);
  }

  return jsonWithCors({ error: "not found" }, 404);
}
