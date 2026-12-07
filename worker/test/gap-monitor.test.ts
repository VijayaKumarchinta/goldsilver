import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { dataTick } from "../src/automation/tick.js";
import { detectDeliveryGap, expectedSlots, GAP_INTERVALS } from "../src/monitor/gap.js";
import { handleRequest } from "../src/routes.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

async function reset(): Promise<void> {
  for (const table of [
    "jobs",
    "slots",
    "price_alerts",
    "daily_bars",
    "subscriptions",
    "chats",
    "snapshots",
    "metal_prices",
    "fx_rates",
    "live_quote",
    "app_settings",
  ]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
}

async function addSubscriber(chatId: number, cadence = "10m"): Promise<void> {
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

async function markSlot(slotKey: string, at: Date): Promise<void> {
  await db
    .prepare("INSERT INTO slots (slot_key, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING")
    .bind(slotKey, at.toISOString())
    .run();
}

function stubFeed(observedAt: Date): void {
  const body = (price: number, symbol: string) =>
    new Response(JSON.stringify({ symbol, price, updatedAt: observedAt.toISOString(), exchangeRate: 92.6 }), {
      status: 200,
    });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/price/XAU")) return body(3600, "XAU");
    if (url.endsWith("/price/XAG")) return body(43.23, "XAG");
    if (url.endsWith("/price/XAU/INR")) {
      return new Response(JSON.stringify({ exchangeRate: 92.6, updatedAt: observedAt.toISOString() }), {
        status: 200,
      });
    }
    return new Response("not found", { status: 404 });
  });
}

// Thursday 15:20Z = 20:50 IST, an aligned 10-minute slot with the market open.
const now = new Date("2026-12-03T15:20:00Z");

beforeEach(async () => {
  await reset();
  vi.unstubAllGlobals();
});

describe("expectedSlots", () => {
  it("returns the aligned intervals before now, oldest first", () => {
    expect(expectedSlots(new Date("2026-12-03T15:20:00Z"), 10)).toEqual([
      "2026-12-03T14:50:00.000Z",
      "2026-12-03T15:00:00.000Z",
      "2026-12-03T15:10:00.000Z",
    ]);
    expect(expectedSlots(now, 10)).toHaveLength(GAP_INTERVALS);
  });
});

describe("delivery-gap monitor", () => {
  it("reports no gap when every interval was acted on", async () => {
    await addSubscriber(1401);
    for (const stamp of expectedSlots(now, 10)) {
      await markSlot(`periodic:10m:${stamp}`, now);
    }
    const status = await detectDeliveryGap(workerEnv, now, 10);
    expect(status.gap).toBe(false);
    expect(status.checked).toBe(3);
  });

  it("reports no gap on a flat day, because the tick records that it decided not to send", async () => {
    await addSubscriber(1402);
    for (const stamp of expectedSlots(now, 10)) {
      await markSlot(`unchanged:10m:${stamp}`, now);
    }
    const status = await detectDeliveryGap(workerEnv, now, 10);
    expect(status.gap).toBe(false);
  });

  it("reports a gap when snapshots flowed but no slot was claimed for three intervals", async () => {
    await addSubscriber(1403);
    // The incident: prices were captured every few minutes, nothing was delivered.
    for (let i = 0; i < 6; i += 1) {
      const at = new Date(now.getTime() - i * 5 * 60_000).toISOString();
      const id = 40000 + i;
      await db
        .prepare(
          "INSERT INTO snapshots (id, event_type, captured_at, base_currency, output_currency, market_open, market_status, feed_status) VALUES (?, 'chart_update', ?, 'USD', 'INR', 1, 'OPEN', 'LIVE')",
        )
        .bind(id, at)
        .run();
    }

    const status = await detectDeliveryGap(workerEnv, now, 10);
    expect(status.checked).toBe(3);
    expect(status.missing).toHaveLength(3);
    expect(status.gap).toBe(true);
  });

  it("skips cleanly with no subscribers or with the market closed", async () => {
    const noSubs = await detectDeliveryGap(workerEnv, now, 10);
    expect(noSubs.gap).toBe(false);
    expect(noSubs.skipped).toBe("no_subscribers");

    await addSubscriber(1404);
    // Saturday 2026-12-05 15:20Z: the market is shut.
    const weekend = new Date("2026-12-05T15:20:00Z");
    const closed = await detectDeliveryGap(workerEnv, weekend, 10);
    expect(closed.gap).toBe(false);
    expect(closed.skipped).toBe("market_closed");
  });
});

describe("the tick raises one alert per gap incident", () => {
  it("fires once, then stays quiet for the same incident", async () => {
    await addSubscriber(1405);
    stubFeed(now);

    const first = await dataTick(workerEnv, now);
    expect(first.gap).toBe(true);

    // A second tick inside the same outage must not alert again.
    stubFeed(now);
    const second = await dataTick(workerEnv, now);
    expect(second.gap).toBeFalsy();

    const alerts = await db
      .prepare("SELECT slot_key FROM slots WHERE slot_key LIKE 'gap:%'")
      .all<{ slot_key: string }>();
    expect(alerts.results).toHaveLength(1);
    expect(alerts.results?.[0].slot_key).toBe("gap:2026-12-03T14:50:00.000Z");
  });

  it("does not fire on a healthy tick that delivered", async () => {
    await addSubscriber(1406);
    for (const stamp of expectedSlots(now, 10)) {
      await markSlot(`periodic:10m:${stamp}`, now);
    }
    stubFeed(now);
    const tick = await dataTick(workerEnv, now);
    expect(tick.gap).toBeFalsy();
  });
});

describe("readiness carries the same signal", () => {
  it("reports delivery.gap on a read-only check", async () => {
    await addSubscriber(1407);
    const response = await handleRequest(
      new Request("https://example.com/api/health/ready"),
      workerEnv,
    );
    const body = (await response.json()) as {
      ready: boolean;
      delivery: { gap: boolean; missing: string[] } | null;
    };
    // The feed has no live quote in this test database, so readiness is
    // already false; what matters is that the gap is visible in the body.
    expect(body.delivery?.gap).toBe(true);
    expect(body.delivery?.missing).toHaveLength(3);
  });
});
