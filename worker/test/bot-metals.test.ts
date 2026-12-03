import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleUpdate } from "../src/bot/router.js";
import { findAlertTargets } from "../src/market/anomaly.js";
import { formatAlertMessage } from "../src/format/message.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

const posts: Array<{ chat_id: number; text: string }> = [];

// Routes that are part of the Worker itself and must not be swallowed by the
// Telegram call stub: the webhook route validates its secret and then re-enters
// the real handler.
const isWorkerRequest = (input: RequestInfo | URL, init?: RequestInit) =>
  String(input ?? "").includes("/api/telegram/webhook");

// Captures the outbound Telegram calls so a test can assert exactly what the
// bot would have sent, without a network round trip.
async function reset(): Promise<void> {
  for (const table of [
    "jobs",
    "slots",
    "subscriptions",
    "chats",
    "snapshots",
    "telegram_updates",
    "live_quote",
    "ai_generations",
  ]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
}

async function seedQuote(): Promise<void> {
  await db.prepare(
    `INSERT INTO live_quote (id, captured_at, gold_usd_per_oz, gold_inr_per_gram, gold_inr_per_10g,
       gold_tax_inr_per_gram, gold_tax_inr_per_10g, gold_tax_percent,
       silver_usd_per_oz, silver_inr_per_gram, silver_inr_per_10g,
       silver_tax_inr_per_gram, silver_tax_inr_per_10g, silver_tax_percent,
       fx_rate, provider, last_success_at, fx_provider, fx_observed_at, gold_observed_at, silver_observed_at,
       feed_status, market_status)
     VALUES (1, '2026-12-03T06:30:00.000Z', 3644.86, 10851.33, 108513.28, 12853.40, 128533.98, 18.45,
       43.23, 128.70, 1287.03, 152.45, 1524.48, 18.45,
       92.6, 'gold-api.com', '2026-12-03T06:30:00.000Z', 'gold-api.com', '2026-12-03T06:30:00.000Z',
       '2026-12-03T06:30:00.000Z', '2026-12-03T06:30:00.000Z', 'LIVE', 'OPEN')`,
  ).run();
}

async function addChat(chatId: number, metals: string, cadence: string): Promise<void> {
  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO chats (chat_id, chat_type, status, created_at) VALUES (?, 'private', 'active', ?)`,
  ).bind(chatId, now).run();
  await db.prepare(
    `INSERT INTO subscriptions (chat_id, metals, cadence, enabled, updated_at) VALUES (?, ?, ?, 1, ?)`,
  ).bind(chatId, metals, cadence, now).run();
}

let updateId = 5000;
async function send(text: string): Promise<string[]> {
  posts.length = 0;
  await handleUpdate(workerEnv, {
    update_id: ++updateId,
    message: {
      chat: { id: 555, type: "private" },
      from: { username: "tester", language_code: "en" },
      text,
    },
  } as never);
  return posts.map((post) => post.text);
}

beforeEach(async () => {
  posts.length = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (isWorkerRequest(input, init)) {
      return (await import("../src/routes.js")).handleRequest(new Request(input, init), workerEnv);
    }
    const body = JSON.parse(String(init?.body ?? "{}")) as { chat_id?: number; text?: string };
    posts.push({ chat_id: body.chat_id ?? 0, text: body.text ?? "" });
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  (workerEnv as unknown as { TELEGRAM_BOT_TOKEN: string }).TELEGRAM_BOT_TOKEN = "123:test";
  await reset();
  await seedQuote();
});

describe("metals selection is honoured by the bot", () => {
  it("/price sends only the metals the subscriber chose", async () => {
    await addChat(555, '["gold"]', "hourly");
    const texts = await send("/price");
    const price = texts.find((text) => text.includes("MARKET UPDATE")) ?? "";
    expect(price).toContain("GOLD MARKET UPDATE");
    expect(price).not.toContain("INTERNATIONAL SILVER");
    expect(price).not.toContain("SILVER MARKET UPDATE");
  });

  it("/price sends only silver when silver is subscribed", async () => {
    await addChat(555, '["silver"]', "hourly");
    const texts = await send("/price");
    const price = texts.find((text) => text.includes("MARKET UPDATE")) ?? "";
    expect(price).toContain("SILVER MARKET UPDATE");
    expect(price).not.toContain("INTERNATIONAL GOLD");
  });

  it("/price with both selected sends both", async () => {
    await addChat(555, '["gold","silver"]', "hourly");
    const texts = await send("/price");
    expect(texts.some((text) => text.includes("GOLD & SILVER MARKET UPDATE"))).toBe(true);
  });

  it("an unknown or empty selection still gets both metals, never nothing", async () => {
    await addChat(555, "[]", "hourly");
    const texts = await send("/price");
    expect(texts.some((text) => text.includes("GOLD & SILVER MARKET UPDATE"))).toBe(true);
  });
});

describe("welcome message", () => {
  it("describes the actual metals and cadence for a returning gold-only user", async () => {
    await addChat(555, '["gold"]', "hourly");
    const welcome = (await send("/start")).find((text) => text.includes("Welcome")) ?? "";
    expect(welcome).toContain("gold prices in INR");
    expect(welcome).not.toContain("silver prices in INR");
  });

  it("describes both metals and the cadence for a brand-new chat", async () => {
    const welcome = (await send("/start")).find((text) => text.includes("Welcome")) ?? "";
    expect(welcome).toContain("gold and silver prices in INR");
    expect(welcome).toContain("every hour");
  });

  it("is safe to call repeatedly: one message per /start, no duplicate subscription", async () => {
    await addChat(555, '["silver"]', "10m");
    await send("/start");
    const second = (await send("/start")).find((text) => text.includes("Welcome")) ?? "";
    expect(second).toContain("silver prices in INR");

    const row = await db
      .prepare("SELECT metals, cadence, enabled FROM subscriptions WHERE chat_id = 555")
      .first<{ metals: string; cadence: string; enabled: number }>();
    expect(row?.metals).toBe('["silver"]');
    expect(row?.cadence).toBe("10m");
    expect(row?.enabled).toBe(1);
  });

  it("restores the saved metals when rejoining after /stop", async () => {
    await addChat(555, '["silver"]', "hourly");
    await send("/stop");
    const welcome = (await send("/start")).find((text) => text.includes("Welcome")) ?? "";
    expect(welcome).toContain("silver prices in INR");
  });
});
describe("alerts respect the subscriber's metals", () => {
  // Seed `metal_prices` so the z-score is a genuine outlier: a flat history
  // around 10000 and one jump far outside it.
  async function seedHistory(levels: number[], gapHours = 2): Promise<void> {
    const base = Date.parse("2026-12-03T06:00:00.000Z");
    for (const [index, level] of levels.entries()) {
      const captured = new Date(base - (levels.length - 1 - index) * gapHours * 3_600_000).toISOString();
      const snapshotId = 100 + index;
      await db.prepare(
        `INSERT INTO snapshots (id, event_type, captured_at, base_currency, output_currency)
         VALUES (?, 'price', ?, 'USD', 'INR')`,
      ).bind(snapshotId, captured).run();
      await db.prepare(
        `INSERT INTO metal_prices (snapshot_id, symbol, usd_per_oz, inr_per_gram, provider, provider_updated_at)
         VALUES (?, 'XAU', 4000, ?, 'gold-api.com', ?)`,
      ).bind(snapshotId, level, captured).run();
      await db.prepare(
        `INSERT INTO metal_prices (snapshot_id, symbol, usd_per_oz, inr_per_gram, provider, provider_updated_at)
         VALUES (?, 'XAG', 43.23, 128.70, 'gold-api.com', ?)`,
      ).bind(snapshotId, captured).run();
    }
  }

  const current = {
    captured_at: "2026-12-03T12:00:00.000Z",
    market: { status: "OPEN", closed_reason: null, next_update_at: "2026-12-03T12:10:00.000Z", next_open_at: "2026-12-04T12:30:00.000Z" },
    fx: { USD_INR: 92.6 },
    metals: {
      XAU: { usd_per_oz: 4000, inr_per_gram: 20000, inr_per_10g: 200000, tax_inr_per_gram: 23690, tax_inr_per_10g: 236900, tax_percent: 18.45, updated_at: "2026-12-03T12:00:00.000Z" },
      XAG: { usd_per_oz: 43.23, inr_per_gram: 128.70, inr_per_10g: 1287.03, tax_inr_per_gram: 152.45, tax_inr_per_10g: 1524.48, tax_percent: 18.45, updated_at: "2026-12-03T12:00:00.000Z" },
    },
  } as never;

  it("a gold-only subscriber receives a gold-only alert target and message", async () => {
    await addChat(555, '["gold"]', "alerts_only");
    // A gently varying history (small sd) with the current price a large
    // jump away, so the z-score clears the 2.5 threshold.
    await seedHistory([10000, 10100, 9900, 10050, 9950, 10020, 9980, 10030, 9970, 10010, 9990, 10040]);

    const targets = await findAlertTargets(workerEnv, current, new Date("2026-12-03T12:00:00.000Z"));
    const target = targets.find((entry) => entry.chat_id === 555);

    expect(target).toBeDefined();
    expect(target!.metals).toEqual(["gold"]);
    expect(target!.symbol).toBe("XAU");

    const body = formatAlertMessage(target!.reason, current, { symbol: target!.symbol });
    expect(body).toContain("GOLD MARKET UPDATE");
    expect(body).not.toContain("SILVER");
    expect(body).not.toContain("INDIA (INCL. TAX)");
  });

  it("a silver-only subscriber is not targeted for a gold-only move", async () => {
    await addChat(555, '["silver"]', "alerts_only");
    await seedHistory([10000, 10100, 9900, 10050, 9950, 10020, 9980, 10030, 9970, 10010, 9990, 10040]);

    const targets = await findAlertTargets(workerEnv, current, new Date("2026-12-03T12:00:00.000Z"));
    expect(targets.some((entry) => entry.chat_id === 555)).toBe(false);
  });
});

describe("webhook route end to end", () => {
  it("handles a real /start update through /api/telegram/webhook with a valid secret", async () => {
    const secret = "test-secret";
    (workerEnv as unknown as { TELEGRAM_WEBHOOK_SECRET: string }).TELEGRAM_WEBHOOK_SECRET = secret;

    const response = await fetch(`http://worker/api/telegram/webhook?secret_token=${encodeURIComponent(secret)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        update_id: ++updateId,
        message: { chat: { id: 777, type: "private" }, text: "/start" },
      }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });

    const texts = posts.map((post) => post.text);
    expect(texts.some((text) => text.includes("Welcome"))).toBe(true);

    // The subscription row was created by the real request, not pre-seeded.
    const row = await db
      .prepare("SELECT metals, enabled FROM subscriptions WHERE chat_id = 777")
      .first<{ metals: string; enabled: number }>();
    expect(row?.metals).toBe('["gold","silver"]');
    expect(row?.enabled).toBe(1);
  });

  it("rejects an update without the correct secret", async () => {
    (workerEnv as unknown as { TELEGRAM_WEBHOOK_SECRET: string }).TELEGRAM_WEBHOOK_SECRET = "test-secret";

    const response = await fetch("http://worker/api/telegram/webhook?secret_token=wrong", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ update_id: ++updateId, message: { chat: { id: 888 }, text: "/start" } }),
    });

    expect(response.status).toBe(403);

    const row = await db
      .prepare("SELECT COUNT(*) AS n FROM subscriptions WHERE chat_id = 888")
      .first<{ n: number }>();
    expect(row?.n).toBe(0);
  });
});
