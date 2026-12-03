import { afterEach, describe, expect, it, vi } from "vitest";
import { generateText } from "../src/ai/generator.js";
import type { Env } from "../src/env.js";
import { snapshot } from "./fixtures.js";

// The DB is only touched when an AI call actually happens; these tests cover
// the paths that must not call it.
const db = { prepare: () => ({ bind: () => ({ run: async () => ({}) }) }) } as unknown as D1Database;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("generateText", () => {
  it("uses the template when AI messages are disabled", async () => {
    const env = { DB: db, AI_MESSAGE_ENABLED: "0" } as unknown as Env;
    const result = await generateText(env, snapshot, "periodic_update", "periodic:test");

    expect(result.outcome).toBe("ai_fallback");
    expect(result.reason).toBe("ai_message_disabled");
    expect(result.text).toContain("Gold: $3,644.86/oz");
  });

  it("falls back when the provider is not supported", async () => {
    const env = {
      DB: db,
      AI_MESSAGE_ENABLED: "1",
      LLM_PROVIDER: "something-else",
      LLM_MODEL: "x",
    } as unknown as Env;
    const result = await generateText(env, snapshot, "periodic_update", "periodic:test");

    expect(result.outcome).toBe("ai_fallback");
    expect(result.reason).toContain("provider_not_supported");
    expect(result.text).toContain("Gold: $3,644.86/oz");
  });

  it("falls back when the model is missing", async () => {
    const env = {
      DB: db,
      AI_MESSAGE_ENABLED: "1",
      LLM_PROVIDER: "zai",
      LLM_MODEL: "",
    } as unknown as Env;
    const result = await generateText(env, snapshot, "periodic_update", "periodic:test");
    expect(result.reason).toBe("model_not_configured");
  });

  it("rejects commentary that invents a price and sends the template instead", async () => {
    vi.stubGlobal("fetch", async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: "Gold is now ₹20,000.00 per gram." } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const env = {
      DB: db,
      AI_MESSAGE_ENABLED: "1",
      LLM_PROVIDER: "zai",
      LLM_MODEL: "glm-4.7-flash",
      LLM_API_KEY: "k",
    } as unknown as Env;

    const result = await generateText(env, snapshot, "periodic_update", "periodic:test");
    expect(result.outcome).toBe("ai_fallback");
    expect(result.reason).toMatch(/unmatched numbers/);
    expect(result.text).toContain("Gold: $3,644.86/oz");
    expect(result.text).not.toContain("20,000");
  });
});
