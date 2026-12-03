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

// Thursday 10:40 New York: open, and on the 10-minute grid.
const openNow = new Date("2026-12-03T15:10:00Z");
const nextOpenSlot = new Date("2026-12-03T15:20:00Z");
const closeNow = new Date("2026-12-04T22:10:00Z"); // Friday after the close
const stillClosed = new Date("2026-12-04T23:10:00Z");

beforeEach(async () => {
  await reset();
  vi.unstubAllGlobals();
});

describe("dataTick scheduling", () => {
  it("queues a periodic update while the market is open", async () => {
    await addSubscriber(1, "10m");
    stubFeed(3644.86, 43.23, new Date(openNow.getTime() - 20_000));

    const result = await dataTick(workerEnv, openNow);
    expect(result.status).toBe("ok");
    expect(result.market_status).toBe("OPEN");
    expect(result.queued).toBe(1);

    const jobs = await db
      .prepare("SELECT kind, status FROM jobs")
      .all<{ kind: string; status: string }>();
    expect(jobs.results).toEqual([{ kind: "periodic", status: "pending" }]);
  });

  it("does not queue when the price has not changed", async () => {
    await addSubscriber(1, "10m");
    stubFeed(3644.86, 43.23, new Date(openNow.getTime() - 20_000));

    await dataTick(workerEnv, openNow);
    await db
      .prepare("UPDATE jobs SET status = 'sent', sent_at = ?")
      .bind(openNow.toISOString())
      .run();

    vi.unstubAllGlobals();
    stubFeed(3644.86, 43.23, new Date(nextOpenSlot.getTime() - 20_000));
    const second = await dataTick(workerEnv, nextOpenSlot);
    expect(second.unchanged).toBe(true);
    expect(second.queued).toBe(0);
  });

  it("does queue when the price moved", async () => {
    await addSubscriber(1, "10m");
    stubFeed(3644.86, 43.23, new Date(openNow.getTime() - 20_000));
    await dataTick(workerEnv, openNow);
    await db
      .prepare("UPDATE jobs SET status = 'sent', sent_at = ?")
      .bind(openNow.toISOString())
      .run();

    vi.unstubAllGlobals();
    stubFeed(3650.0, 43.23, new Date(nextOpenSlot.getTime() - 20_000));
    const second = await dataTick(workerEnv, nextOpenSlot);
    expect(second.unchanged).toBeUndefined();
    expect(second.queued).toBe(1);
  });

  it("sends no scheduled update while the market is closed", async () => {
    await addSubscriber(1, "10m");
    stubFeed(3644.86, 43.23, new Date(closeNow.getTime() - 20_000));

    const result = await dataTick(workerEnv, closeNow);
    expect(result.market_status).toBe("CLOSED");
    expect(result.queued).toBe(0);
    const count = await db.prepare("SELECT COUNT(*) AS n FROM jobs").first<{ n: number }>();
    expect(count?.n).toBe(0);
  });

  it("sends exactly one closed notice per closure", async () => {
    await addSubscriber(1, "open_close");
    stubFeed(3644.86, 43.23, new Date(openNow.getTime() - 20_000));
    await dataTick(workerEnv, openNow); // establishes the OPEN state

    await db.prepare("DELETE FROM jobs").run();

    vi.unstubAllGlobals();
    stubFeed(3644.86, 43.23, new Date(closeNow.getTime() - 20_000));
    const first = await dataTick(workerEnv, closeNow);
    expect(first.queued).toBe(1);

    vi.unstubAllGlobals();
    stubFeed(3644.86, 43.23, new Date(stillClosed.getTime() - 20_000));
    const second = await dataTick(workerEnv, stillClosed);
    expect(second.queued).toBe(0);

    const closed = await db
      .prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'market_closed'")
      .first<{ n: number }>();
    expect(closed?.n).toBe(1);
  });

  it("keeps the previous quote and reports an unhealthy feed on provider failure", async () => {
    await addSubscriber(1, "10m");
    stubFeed(3644.86, 43.23, new Date(openNow.getTime() - 20_000));
    await dataTick(workerEnv, openNow);

    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    const failed = await dataTick(workerEnv, nextOpenSlot);

    expect(failed.status).toBe("feed_unavailable");
    expect(failed.queued).toBe(0);
    const live = await db
      .prepare("SELECT gold_usd_per_oz AS gold FROM live_quote WHERE id = 1")
      .first<{ gold: number }>();
    expect(live?.gold).toBeCloseTo(3644.86, 2);
  });
});
