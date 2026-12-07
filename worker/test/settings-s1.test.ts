import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleUpdate } from "../src/bot/router.js";
import { getSubscription } from "../src/bot/store.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

const posts: Array<{ chat_id: number; text: string }> = [];

async function reset(): Promise<void> {
  for (const table of ["subscriptions", "chats", "telegram_updates"]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
}

let updateId = 9000;
async function send(text: string): Promise<string> {
  posts.length = 0;
  await handleUpdate(workerEnv, {
    update_id: ++updateId,
    message: {
      chat: { id: 777, type: "private" },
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
});

describe("S1.5 unknown settings arguments are rejected", () => {
  it("/settings garbage returns usage and writes nothing", async () => {
    const reply = await send("/settings garbage");
    expect(reply).toContain("Usage: /settings");
    expect(reply).toContain("garbage");
    expect(await getSubscription(workerEnv, 777)).toBeNull();
  });

  it("/subscribe garbage returns usage and writes nothing", async () => {
    const reply = await send("/subscribe garbage");
    expect(reply).toContain("Usage: /subscribe");
    expect(await getSubscription(workerEnv, 777)).toBeNull();
  });

  it("rejects a bare number, which used to be silently read as alert sensitivity", async () => {
    const reply = await send("/settings 5");
    expect(reply).toContain("Usage: /settings");
    expect(await getSubscription(workerEnv, 777)).toBeNull();
  });
});

describe("S1.3 settings explain when messages actually arrive", () => {
  it("/settings with no arguments shows settings instead of resetting them", async () => {
    await send("/settings gold 10m");
    const reply = await send("/settings");
    expect(reply).toContain("Your settings");
    expect(reply).toContain("Metals: gold");
    expect(reply).toContain("Frequency: every 10 minutes");
  });

  it("states the expected gap and does not present alerts as a frequency", async () => {
    const reply = await send("/settings silver hourly");
    expect(reply).toContain("When: about once an hour");
    expect(reply).toContain("Alerts: not available yet");
    expect(reply).not.toContain("Alert sensitivity");
  });

  it("keeps the stored cadence when only a metal is given", async () => {
    await send("/settings gold hourly");
    await send("/settings silver");
    const sub = await getSubscription(workerEnv, 777);
    expect(sub?.metals).toEqual(["silver"]);
    expect(sub?.cadence).toBe("hourly");
  });
});
