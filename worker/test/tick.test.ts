import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { dataTick } from "../src/automation/tick.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

async function reset(): Promise<void> {
  for (const table of [
    "app_settings",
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

async function addSubscriber(chatId: number, cadence: string, metals = '["gold","silver"]'): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare("INSERT INTO chats (chat_id, chat_type, status, created_at) VALUES (?, 'private', 'active', ?)")
    .bind(chatId, now)
    .run();
  await db
    .prepare(
      "INSERT INTO subscriptions (chat_id, metals, cadence, enabled, updated_at) VALUES (?, ?, ?, 1, ?)",
    )
    .bind(chatId, metals, cadence, now)
    .run();
}

function stubFeed(goldUsd: number, silverUsd: number, observedAt: Date) {
  const body = (price: number, symbol: string) =>
    new Response(
      JSON.stringify({ symbol, price, updatedAt: observedAt.toISOString(), exchangeRate: 92.6 }),
      { status: 200 },
    );
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/price/XAU")) return body(goldUsd, "XAU");
    if (url.endsWith("/price/XAG")) return body(silverUsd, "XAG");
    if (url.endsWith("/price/XAU/INR")) {
      return new Response(
        JSON.stringify({ exchangeRate: 92.6, updatedAt: observedAt.toISOString() }),
        { status: 200 },
      );
    }
    return new Response("not found", { status: 404 });
  });
}

// Thursday 3 Dec 2026. IST is UTC+05:30.
const hourlySlot = new Date("2026-12-03T15:30:00Z"); // 21:00 IST, market open
const offSlot = new Date("2026-12-03T15:20:00Z"); // 20:50 IST
const morningSlot = new Date("2026-12-03T03:30:00Z"); // 09:00 IST
const eveningSlot = new Date("2026-12-03T17:30:00Z"); // 23:00 IST
const saturdayMorning = new Date("2026-12-12T03:30:00Z"); // 09:00 IST, weekend

beforeEach(async () => {
  await reset();
  vi.unstubAllGlobals();
});

describe("scheduled slots", () => {
  it("sends hourly on the hour inside the window, and nothing off the hour", async () => {
    await addSubscriber(1, "hourly");
    stubFeed(3644.86, 43.23, new Date(hourlySlot.getTime() - 20_000));

    const sent = await dataTick(workerEnv, hourlySlot);
    expect(sent.market_status).toBe("OPEN");
    expect(sent.queued).toBe(1);
    const jobs = await db.prepare("SELECT kind, slot_key FROM jobs").all<{ kind: string; slot_key: string }>();
    expect(jobs.results).toEqual([
      { kind: "periodic", slot_key: expect.stringContaining("periodic:hourly:") },
    ]);

    vi.unstubAllGlobals();
    stubFeed(3644.86, 43.23, new Date(offSlot.getTime() - 20_000));
    const skipped = await dataTick(workerEnv, offSlot);
    expect(skipped.queued).toBe(0);
  });

  it("sends the daily morning and evening messages to daily subscribers", async () => {
    await addSubscriber(1, "daily");
    stubFeed(3644.86, 43.23, new Date(morningSlot.getTime() - 20_000));
    const morning = await dataTick(workerEnv, morningSlot);
    expect(morning.queued).toBe(1);

    vi.unstubAllGlobals();
    stubFeed(3644.86, 43.23, new Date(eveningSlot.getTime() - 20_000));
    const evening = await dataTick(workerEnv, eveningSlot);
    expect(evening.queued).toBe(1);

    const kinds = await db.prepare("SELECT kind FROM jobs ORDER BY id").all<{ kind: string }>();
    expect(kinds.results).toEqual([{ kind: "daily_morning" }, { kind: "daily_evening" }]);
  });

  it("skips the daily message on a CLOSED day", async () => {
    await addSubscriber(1, "daily");
    stubFeed(3644.86, 43.23, new Date(saturdayMorning.getTime() - 20_000));
    const result = await dataTick(workerEnv, saturdayMorning);
    expect(result.market_status).toBe("CLOSED");
    expect(result.queued).toBe(0);
  });

  it("does not send at all while the operator has paused deliveries", async () => {
    await addSubscriber(1, "daily");
    await db
      .prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('paused', '1', ?)")
      .bind(new Date().toISOString())
      .run();
    stubFeed(3644.86, 43.23, new Date(morningSlot.getTime() - 20_000));
    const result = await dataTick(workerEnv, morningSlot);
    expect(result.paused).toBe(true);
    expect(result.queued).toBe(0);
  });

  it("stops at the daily message cap", async () => {
    await addSubscriber(1, "daily");
    (workerEnv as unknown as { DAILY_MESSAGE_CAP?: string }).DAILY_MESSAGE_CAP = "1";
    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO snapshots (id, event_type, captured_at, base_currency, output_currency)
         VALUES (900, 'periodic', ?, 'USD', 'INR')`,
      )
      .bind(now)
      .run();
    await db
      .prepare(
        `INSERT INTO jobs (chat_id, snapshot_id, kind, slot_key, payload, status, next_attempt_at, created_at, updated_at)
         VALUES (1, 900, 'daily_morning', 'old', '{}', 'sent', ?, ?, ?)`,
      )
      .bind(now, now, now)
      .run();

    stubFeed(3644.86, 43.23, new Date(morningSlot.getTime() - 20_000));
    const result = await dataTick(workerEnv, morningSlot);
    expect(result.queued).toBe(0);
    (workerEnv as unknown as { DAILY_MESSAGE_CAP?: string }).DAILY_MESSAGE_CAP = undefined;
  });

  it("keeps the previous quote when the provider fails", async () => {
    await addSubscriber(1, "hourly");
    stubFeed(3644.86, 43.23, new Date(hourlySlot.getTime() - 20_000));
    await dataTick(workerEnv, hourlySlot);

    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    const failed = await dataTick(workerEnv, new Date(hourlySlot.getTime() + 3_600_000));
    expect(failed.status).toBe("feed_unavailable");
    const live = await db
      .prepare("SELECT gold_usd_per_oz AS gold FROM live_quote WHERE id = 1")
      .first<{ gold: number }>();
    expect(live?.gold).toBeCloseTo(3644.86, 2);
  });
});

describe("move alerts", () => {
  it("alerts an alerts_only subscriber when a metal moved 1% in the last hour", async () => {
    await addSubscriber(1, "alerts_only");
    const now = new Date("2026-12-03T12:00:00Z");
    // Stored reading 60 minutes earlier, 2% below the current quote.
    const earlier = new Date(now.getTime() - 60 * 60_000);
    await db
      .prepare(
        `INSERT INTO snapshots (id, event_type, captured_at, base_currency, output_currency)
         VALUES (901, 'periodic', ?, 'USD', 'INR')`,
      )
      .bind(earlier.toISOString())
      .run();
    await db
      .prepare(
        `INSERT INTO metal_prices (snapshot_id, symbol, usd_per_oz, inr_per_gram, provider, provider_updated_at)
         VALUES (901, 'XAU', 4000, 9800, 'gold-api.com', ?)`,
      )
      .bind(earlier.toISOString())
      .run();

    stubFeed(4000, 43.23, new Date(now.getTime() - 20_000));
    const result = await dataTick(workerEnv, now);
    expect(result.alerts).toBe(1);

    const job = await db
      .prepare("SELECT kind, payload FROM jobs ORDER BY id DESC LIMIT 1")
      .first<{ kind: string; payload: string }>();
    expect(job?.kind).toBe("alert");
    expect(JSON.parse(job!.payload).reason).toContain("in the last hour");
  });
});
