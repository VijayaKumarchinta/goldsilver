import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { dataTick } from "../src/automation/tick.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

async function reset(): Promise<void> {
  for (const table of ["jobs", "slots", "subscriptions", "chats", "snapshots", "metal_prices", "fx_rates", "live_quote"]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
}

async function addSubscriber(chatId: number, cadence: string): Promise<void> {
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

// IST :00 == UTC :30. Thursday 15:30Z is 21:00 IST and 10:30 New York (open).
const hourlyNow = new Date("2026-12-03T15:30:00Z");
const nextHour = new Date("2026-12-03T16:30:00Z");
const tenMinuteNow = new Date("2026-12-03T15:20:00Z");
const closeNow = new Date("2026-12-04T22:10:00Z"); // Friday after the 17:00 ET close
const stillClosed = new Date("2026-12-04T23:10:00Z");

beforeEach(async () => {
  await reset();
  vi.unstubAllGlobals();
});

describe("S1.1 hourly cadence is its own delivery", () => {
  it("sends an hourly subscriber one message per hour even when the price is flat", async () => {
    await addSubscriber(1, "hourly");
    stubFeed(3644.86, 43.23, new Date(hourlyNow.getTime() - 20_000));
    const first = await dataTick(workerEnv, hourlyNow);
    expect(first.queued).toBe(1);

    // Mark it sent so the change gate has a delivered baseline at this price.
    await db
      .prepare("UPDATE jobs SET status = 'sent', sent_at = ?")
      .bind(hourlyNow.toISOString())
      .run();

    // Next hour, identical price: the 10m gate sees no change, but the hourly
    // cadence must still deliver what the subscriber asked for.
    vi.unstubAllGlobals();
    stubFeed(3644.86, 43.23, new Date(nextHour.getTime() - 20_000));
    const second = await dataTick(workerEnv, nextHour);
    expect(second.queued).toBe(1);

    const hourlyJobs = await db
      .prepare("SELECT COUNT(*) AS n FROM jobs WHERE slot_key LIKE 'periodic:hourly:%'")
      .first<{ n: number }>();
    expect(hourlyJobs?.n).toBe(2);
  });

  it("does not put a 10-minute job on an hourly subscriber", async () => {
    await addSubscriber(1, "hourly");
    stubFeed(3644.86, 43.23, new Date(tenMinuteNow.getTime() - 20_000));

    const result = await dataTick(workerEnv, tenMinuteNow);
    expect(result.queued).toBe(0);

    const count = await db.prepare("SELECT COUNT(*) AS n FROM jobs").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });

  it("delivers to a 10m and an hourly subscriber separately in the same minute", async () => {
    await addSubscriber(1, "10m");
    await addSubscriber(2, "hourly");
    stubFeed(3644.86, 43.23, new Date(hourlyNow.getTime() - 20_000));

    const result = await dataTick(workerEnv, hourlyNow);
    expect(result.queued).toBe(2);

    const rows = await db
      .prepare("SELECT chat_id, slot_key FROM jobs ORDER BY chat_id")
      .all<{ chat_id: number; slot_key: string }>();
    expect(rows.results).toEqual([
      { chat_id: 1, slot_key: expect.stringContaining("periodic:10m:") },
      { chat_id: 2, slot_key: expect.stringContaining("periodic:hourly:") },
    ]);
  });
});

describe("S1.2 open/close notices are keyed by the calendar", () => {
  it("sends the open notice on a cold start with no previous tick", async () => {
    await addSubscriber(1, "open_close");
    stubFeed(3644.86, 43.23, new Date(hourlyNow.getTime() - 20_000));

    const result = await dataTick(workerEnv, hourlyNow);
    expect(result.market_status).toBe("OPEN");
    expect(result.queued).toBe(1);

    const row = await db
      .prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'market_open'")
      .first<{ n: number }>();
    expect(row?.n).toBe(1);
  });

  it("does not repeat the open notice within the same session", async () => {
    await addSubscriber(1, "open_close");
    stubFeed(3644.86, 43.23, new Date(hourlyNow.getTime() - 20_000));
    await dataTick(workerEnv, hourlyNow);

    vi.unstubAllGlobals();
    stubFeed(3644.86, 43.23, new Date(tenMinuteNow.getTime() - 20_000));
    const second = await dataTick(workerEnv, new Date("2026-12-03T15:40:00Z"));
    expect(second.queued).toBe(0);

    const row = await db
      .prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'market_open'")
      .first<{ n: number }>();
    expect(row?.n).toBe(1);
  });

  it("sends the closed notice on a cold start with no previous tick", async () => {
    await addSubscriber(1, "open_close");
    stubFeed(3644.86, 43.23, new Date(closeNow.getTime() - 20_000));

    const result = await dataTick(workerEnv, closeNow);
    expect(result.market_status).toBe("CLOSED");
    expect(result.queued).toBe(1);

    vi.unstubAllGlobals();
    stubFeed(3644.86, 43.23, new Date(stillClosed.getTime() - 20_000));
    const second = await dataTick(workerEnv, stillClosed);
    expect(second.queued).toBe(0);

    const row = await db
      .prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'market_closed'")
      .first<{ n: number }>();
    expect(row?.n).toBe(1);
  });
});
