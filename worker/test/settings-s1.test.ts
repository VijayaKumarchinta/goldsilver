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

describe("S1.5 typed settings arguments no longer change anything", () => {
  it("/settings with arguments just shows the settings screen", async () => {
    const reply = await send("/settings gold 10m");
    expect(reply).toContain("Your settings");
    // No typed command is parsed, so nothing is written.
    expect(await getSubscription(workerEnv, 777)).toBeNull();
  });

  it("does not advertise a threshold or a removed frequency", async () => {
    const reply = await send("/settings threshold 2");
    expect(reply).toContain("Your settings");
    expect(reply).not.toContain("Usage:");
    expect(reply).not.toContain("10m");
    expect(reply).not.toContain("Alert sensitivity");
  });
});

describe("S1.3 settings describe the real schedule", () => {
  it("shows the default twice-daily mode and the alert rule", async () => {
    const reply = await send("/settings");
    expect(reply).toContain("Metals: none");
    expect(reply).toContain("Frequency: Twice a day");
    expect(reply).toContain("09:00 and 23:00 IST");
    expect(reply).toContain("Alerts: a 1% move in an hour");
  });
});
