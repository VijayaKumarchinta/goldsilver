import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { dataTick } from "../src/automation/tick.js";
import { handleRequest } from "../src/routes.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

async function reset(): Promise<void> {
  for (const table of [
    "app_settings",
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
  ]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
}

async function addSubscriber(chatId: number): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare("INSERT INTO chats (chat_id, chat_type, status, created_at) VALUES (?, 'private', 'active', ?)")
    .bind(chatId, now)
    .run();
  await db
    .prepare(
      "INSERT INTO subscriptions (chat_id, metals, cadence, enabled, updated_at) VALUES (?, '[\"gold\"]', 'hourly', 1, ?)",
    )
    .bind(chatId, now)
    .run();
}

function stubFeed(now: Date): void {
  const body = (price: number, symbol: string) =>
    new Response(JSON.stringify({ symbol, price, updatedAt: now.toISOString() }), {
      status: 200,
    });
  const fxBody = { success: true, base: "USD", rates: { INR: 92.6 } };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/price/XAU")) return body(3600, "XAU");
    if (url.endsWith("/price/XAG")) return body(43.23, "XAG");
    if (url.includes("theratesapi.com")) {
      return new Response(JSON.stringify(fxBody), {
        status: 200,
        headers: new Headers({ "x-exchange-rate-date": now.toISOString().slice(0, 10) }),
      });
    }
    return new Response("not found", { status: 404 });
  });
}

function post(body: unknown, token?: string): Request {
  return new Request("https://example.com/api/admin/config", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { "X-Admin-Token": token } : {}),
    },
    body: JSON.stringify(body),
  });
}

const tickNow = new Date("2026-12-03T15:30:00Z"); // 21:00 IST, market open

beforeEach(async () => {
  await reset();
  vi.unstubAllGlobals();
  (workerEnv as unknown as { ADMIN_TOKEN?: string }).ADMIN_TOKEN = "secret";
});

describe("S7.2 the admin config endpoint", () => {
  it("is forbidden without the token", async () => {
    const response = await handleRequest(post({ paused: true }), workerEnv);
    expect(response.status).toBe(403);

    const row = await db
      .prepare("SELECT COUNT(*) AS n FROM app_settings WHERE key = 'paused'")
      .first<{ n: number }>();
    expect(row?.n).toBe(0);
  });

  it("rejects a non-boolean pause instead of coercing it", async () => {
    const response = await handleRequest(post({ paused: "yes" }, "secret"), workerEnv);
    expect(response.status).toBe(400);
  });

  it("pauses deliveries, then resumes them", async () => {
    await addSubscriber(1301);
    stubFeed(tickNow);

    const paused = await handleRequest(post({ paused: true }, "secret"), workerEnv);
    expect(paused.status).toBe(200);
    const pausedConfig = (await paused.json()) as { paused: boolean };
    expect(pausedConfig.paused).toBe(true);

    const heldTick = await dataTick(workerEnv, tickNow);
    expect(heldTick.paused).toBe(true);
    const whilePaused = await db
      .prepare("SELECT COUNT(*) AS n FROM jobs")
      .first<{ n: number }>();
    expect(whilePaused?.n).toBe(0);

    await handleRequest(post({ paused: false }, "secret"), workerEnv);
    // A fresh quote for the later tick: the stub timestamps the feed, and a
    // stale feed would make the tick a no-op for a different reason.
    stubFeed(new Date(tickNow.getTime() + 60 * 60_000));
    await dataTick(workerEnv, new Date(tickNow.getTime() + 60 * 60_000));
    const afterResume = await db
      .prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'periodic'")
      .first<{ n: number }>();
    expect(afterResume?.n).toBe(1);
  });
});
