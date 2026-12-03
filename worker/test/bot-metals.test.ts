import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleUpdate } from "../src/bot/router.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

// Captures the outbound Telegram calls so a test can assert exactly what the
// bot would have sent, without a network round trip.
const posts: Array<{ chat_id: number; text: string }> = [];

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
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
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