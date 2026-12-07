import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleUpdate } from "../src/bot/router.js";
import { getSubscription } from "../src/bot/store.js";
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
    .prepare("INSERT INTO subscriptions (chat_id, metals, cadence, enabled, updated_at) VALUES (?, '[\"gold\",\"silver\"]', 'hourly', 1, ?)")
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

describe("S4.1 /list and /remove", () => {
  it("lists the user's targets and removes only their own", async () => {
    await addChat(1004);
    await addChat(1005);
    await send(1004, "/alert gold above 15000 perg");
    await send(1005, "/alert gold below 9000 perg");

    const other = await db
      .prepare("SELECT id FROM price_alerts WHERE chat_id = 1005")
      .first<{ id: number }>();
    expect(other).not.toBeNull();

    const listed = await send(1004, "/list");
    expect(listed).toContain("Gold above");

    // Chat 1004 cannot delete chat 1005's target.
    const refused = await send(1004, `/remove ${other?.id}`);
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

    const text = await send(1006, `/remove ${own?.id}`);
    expect(text).toContain("removed");
    const count = await db
      .prepare("SELECT COUNT(*) AS n FROM price_alerts WHERE chat_id = 1006")
      .first<{ n: number }>();
    expect(count?.n).toBe(0);
  });
});

describe("S4.2 per-user threshold", () => {
  it("sets and clears the threshold without touching other settings", async () => {
    await addChat(1007);

    expect(await send(1007, "/settings threshold 2")).toContain("2%");
    let sub = await getSubscription(workerEnv, 1007);
    expect(sub?.threshold_pct).toBe(2);
    expect(sub?.cadence).toBe("hourly");

    expect(await send(1007, "/settings threshold off")).toContain("global default");
    sub = await getSubscription(workerEnv, 1007);
    expect(sub?.threshold_pct).toBeNull();
  });
});
