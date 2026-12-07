import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleUpdate } from "../src/bot/router.js";
import { getSubscription } from "../src/bot/store.js";
import { handleRequest } from "../src/routes.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;
const posts: string[] = [];
let memberStatus = "member";

async function reset(): Promise<void> {
  for (const table of ["jobs", "subscriptions", "chats", "telegram_updates", "live_quote"]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
}

/** Routes Telegram calls so getChatMember can answer and sends are captured. */
function stubTelegram(): void {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/getChatMember")) {
      return new Response(JSON.stringify({ ok: true, result: { status: memberStatus } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    const body = JSON.parse(String(init?.body ?? "{}")) as { text?: string };
    if (body.text) posts.push(body.text);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
}

let updateId = 15000;
async function sendGroup(text: string): Promise<string> {
  posts.length = 0;
  await handleUpdate(workerEnv, {
    update_id: ++updateId,
    message: {
      chat: { id: 5001, type: "group" },
      from: { id: 701, username: "someone" },
      text,
    },
  } as never);
  return posts.join("\n");
}

beforeEach(async () => {
  posts.length = 0;
  memberStatus = "member";
  (workerEnv as unknown as { TELEGRAM_BOT_TOKEN: string }).TELEGRAM_BOT_TOKEN = "1:t";
  stubTelegram();
  await reset();
});

describe("S7.3 /api/config reports this deployment's rates", () => {
  it("recomputes the effective levy when GST changes", async () => {
    (workerEnv as unknown as { GST_PERCENT?: string }).GST_PERCENT = "3";
    const before = (await (
      await handleRequest(new Request("https://example.com/api/config"), workerEnv)
    ).json()) as { effective_tax_percent: { gold: number } };
    expect(before.effective_tax_percent.gold).toBeCloseTo(18.45, 2);

    (workerEnv as unknown as { GST_PERCENT?: string }).GST_PERCENT = "18";
    const after = (await (
      await handleRequest(new Request("https://example.com/api/config"), workerEnv)
    ).json()) as { effective_tax_percent: { gold: number } };
    expect(after.effective_tax_percent.gold).toBeCloseTo(35.7, 2);

    (workerEnv as unknown as { GST_PERCENT?: string }).GST_PERCENT = "3";
  });
});

describe("S7.1 a group's settings are admin-only", () => {
  it("refuses a non-admin and lets an administrator through", async () => {
    memberStatus = "member";
    const refused = await sendGroup("/settings gold hourly");
    expect(refused).toContain("administrator");
    expect(await getSubscription(workerEnv, 5001)).toBeNull();

    memberStatus = "administrator";
    const allowed = await sendGroup("/settings gold hourly");
    expect(allowed).not.toContain("administrator");
    const sub = await getSubscription(workerEnv, 5001);
    expect(sub?.cadence).toBe("hourly");
  });

  it("treats a failed lookup as no permission", async () => {
    // Every call fails, including the reply itself: what matters is that the
    // subscription was not changed.
    vi.stubGlobal("fetch", async () => new Response("boom", { status: 500 }));
    await sendGroup("/subscribe gold");
    expect(await getSubscription(workerEnv, 5001)).toBeNull();
  });
});

describe("S7.5 today's high and low come from stored snapshots", () => {
  it("reports the day's range and marks it incomplete", async () => {
    const now = new Date();
    const points: Array<[number, number]> = [
      [30, 100],
      [20, 104],
      [10, 96],
      [0, 101],
    ];
    for (const [offsetMinutes, price] of points) {
      const at = new Date(now.getTime() - offsetMinutes * 60_000).toISOString();
      const id = 30000 + offsetMinutes;
      await db
        .prepare(
          "INSERT INTO snapshots (id, event_type, captured_at, base_currency, output_currency, market_open, market_status, feed_status) VALUES (?, 'chart_update', ?, 'USD', 'INR', 1, 'OPEN', 'LIVE')",
        )
        .bind(id, at)
        .run();
      await db
        .prepare(
          "INSERT INTO metal_prices (snapshot_id, symbol, usd_per_oz, inr_per_gram, inr_per_10g, provider, provider_updated_at, feed_status) VALUES (?, 'XAU', 30, ?, ?, 'gold-api.com', ?, 'LIVE')",
        )
        .bind(id, price, price * 10, at)
        .run();
    }

    const response = await handleRequest(
      new Request("https://example.com/api/prices/today"),
      workerEnv,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      complete: boolean;
      gold: { high_inr_per_gram: number; low_inr_per_gram: number; samples: number };
    };
    expect(body.complete).toBe(false);
    expect(body.gold.high_inr_per_gram).toBe(104);
    expect(body.gold.low_inr_per_gram).toBe(96);
    expect(body.gold.samples).toBe(4);
  });
});
