// Telegram Bot API transport. Every failure is classified here, once, so the
// queue only has to decide between retry, give up, or drop the subscription.

import type { Env } from "../env.js";

export interface SendOutcome {
  ok: boolean;
  detail: string;
  /** Telegram's own backoff hint, in seconds. */
  retryAfter?: number;
  /** Retrying cannot help: the chat is gone or the bot is blocked. */
  terminal?: boolean;
}

function redact(token: string | undefined, text: string): string {
  let out = token ? text.split(token).join("[redacted]") : text;
  out = out.replace(/https?:\/\/api\.telegram\.org\/bot[^\s/]+/g, "Telegram API");
  return out;
}

function call(env: Env, method: string, body: unknown): Promise<Response> {
  return fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function sendMessage(
  env: Env,
  chatId: number | string,
  text: string,
  options: { keyboard?: unknown; markdown?: boolean } = {},
  rateLimiter?: { wait(): Promise<void> },
): Promise<SendOutcome> {
  if (!env.TELEGRAM_BOT_TOKEN) {
    return { ok: false, detail: "TELEGRAM_BOT_TOKEN not configured" };
  }
  if (!text.trim()) {
    return { ok: false, detail: "message_text_empty" };
  }

  // Rate-limit every send, including bot replies (non-Markdown).
  if (rateLimiter) {
    try {
      await rateLimiter.wait();
    } catch (error) {
      return { ok: false, detail: `rate_limit_error: ${(error as Error).message}` };
    }
  }

  let response: Response;
  try {
    response = await call(env, "sendMessage", {
      chat_id: chatId,
      text,
      // Price and alert bodies are escaped for MarkdownV2 at build time. Bot
      // replies are written as plain text, so they can never fail to parse.
      ...(options.markdown === false ? {} : { parse_mode: "MarkdownV2" }),
      disable_web_page_preview: true,
      ...(options.keyboard ? { reply_markup: options.keyboard } : {}),
    });
  } catch (error) {
    return { ok: false, detail: redact(env.TELEGRAM_BOT_TOKEN, `telegram_request_error: ${(error as Error).name}`) };
  }

  const body = (await response.json().catch(() => ({}))) as {
    ok?: boolean;
    description?: string;
    parameters?: { retry_after?: number };
  };

  if (response.ok && body.ok) return { ok: true, detail: "sent" };

  const detail = redact(
    env.TELEGRAM_BOT_TOKEN,
    `telegram_http_${response.status}: ${body.description ?? "no description"}`,
  ).slice(0, 240);

  const lowered = detail.toLowerCase();
  const terminal =
    response.status === 403 ||
    response.status === 404 ||
    lowered.includes("chat not found") ||
    lowered.includes("bot was blocked") ||
    lowered.includes("user is deactivated") ||
    lowered.includes("invalid token");

  return {
    ok: false,
    detail,
    terminal,
    retryAfter: body.parameters?.retry_after,
  };
}

export async function answerCallback(env: Env, callbackId: string, text: string): Promise<void> {
  if (!env.TELEGRAM_BOT_TOKEN) return;
  try {
    await call(env, "answerCallbackQuery", { callback_query_id: callbackId, text });
  } catch {
    // A callback acknowledgement is best-effort; the message itself matters.
  }
}

/**
 * Whether a user is an administrator of a group.
 *
 * Returns null when Telegram could not be asked. Callers must treat null as
 * "not permitted": a group's shared settings should not change because a
 * lookup failed.
 */
export async function isChatAdmin(
  env: Env,
  chatId: number,
  userId: number,
): Promise<boolean | null> {
  if (!env.TELEGRAM_BOT_TOKEN) return null;
  try {
    const response = await fetch(
      `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getChatMember?chat_id=${encodeURIComponent(String(chatId))}&user_id=${encodeURIComponent(String(userId))}`,
    );
    if (!response.ok) return null;
    const body = (await response.json()) as {
      ok?: boolean;
      result?: { status?: string };
    };
    if (!body.ok) return null;
    const status = body.result?.status;
    return status === "creator" || status === "administrator";
  } catch {
    return null;
  }
}

export async function getMe(env: Env): Promise<{ ok: boolean; username?: string; error?: string }> {
  if (!env.TELEGRAM_BOT_TOKEN) return { ok: false, error: "token_not_configured" };
  try {
    const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getMe`);
    const body = (await response.json()) as { ok?: boolean; result?: { username?: string }; description?: string };
    return body.ok
      ? { ok: true, username: body.result?.username }
      : { ok: false, error: body.description };
  } catch (error) {
    return { ok: false, error: (error as Error).name };
  }
}
