import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { dataTick } from "../src/automation/tick.js";
import { buildDailyBar, istDateOf, rebuildDailyBars } from "../src/market/bars.js";
import { chartHistory } from "../src/market/history.js";
import { dispatchPending } from "../src/queue/dispatch.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

async function reset(): Promise<void> {
  for (const table of [
    "jobs",
    "slots",
    "daily_bars",
    "price_alerts",
    "subscriptions",
    "chats",
    "snapshots",
    "metal_prices",
    "fx_rates",
    "live_quote",
  ]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
}

async function addSubscriber(chatId: number, cadence = "hourly"): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare("INSERT INTO chats (chat_id, chat_type, status, created_at) VALUES (?, 'private', 'active', ?)")
    .bind(chatId, now)
    .run();
  await db
    .prepare(
      "INSERT INTO subscriptions (chat_id, metals, cadence, enabled, updated_at) VALUES (?, '[\"gold\",\"silver\"]', ?, 1, ?)",
    )
    .bind(chatId, cadence, now)
    .run();
}

let nextId = 20000;
async function addSnapshot(capturedAt: string, goldPerGram: number): Promise<void> {
  const id = nextId++;
  await db
    .prepare(
      "INSERT INTO snapshots (id, event_type, captured_at, base_currency, output_currency, market_open, market_status, feed_status) VALUES (?, ?, ?, 'USD', 'INR', 1, 'OPEN', 'LIVE')",
    )
    .bind(id, "chart_update", capturedAt)
    .run();
  await db
    .prepare(
      "INSERT INTO metal_prices (snapshot_id, symbol, usd_per_oz, inr_per_gram, inr_per_10g, provider, provider_updated_at, feed_status) VALUES (?, 'XAU', 30, ?, ?, 'gold-api.com', ?, 'LIVE')",
    )
    .bind(id, goldPerGram, goldPerGram * 10, capturedAt)
    .run();
}

function stubFeed(goldUsd: number, observedAt: Date) {
  const body = (price: number, symbol: string) =>
    new Response(JSON.stringify({ symbol, price, updatedAt: observedAt.toISOString(), exchangeRate: 92.6 }), {
      status: 200,
    });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/price/XAU")) return body(goldUsd, "XAU");
    if (url.endsWith("/price/XAG")) return body(43.23, "XAG");
    if (url.endsWith("/price/XAU/INR")) {
      return new Response(JSON.stringify({ exchangeRate: 92.6, updatedAt: observedAt.toISOString() }), {
        status: 200,
      });
    }
    return new Response("not found", { status: 404 });
  });
}

beforeEach(async () => {
  await reset();
  vi.unstubAllGlobals();
});

describe("S6.1 daily bars agree with a recomputation from snapshots", () => {
  it("takes open, high, low and close from the day's snapshots, in order", async () => {
    await addSnapshot("2026-12-03T00:00:00.000Z", 100);
    await addSnapshot("2026-12-03T04:00:00.000Z", 110);
    await addSnapshot("2026-12-03T08:00:00.000Z", 90);
    await addSnapshot("2026-12-03T12:00:00.000Z", 105);

    expect(istDateOf(new Date("2026-12-03T00:00:00.000Z"))).toBe("2026-12-03");
    await buildDailyBar(workerEnv, "2026-12-03");

    const bar = await db
      .prepare("SELECT * FROM daily_bars WHERE bar_date = '2026-12-03' AND symbol = 'XAU'")
      .first<{ open_inr_per_gram: number; high_inr_per_gram: number; low_inr_per_gram: number; close_inr_per_gram: number; samples: number }>();
    expect(bar).toMatchObject({
      open_inr_per_gram: 100,
      high_inr_per_gram: 110,
      low_inr_per_gram: 90,
      close_inr_per_gram: 105,
      samples: 4,
    });
  });

  it("is idempotent when the same day is rebuilt", async () => {
    await addSnapshot("2026-12-03T00:00:00.000Z", 100);
    await addSnapshot("2026-12-03T06:00:00.000Z", 120);
    await rebuildDailyBars(workerEnv, 2, new Date("2026-12-03T10:00:00Z"));
    await rebuildDailyBars(workerEnv, 2, new Date("2026-12-03T10:00:00Z"));

    const count = await db
      .prepare("SELECT COUNT(*) AS n FROM daily_bars WHERE bar_date = '2026-12-03' AND symbol = 'XAU'")
      .first<{ n: number }>();
    expect(count?.n).toBe(1);
  });
});

describe("S6.2 1Y explains itself instead of falling back", () => {
  it("returns a note when there are too few daily bars", async () => {
    for (let i = 1; i <= 5; i += 1) {
      await db
        .prepare("INSERT INTO daily_bars (bar_date, symbol, open_inr_per_gram, high_inr_per_gram, low_inr_per_gram, close_inr_per_gram, samples, created_at) VALUES (?, 'XAU', 100, 100, 100, 100, 10, ?)")
        .bind(`2026-11-0${i}`, new Date().toISOString())
        .run();
    }
    const series = await chartHistory(db, "1Y");
    expect(series?.labels).toHaveLength(0);
    expect(series?.note).toContain("at least 30");
  });
});

describe("S6.3 one digest per day per destination", () => {
  it("queues once at 09:00 IST even when the tick runs again", async () => {
    await addSubscriber(1201);
    await addSubscriber(1202);
    const digestNow = new Date("2026-12-03T03:30:00Z"); // 09:00 IST
    stubFeed(3600, digestNow);

    await dataTick(workerEnv, digestNow);
    await dataTick(workerEnv, digestNow);

    const rows = await db
      .prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'digest'")
      .first<{ n: number }>();
    expect(rows?.n).toBe(2);
  });

  it("does not send a digest to an alerts_only subscriber", async () => {
    await addSubscriber(1203, "alerts_only");
    const digestNow = new Date("2026-12-03T03:30:00Z");
    stubFeed(3600, digestNow);

    await dataTick(workerEnv, digestNow);
    const rows = await db
      .prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'digest'")
      .first<{ n: number }>();
    expect(rows?.n).toBe(0);
  });
});

describe("S6.4 a failing delivery produces one notice an hour, in plain language", () => {
  it("queues a single notice across repeated failed sweeps and leaks no detail", async () => {
    await addSubscriber(1204, "10m");
    const now = new Date("2026-12-03T15:20:00Z");
    stubFeed(3600, now);
    await dataTick(workerEnv, now);

    // Deliveries now fail with a retryable error.
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify({ ok: false, description: "Internal secret detail" }), { status: 500 }),
    );
    (workerEnv as unknown as { TELEGRAM_BOT_TOKEN: string }).TELEGRAM_BOT_TOKEN = "1:t";
    await dispatchPending(workerEnv, now);
    await db.prepare("UPDATE jobs SET next_attempt_at = ? WHERE kind = 'failure_notice'").bind(now.toISOString()).run();
    await dispatchPending(workerEnv, new Date(now.getTime() + 1000));

    const notices = await db
      .prepare("SELECT slot_key FROM jobs WHERE chat_id = 1204 AND kind = 'failure_notice'")
      .all<{ slot_key: string }>();
    expect(notices.results).toHaveLength(1);
    expect(notices.results?.[0].slot_key).toContain("failure_notice:1204:2026-12-03T15");

    const { generateText } = await import("../src/ai/generator.js");
    const generated = await generateText(
      workerEnv,
      { captured_at: now.toISOString(), metals: {}, market: {}, fx: {} } as never,
      "failure_notice",
      "failure_notice:1204",
      {},
    );
    expect(generated.text).toContain("/stop");
    expect(generated.text).not.toContain("Internal secret detail");
  });
});
