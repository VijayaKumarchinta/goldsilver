import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleUpdate } from "../src/bot/router.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;
const posts: string[] = [];

async function reset(): Promise<void> {
  for (const table of ["jobs", "price_alerts", "subscriptions", "chats", "telegram_updates"]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
}

async function addChat(chatId: number): Promise<void> {
  await db
    .prepare("INSERT INTO chats (chat_id, chat_type, status, created_at) VALUES (?, 'private', 'active', ?)")
    .bind(chatId, new Date().toISOString())
    .run();
  await db
    .prepare(
      "INSERT INTO subscriptions (chat_id, metals, cadence, enabled, updated_at) VALUES (?, '[\"gold\",\"silver\"]', 'daily', 1, ?)",
    )
    .bind(chatId, new Date().toISOString())
    .run();
}

let updateId = 9000;
async function send(chatId: number, text: string): Promise<string> {
  posts.length = 0;
  await handleUpdate(workerEnv, {
    update_id: ++updateId,
    message: { chat: { id: chatId, type: "private" }, from: { username: "t" }, text },
  } as never);
  return posts.join("\n");
}

async function press(chatId: number, data: string): Promise<string> {
  posts.length = 0;
  await handleUpdate(workerEnv, {
    update_id: ++updateId,
    callback_query: { id: "cb", data, message: { chat: { id: chatId } } },
  } as never);
  return posts.join("\n");
}

beforeEach(async () => {
  posts.length = 0;
  (workerEnv as unknown as { TELEGRAM_BOT_TOKEN: string }).TELEGRAM_BOT_TOKEN = "1:t";
  vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
    if (body.text) posts.push(body.text);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  await reset();
});

describe("S4.5 /alert states and honours its unit", () => {
  it("stores a per-10g level as per gram and says so", async () => {
    await addChat(1001);
    const text = await send(1001, "/alert gold above 155000 per10g");

    const row = await db
      .prepare("SELECT symbol, direction, level_inr_per_gram FROM price_alerts WHERE chat_id = 1001")
      .first<{ symbol: string; direction: string; level_inr_per_gram: number }>();
    expect(row).toEqual({ symbol: "XAU", direction: "above", level_inr_per_gram: 15500 });
    expect(text).toContain("per gram");
    expect(text).toContain("per 10 g");
  });

  it("refuses a level with no unit instead of guessing", async () => {
    await addChat(1002);
    const text = await send(1002, "/alert gold above 155000");

    const count = await db
      .prepare("SELECT COUNT(*) AS n FROM price_alerts WHERE chat_id = 1002")
      .first<{ n: number }>();
    expect(count?.n).toBe(0);
    expect(text).toContain("unit");
  });

  it("keeps one row when the same alert is set twice", async () => {
    await addChat(1003);
    await send(1003, "/alert silver below 120 perg");
    await send(1003, "/alert silver below 120 perg");

    const count = await db
      .prepare("SELECT COUNT(*) AS n FROM price_alerts WHERE chat_id = 1003")
      .first<{ n: number }>();
    expect(count?.n).toBe(1);
  });
});

describe("S4.1 /alert with no arguments lists targets and removes by button", () => {
  it("lists the user's targets", async () => {
    await addChat(1004);
    await send(1004, "/alert gold above 15000 perg");
    const listed = await send(1004, "/alert");
    expect(listed).toContain("Your price alerts");
    expect(listed).toContain("Gold above");
  });

  it("removes only the user's own target", async () => {
    await addChat(1004);
    await addChat(1005);
    await send(1005, "/alert gold below 9000 perg");

    const other = await db
      .prepare("SELECT id FROM price_alerts WHERE chat_id = 1005")
      .first<{ id: number }>();
    expect(other).not.toBeNull();

    const refused = await press(1004, `alert_remove_${other?.id}`);
    expect(refused).toContain("No alert");
    const stillThere = await db
      .prepare("SELECT COUNT(*) AS n FROM price_alerts WHERE chat_id = 1005")
      .first<{ n: number }>();
    expect(stillThere?.n).toBe(1);
  });

  it("removes the user's own target", async () => {
    await addChat(1006);
    await send(1006, "/alert gold above 15000 perg");
    const own = await db
      .prepare("SELECT id FROM price_alerts WHERE chat_id = 1006")
      .first<{ id: number }>();

    const text = await press(1006, `alert_remove_${own?.id}`);
    expect(text).toContain("removed");
    const count = await db
      .prepare("SELECT COUNT(*) AS n FROM price_alerts WHERE chat_id = 1006")
      .first<{ n: number }>();
    expect(count?.n).toBe(0);
  });
});
