// The automation loop. One cron tick (every minute) replaces the APScheduler
// jobs, the leader lock and the external cron entirely:
//
//   1. fetch and store the quote;
//   2. archive a chart snapshot on the chart cadence;
//   3. fan out a delivery slot only when the market is open, both feeds and FX
//      are fresh, the price changed, and the slot is unclaimed;
//   4. send one closed notice when the market leaves OPEN;
//   5. let the caller run the delivery sweep.
//
// Slot ownership is decided by inserting the slot key into `slots`, whose
// primary key is the idempotency check. Two invocations in the same minute
// cannot both win, and a slot with no subscribers no longer raises an error.

import { num } from "../env.js";
import type { Env } from "../env.js";
import { fetchQuote } from "../providers/gold.js";
import { marketState, type MarketStatus } from "../market/calendar.js";
import { taxRates } from "../market/tax.js";
import { findAlertTargets } from "../market/anomaly.js";
import { messageSafe, type Snapshot } from "../market/snapshot.js";
import {
  feedStaleSeconds,
  holidaysFor,
  saveLiveQuote,
  saveSnapshot,
  todayOpen,
  snapshotFromQuote,
} from "../market/store.js";
import { enqueue, enqueueForCadence, lastDeliveredPrices } from "../queue/jobs.js";
import { istParts } from "../time.js";

const MIN_ASK_DAILY = 1;
const MAX_ASK_DAILY = 500;

function validateStartup(env: Env): void {
  if (env.ANOMALY_Z_THRESHOLD !== undefined) {
    const parsed = Number(env.ANOMALY_Z_THRESHOLD);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      console.warn("anomaly_threshold_invalid", String(env.ANOMALY_Z_THRESHOLD));
    }
  }
  if (env.SEND_RATE_PER_SEC !== undefined) {
    const parsed = Number(env.SEND_RATE_PER_SEC);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      console.warn("send_rate_invalid", String(env.SEND_RATE_PER_SEC));
    }
  }
  if (env.ASK_DAILY_LIMIT !== undefined) {
    const parsed = Number(env.ASK_DAILY_LIMIT);
    if (!Number.isFinite(parsed) || parsed < MIN_ASK_DAILY || parsed > MAX_ASK_DAILY) {
      console.warn("ask_daily_limit_invalid", String(env.ASK_DAILY_LIMIT));
    }
  }
}

export interface TickResult {
  status: "ok" | "feed_unavailable";
  captured_at?: string;
  snapshot_id?: number;
  market_status: MarketStatus;
  archived: boolean;
  slots: string[];
  queued: number;
  alerts: number;
  /** A slot that was due but skipped because prices had not moved. */
  unchanged?: boolean;
  feedError?: string;
}

export async function claimSlot(env: Env, slotKey: string, now: Date): Promise<boolean> {
  const result = await env.DB.prepare(
    "INSERT INTO slots (slot_key, created_at) VALUES (?, ?) ON CONFLICT (slot_key) DO NOTHING",
  )
    .bind(slotKey, now.toISOString())
    .run();
  return (result.meta.changes ?? 0) > 0;
}

/** True when the newest price differs from the last delivered one. */
async function priceChanged(env: Env, snapshot: Snapshot): Promise<boolean> {
  const last = await lastDeliveredPrices(env);
  if (!last) return true;
  const threshold = Number(env.MIN_PRICE_CHANGE_PERCENT ?? 0);
  const moved = (current: number | undefined, previous: number | undefined): boolean => {
    if (typeof current !== "number" || typeof previous !== "number" || previous <= 0) return true;
    if (current === previous) return false;
    if (!Number.isFinite(threshold) || threshold <= 0) return true;
    return (Math.abs(current - previous) / previous) * 100 >= threshold;
  };
  return (
    moved(snapshot.metals.XAU?.inr_per_gram, last.gold) ||
    moved(snapshot.metals.XAG?.inr_per_gram, last.silver)
  );
}

async function previousMarketStatus(env: Env): Promise<MarketStatus | null> {
  const row = await env.DB.prepare(
    "SELECT market_status FROM live_quote WHERE id = 1",
  ).first<{ market_status: string | null }>();
  const value = row?.market_status;
  return value === "OPEN" || value === "CLOSED" || value === "BREAK" ? value : null;
}

export async function dataTick(env: Env, now: Date = new Date()): Promise<TickResult> {
  const state = marketState(now, holidaysFor(env));
  const result: TickResult = {
    status: "ok",
    market_status: state.status,
    archived: false,
    slots: [],
    queued: 0,
    alerts: 0,
  };

  const before = await previousMarketStatus(env);

  let snapshot: Snapshot | null = null;
  try {
    // A successful HTTP response is not enough: the provider quote itself must
    // be fresh, and the FX rate must be usable before INR values are published.
    const quote = await fetchQuote(
      fetch,
      feedStaleSeconds(env),
      num(env.FX_STALE_SECONDS, 300),
      10_000,
      now,
    );
    await saveLiveQuote(env.DB, quote, {
      marketStatus: state.status,
      feedStatus: "LIVE",
      tax: taxRates(env),
    });
    const opens = await todayOpen(env.DB, now);
    snapshot = snapshotFromQuote(env, quote, opens, now);
    result.captured_at = snapshot.captured_at;
  } catch (error) {
    // Keep the previous quote in place; the feed-health block tells the
    // dashboard how stale it is. Never overwrite a good reading with nothing.
    result.status = "feed_unavailable";
    result.feedError = (error as Error).message.slice(0, 120);
    return result;
  }

  if (!messageSafe(snapshot)) return result;

  const interval = num(env.UPDATE_INTERVAL_MINUTES, 10);
  const chartEvery = num(env.CHART_SNAPSHOT_MINUTES, 5);
  const ist = istParts(now);
  const minute = ist.minute;

  // Chart history is written on its own cadence, but not on a minute that is
  // already writing a delivery snapshot.
  const periodicDue = minute % interval === 0;
  if (!periodicDue && minute % chartEvery === 0) {
    await saveSnapshot(env, snapshot, "chart_update");
    result.archived = true;
  }

  // Scheduled updates need an open market, live feeds, a fresh FX rate (both
  // enforced by the successful fetch above), a changed price and a free slot.
  if (periodicDue && state.status === "OPEN") {
    const changed = await priceChanged(env, snapshot);
    if (changed) {
      const slotTime = new Date(Math.floor(now.getTime() / (interval * 60_000)) * interval * 60_000);
      const slotKey = `periodic:${interval}m:${slotTime.toISOString()}`;
      const delivered = await deliver(env, snapshot, now, slotKey, `${interval}m`, "periodic");
      if (delivered) {
        result.slots.push(slotKey);
        result.snapshot_id = delivered.snapshotId;
        result.queued += delivered.queued;
        result.alerts = await fanOutAlerts(env, snapshot, delivered.snapshotId, now);
      }

      if (ist.minute === 0) {
        const hourlySlot = `periodic:hourly:${slotTime.toISOString()}`;
        const hourly = await deliver(env, snapshot, now, hourlySlot, "hourly", "periodic");
        if (hourly) {
          result.slots.push(hourlySlot);
          result.queued += hourly.queued;
        }
      }
    } else {
      result.unchanged = true;
    }
  }

  // Exactly one notice per market transition. The closure's start time is the
  // slot key, so a restart mid-closure cannot repeat it.
  if (before === "OPEN" && state.status !== "OPEN") {
    const slotKey = `market_closed:${state.closed_since ?? now.toISOString().slice(0, 13)}`;
    const delivered = await deliver(env, snapshot, now, slotKey, "open_close", "market_closed");
    if (delivered) {
      result.slots.push(slotKey);
      result.queued += delivered.queued;
    }
  } else if (before !== null && before !== "OPEN" && state.status === "OPEN") {
    const slotKey = `market_open:${now.toISOString().slice(0, 13)}`;
    const delivered = await deliver(env, snapshot, now, slotKey, "open_close", "market_open");
    if (delivered) {
      result.slots.push(slotKey);
      result.queued += delivered.queued;
    }
  }

  return result;
}

/**
 * Claim one slot, store the snapshot it will deliver, and queue the jobs.
 * Returns null when another invocation already owns the slot.
 */
async function deliver(
  env: Env,
  snapshot: Snapshot,
  now: Date,
  slotKey: string,
  cadence: string,
  kind: string,
): Promise<{ snapshotId: number; queued: number } | null> {
  if (!(await claimSlot(env, slotKey, now))) return null;
  const snapshotId = await saveSnapshot(env, snapshot, kind);
  const queued = await enqueueForCadence(env, cadence, snapshotId, kind, slotKey, now);
  return { snapshotId, queued };
}

async function fanOutAlerts(
  env: Env,
  snapshot: Snapshot,
  snapshotId: number,
  now: Date,
): Promise<number> {
  const targets = await findAlertTargets(env, snapshot, now);
  // One alert per chat per symbol per hour. The hour bucket in the slot key
  // gives the cooldown through the queue's own unique constraint, so a move
  // that stays anomalous is not re-sent every ten minutes.
  const bucket = now.toISOString().slice(0, 13);
  let created = 0;
  for (const target of targets) {
    const ok = await enqueue(env, {
      chatId: target.chat_id,
      snapshotId,
      kind: "alert",
      slotKey: `alert:${target.symbol}:${bucket}`,
      payload: {
        symbol: target.symbol,
        z_score: target.z_score,
        reason: target.reason,
        metals: target.metals,
      },
      now,
    });
    if (ok) created += 1;
  }
  return created;
}
