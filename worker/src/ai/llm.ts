// OpenAI-compatible chat client. The provider logic is ported unchanged from
// llm_client.py; only the transport moved from `requests` to fetch.
//
// Z.ai specifics that matter:
//   * base URL ends at /paas/v4, chat path is /chat/completions;
//   * Flash models default to thinking mode, which can spend the whole token
//     budget and leave `content` empty, so thinking is disabled by default;
//   * the free tier intermittently answers 429/5xx, so one short retry is worth
//     having before falling back to the template message.

import type { Env } from "../env.js";
import { num } from "../env.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

const ZAI_BASE = "https://api.z.ai/api/paas/v4";

export function resolveConfig(env: Env) {
  const provider = (env.LLM_PROVIDER ?? "zai").trim().toLowerCase();
  const baseUrl = (env.LLM_BASE_URL ?? (provider === "zai" ? ZAI_BASE : "http://localhost:11434"))
    .trim()
    .replace(/\/+$/, "");
  const path = provider === "zai" || baseUrl.includes("/paas/v4")
    ? "/chat/completions"
    : "/v1/chat/completions";
  return {
    provider,
    model: (env.LLM_MODEL ?? "").trim(),
    url: baseUrl.endsWith("/chat/completions") ? baseUrl : baseUrl + path,
    apiKey: (env.LLM_API_KEY ?? "").trim(),
    timeoutMs: num(env.LLM_TIMEOUT_SECONDS, 20) * 1000,
  };
}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);

/** Returns the assistant text and latency, or throws. */
export async function chatCompletion(
  env: Env,
  messages: ChatMessage[],
  options: { temperature?: number; maxTokens?: number } = {},
): Promise<{ text: string; latencyMs: number }> {
  const config = resolveConfig(env);
  const payload: Record<string, unknown> = {
    model: config.model,
    messages,
    temperature: options.temperature ?? 0.2,
    stream: false,
  };
  if (options.maxTokens !== undefined) payload.max_tokens = options.maxTokens;
  if (config.provider === "zai") payload.thinking = { type: "disabled" };

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  const started = Date.now();
  let response: Response | null = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      response = await fetch(config.url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      if (attempt === 0) continue;
      throw new Error(`llm_request_failed: ${(error as Error).name}`);
    }
    clearTimeout(timer);

    if (RETRYABLE.has(response.status) && attempt === 0) continue;
    break;
  }

  if (!response) throw new Error("llm_no_response");
  const latencyMs = Date.now() - started;

  const body = (await response.json().catch(() => null)) as
    | { choices?: { message?: { content?: string; reasoning?: string } }[]; error?: { message?: string } }
    | null;

  if (!response.ok) {
    const detail = body?.error?.message ?? `http_${response.status}`;
    throw new Error(`llm_http_error_${response.status}: ${detail.slice(0, 200)}`);
  }

  const message = body?.choices?.[0]?.message;
  const text = (message?.content ?? "").trim() || (message?.reasoning ?? "").trim();
  if (!text) throw new Error("llm_response_empty");

  return { text, latencyMs };
}
