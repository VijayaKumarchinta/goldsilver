import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/env.js";
import { sendMessage } from "../src/telegram/api.js";

const env = { TELEGRAM_BOT_TOKEN: "test-token" } as unknown as Env;

describe("sendMessage", () => {
  it("omits parse_mode so Telegram treats the body literally", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const stub = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
    });
    vi.stubGlobal("fetch", stub);

    const text = "Gold: $3,644.86/oz | ₹10,851.33/g\nSpot: OPEN | Feed: LIVE";
    const outcome = await sendMessage(env, 1, text, { markdown: false });

    expect(outcome.ok).toBe(true);
    expect(bodies).toHaveLength(1);
    expect(bodies[0].text).toBe(text);
    expect(bodies[0]).not.toHaveProperty("parse_mode");
    expect(bodies[0].parse_mode).toBeUndefined();

    vi.unstubAllGlobals();
  });
});
