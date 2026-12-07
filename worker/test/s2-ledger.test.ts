import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleUpdate } from "../src/bot/router.js";
import { getSubscription } from "../src/bot/store.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

const posts: Array<{ chat_id: number; text: string }> = [];

async function reset(): Promise<void> {
  for (const table of [
    "jobs",
    "slots",
    "subscriptions",
    "chats",
    "snapshots",
    "metal_prices",
    "fx_rates",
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

async function addChat(chatId: number, status = "active"): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare("INSERT INTO chats (chat_id, chat_type, status, created_at) VALUES (?, 'private', ?, ?)")
    .bind(chatId, status, now)
    .run();
}

let updateId = 7000;
async function send(chatId: number, text: string): Promise<string> {
  posts.length = 0;
  await handleUpdate(workerEnv, {
    update_id: ++updateId,
    message: {
      chat: { id: chatId, type: "private" },
      from: { username: "tester", language_code: "en" },
      text,
    },
  } as never);
  return posts.map((post) => post.text).join("\n");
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

describe("S2 user-initiated prices go through the ledger", () => {
  it("/price is recorded in the jobs ledger and delivered", async () => {
    await addChat(801);
    const reply = await send(801, "/price");

    const job = await db
      .prepare("SELECT kind, status FROM jobs WHERE chat_id = 801 ORDER BY id DESC LIMIT 1")
      .first<{ kind: string; status: string }>();
    expect(job?.kind).toBe("user_request");
    expect(job?.status).toBe("sent");
    expect(reply).toContain("MARKET UPDATE");
  });

  it("a double-tapped /price in the same minute sends one price", async () => {
    await addChat(802);
    const first = await send(802, "/price");
    const second = await send(802, "/price");

    expect(first).toContain("MARKET UPDATE");
    expect(second).toContain("Already sending");
    expect(second).not.toContain("MARKET UPDATE");

    const count = await db
      .prepare("SELECT COUNT(*) AS n FROM jobs WHERE chat_id = 802")
      .first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it("/start sends a first price and records it", async () => {
    await addChat(803);
    await send(803, "/start");

    const job = await db
      .prepare("SELECT kind, slot_key FROM jobs WHERE chat_id = 803 ORDER BY id DESC LIMIT 1")
      .first<{ kind: string; slot_key: string }>();
    expect(job?.kind).toBe("user_request");
    expect(job?.slot_key).toContain("first_price:803");

    const price = await db
      .prepare("SELECT COUNT(*) AS n FROM jobs WHERE chat_id = 803 AND kind = 'user_request'")
      .first<{ n: number }>();
    expect(price?.n).toBe(1);
  });
});

describe("S2.4 a blocked chat learns why it stopped", () => {
  it("/start explains the automatic unsubscribe and re-enables", async () => {
    await addChat(804, "blocked");
    await db
      .prepare("INSERT INTO subscriptions (chat_id, metals, cadence, enabled, updated_at) VALUES (804, '[\"gold\"]', 'hourly', 0, ?)")
      .bind(new Date().toISOString())
      .run();

    const reply = await send(804, "/start");
    expect(reply).toContain("unsubscribed automatically");

    const sub = await getSubscription(workerEnv, 804);
    expect(sub?.enabled).toBe(1);
  });
});

describe("S2.3 /ask is throttled per chat", () => {
  it("refuses the eleventh question inside a minute", async () => {
    await addChat(805);
    const replies: string[] = [];
    for (let i = 0; i < 11; i += 1) {
      replies.push(await send(805, "/ask gold price today"));
    }
    expect(replies.slice(0, 10).some((text) => text.includes("Current prices"))).toBe(true);
    expect(replies[10]).toContain("Please wait a moment");
  });
});
