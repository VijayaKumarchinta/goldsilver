import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { dataTick } from "../src/automation/tick.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

async function reset(): Promise<void> {
  for (const table of [
    "jobs",
    "slots",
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

async function addSubscriber(
  chatId: number,
  cadence: string,
  thresholdPct: number | null = null,
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare("INSERT INTO chats (chat_id, chat_type, status, created_at) VALUES (?, 'private', 'active', ?)")
    .bind(chatId, now)
    .run();
  await db
    .prepare(
      "INSERT INTO subscriptions (chat_id, metals, cadence, threshold_pct, enabled, updated_at) VALUES (?, '[\"gold\",\"silver\"]', ?, ?, 1, ?)",
    )
    .bind(chatId, cadence, thresholdPct, now)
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

/** Thursday 15:20Z = 20:50 IST, a 10-minute slot with the market open. */
const tenMinuteNow = new Date("2026-12-03T15:20:00Z");
const laterNow = new Date("2026-12-03T15:40:00Z");

async function jobs(chatId: number, kind?: string): Promise<Array<{ kind: string }>> {
  const where = kind ? "AND kind = ?" : "";
  const stmt = db.prepare(`SELECT kind FROM jobs WHERE chat_id = ${where ? "? " + where : "?"} ORDER BY id`);
  const bound = kind ? stmt.bind(chatId, kind) : stmt.bind(chatId);
  const rows = await bound.all<{ kind: string }>();
  return rows.results ?? [];
}

beforeEach(async () => {
  await reset();
  vi.unstubAllGlobals();
});

describe("S4.1 a price target fires once, independent of any slot", () => {
  it("sends one alert and disarms the target", async () => {
    await addSubscriber(901, "hourly");
    const now = new Date().toISOString();
    await db
      .prepare(
        "INSERT INTO price_alerts (chat_id, symbol, direction, level_inr_per_gram, created_at) VALUES (901, 'XAU', 'above', 1, ?)",
      )
      .bind(now)
      .run();

    stubFeed(3600, tenMinuteNow);
    await dataTick(workerEnv, tenMinuteNow);

    expect(await jobs(901, "price_target")).toHaveLength(1);
    const armed = await db
      .prepare("SELECT armed FROM price_alerts WHERE chat_id = 901")
      .first<{ armed: number }>();
    expect(armed?.armed).toBe(0);

    stubFeed(3610, laterNow);
    await dataTick(workerEnv, laterNow);
    expect(await jobs(901, "price_target")).toHaveLength(1);
  });
});

describe("S4.3 one chat's threshold does not suppress another's delivery", () => {
  it("delivers to the 0% chat and skips the 5% chat on a 1% move", async () => {
    await addSubscriber(902, "10m", 0);
    await addSubscriber(903, "10m", 5);

    stubFeed(3600, tenMinuteNow);
    await dataTick(workerEnv, tenMinuteNow);
    expect(await jobs(902, "periodic")).toHaveLength(1);
    expect(await jobs(903, "periodic")).toHaveLength(1);
    // The gate compares with the last *sent* message, so mark this delivery as
    // the sweep would; otherwise there is no baseline to measure against.
    await db
      .prepare("UPDATE jobs SET status = 'sent', sent_at = ? WHERE kind = 'periodic'")
      .bind(tenMinuteNow.toISOString())
      .run();

    // ~1% higher: above the 0% threshold, below the 5% one.
    stubFeed(3636, laterNow);
    await dataTick(workerEnv, laterNow);
    expect(await jobs(902, "periodic")).toHaveLength(2);
    expect(await jobs(903, "periodic")).toHaveLength(1);
  });
});

describe("S4.4 alerts_only is reachable", () => {
  it("evaluates a z-score for alerts_only without a periodic slot", async () => {
    await addSubscriber(904, "alerts_only");

    // A flat-ish 24h history so the z-score has a real deviation to measure.
    const base = tenMinuteNow.getTime();
    for (let i = 0; i < 20; i += 1) {
      const at = new Date(base - (20 - i) * 10 * 60_000).toISOString();
      const id = 5000 + i;
      await db
        .prepare(
          "INSERT INTO snapshots (id, event_type, captured_at, base_currency, output_currency, market_open, market_status, feed_status) VALUES (?, 'chart_update', ?, 'USD', 'INR', 1, 'OPEN', 'LIVE')",
        )
        .bind(id, at)
        .run();
      await db
        .prepare(
          "INSERT INTO metal_prices (snapshot_id, symbol, usd_per_oz, inr_per_gram, inr_per_10g, provider, provider_updated_at, feed_status) VALUES (?, 'XAU', 30, ?, ?, 'gold-api.com', ?, 'LIVE')",
        )
        .bind(id, i % 2 === 0 ? 100 : 102, (i % 2 === 0 ? 100 : 102) * 10, at)
        .run();
    }

    // A large move on a tick that is not a periodic slot for this subscriber.
    stubFeed(3900, tenMinuteNow);
    await dataTick(workerEnv, tenMinuteNow);

    expect(await jobs(904, "alert")).toHaveLength(1);
  });
});
