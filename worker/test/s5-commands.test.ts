import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleUpdate } from "../src/bot/router.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;
const posts: string[] = [];

async function reset(): Promise<void> {
  for (const table of ["jobs", "subscriptions", "chats", "telegram_updates", "live_quote"]) {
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
     VALUES (1, '2026-12-03T06:30:00.000Z', 3644.86, 10000, 100000, 11845, 118450, 18.45,
       43.23, 125, 1250, 148, 1480, 18.45,
       92.6, 'gold-api.com', '2026-12-03T06:30:00.000Z', 'gold-api.com', '2026-12-03T06:30:00.000Z',
       '2026-12-03T06:30:00.000Z', '2026-12-03T06:30:00.000Z', 'LIVE', 'OPEN')`,
  ).run();
}

let updateId = 9500;
async function send(chatId: number, text: string): Promise<string> {
  posts.length = 0;
  await handleUpdate(workerEnv, {
    update_id: ++updateId,
    message: { chat: { id: chatId, type: "private" }, from: { username: "t" }, text },
  } as never);
  return posts.join("\n");
}

beforeEach(async () => {
  posts.length = 0;
  (workerEnv as unknown as { TELEGRAM_BOT_TOKEN: string }).TELEGRAM_BOT_TOKEN = "1:t";
  (workerEnv as unknown as { GST_PERCENT?: string }).GST_PERCENT = "3";
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
    if (body.text) posts.push(body.text);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  await reset();
  await seedQuote();
  await db
    .prepare("INSERT INTO chats (chat_id, chat_type, status, created_at) VALUES (1101, 'private', 'active', ?)")
    .bind(new Date().toISOString())
    .run();
});

describe("S5.1 /ratio", () => {
  it("divides stored gold and silver prices and states both", async () => {
    const text = await send(1101, "/ratio");
    expect(text).toContain("80.00");
    expect(text).toContain("Gold: Rs 10,000.00 per gram");
    expect(text).toContain("Silver: Rs 125.00 per gram");
  });
});

describe("S5.2 /calc in the bot", () => {
  it("values a weight from the quoted price with GST applied", async () => {
    const text = await send(1101, "/calc 10g 22k");
    // 10000 * 10 * 0.916 = 91600 metal; GST 3% = 2748; total 94348
    expect(text).toContain("Metal: Rs 91,600.00");
    expect(text).toContain("Total: Rs 94,348.00");
  });

  it("asks for a unit instead of assuming grams", async () => {
    const text = await send(1101, "/calc 10");
    expect(text).toContain("Use: /calc");
  });
});
