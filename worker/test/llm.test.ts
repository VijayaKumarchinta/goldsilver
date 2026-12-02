import { afterEach, describe, expect, it, vi } from "vitest";
import { chatCompletion, resolveConfig } from "../src/ai/llm.js";
import type { Env } from "../src/env.js";

const env = {
  LLM_PROVIDER: "zai",
  LLM_MODEL: "glm-4.7-flash",
  LLM_API_KEY: "test-key",
  LLM_TIMEOUT_SECONDS: "5",
} as unknown as Env;

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("resolveConfig", () => {
  it("builds the Z.ai OpenAI-compatible endpoint", () => {
    const config = resolveConfig(env);
    expect(config.provider).toBe("zai");
    expect(config.url).toBe("https://api.z.ai/api/paas/v4/chat/completions");
  });

  it("does not double the chat path when a full URL is configured", () => {
    const config = resolveConfig({
      ...env,
      LLM_BASE_URL: "https://example.test/v1/chat/completions",
    } as unknown as Env);
    expect(config.url).toBe("https://example.test/v1/chat/completions");
  });
});

describe("chatCompletion", () => {
  it("sends the model, key and disabled thinking", async () => {
    const fetchMock = vi.fn(async () =>
      response({ choices: [{ message: { content: "Gold is steady." } }] }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await chatCompletion(env, [{ role: "user", content: "hi" }], {
      maxTokens: 100,
    });

    expect(result.text).toBe("Gold is steady.");
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    const [url, init] = calls[0];
    expect(url).toBe("https://api.z.ai/api/paas/v4/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-key");

    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("glm-4.7-flash");
    expect(body.thinking).toEqual({ type: "disabled" });
    expect(body.max_tokens).toBe(100);
  });

  it("retries once on a 429 before giving up", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return calls === 1
        ? response({ error: { message: "overloaded" } }, 429)
        : response({ choices: [{ message: { content: "ok" } }] });
    });

    const result = await chatCompletion(env, [{ role: "user", content: "hi" }]);
    expect(result.text).toBe("ok");
    expect(calls).toBe(2);
  });

  it("fails with the provider's message on a terminal error", async () => {
    vi.stubGlobal("fetch", async () =>
      response({ error: { message: "Insufficient balance" } }, 400),
    );
    await expect(chatCompletion(env, [{ role: "user", content: "hi" }])).rejects.toThrow(
      /llm_http_error_400.*Insufficient balance/,
    );
  });

  it("falls back to reasoning text when content is empty", async () => {
    vi.stubGlobal("fetch", async () =>
      response({ choices: [{ message: { content: "", reasoning: "gold mildly higher" } }] }),
    );
    const result = await chatCompletion(env, [{ role: "user", content: "hi" }]);
    expect(result.text).toBe("gold mildly higher");
  });
});
