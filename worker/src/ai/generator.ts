// The AI automation contract: given a snapshot and an event kind, return the
// text to send. Every failure path ends at the template message, because a
// missed price update is worse than a plain one.

import { flag } from "../env.js";
import type { Env } from "../env.js";
import { formatAlertMessage, formatPriceMessage } from "../format/message.js";
import type { Snapshot } from "../market/snapshot.js";
import { round2 } from "../db.js";
import { normalizeMetals, type MetalName } from "../metals.js";
import { chatCompletion, resolveConfig, type ChatMessage } from "./llm.js";
import { verifyCommentary } from "./verifier.js";

const SUPPORTED_PROVIDERS = new Set(["zai", "ollama", "openai_compatible"]);

/**
 * Plain language, no error text, no status codes: the user cannot act on any of
 * that, and it can leak internal detail.
 */
export const FAILURE_NOTICE = [
  "We could not deliver your last update. Messages are being retried.",
  "",
  "If updates have stopped arriving, send /stop and then /start to restart delivery.",
  "Your price data is fine; only the delivery is affected.",
].join("\n");

export interface GeneratedText {
  text: string;
  outcome: "ai_sent" | "ai_fallback";
  reason?: string;
}

function number(value: number | undefined): string {
  return typeof value === "number" ? round2(value).toFixed(2) : "";
}

function buildPrompt(snapshot: Snapshot, kind: string, metals: MetalName[]): ChatMessage[] {
  const lines: string[] = [];
  if (metals.includes("gold")) {
    const gold = snapshot.metals.XAU;
    lines.push(
      gold
        ? `Gold 24K: INR ${number(gold.inr_per_gram)}/g, INR ${number(gold.inr_per_10g)}/10g`
        : "Gold 24K: INR not available",
    );
  }
  if (metals.includes("silver")) {
    const silver = snapshot.metals.XAG;
    lines.push(
      silver
        ? `Silver 999: INR ${number(silver.inr_per_gram)}/g, INR ${number(silver.inr_per_10g)}/10g`
        : "Silver 999: INR not available",
    );
  }
  lines.push(
    `USD/INR: ${number(snapshot.fx.USD_INR)}`,
    `Quote time: ${snapshot.captured_at}`,
  );

  const system =
    "You are a concise market-commentary assistant. Answer in at most two " +
    "sentences in plain English. Use only the figures in the payload below; " +
    "do not invent numbers, do not mention sources, and do not offer advice. " +
    "If a figure is missing, say so briefly.";

  return [
    { role: "system", content: system },
    {
      role: "user",
      content:
        `Current figures:\n${lines.join("\n")}\n\n` +
        `Give one short sentence of market commentary for a ${kind} update.`,
    },
  ];
}

export async function generateText(
  env: Env,
  snapshot: Snapshot,
  kind: string,
  slotKey: string,
  payload: Record<string, unknown> = {},
): Promise<GeneratedText> {
  // The tick stores the anomaly that caused an alert; without reading it back,
  // every alert said only "Price move detected" and dropped the actual move.
  const alertReason =
    typeof payload.reason === "string" && payload.reason.trim()
      ? payload.reason
      : "Price move detected";
  // Jobs carry the subscriber's metals; an old or missing payload means both.
  const metals = normalizeMetals(payload.metals);

  // A digest is a record of a completed day. It is formatted once from stored
  // bars and carried in the payload, so two runs cannot produce two different
  // accounts of the same day.
  if (kind === "digest" && typeof payload.text === "string" && payload.text.trim()) {
    return { text: payload.text, outcome: "ai_fallback" };
  }
  // Delivery notices are operational, not market copy: no generated text, and
  // no internal detail.
  if (kind === "failure_notice") {
    return { text: FAILURE_NOTICE, outcome: "ai_fallback" };
  }

  const fallback = (reason: string): GeneratedText => ({
    text:
      kind === "alert" || kind === "price_target"
        ? formatAlertMessage(alertReason, snapshot, {
            symbol: typeof payload.symbol === "string" ? payload.symbol : undefined,
          })
        // The next-update line comes from the backend snapshot, so every
        // subscriber sees the same scheduled check.
        : formatPriceMessage(snapshot, kind, { metals }),
    outcome: "ai_fallback",
    reason,
  });

  if (!flag(env.AI_MESSAGE_ENABLED)) return fallback("ai_message_disabled");

  const config = resolveConfig(env);
  if (!SUPPORTED_PROVIDERS.has(config.provider)) {
    return fallback(`provider_not_supported:${config.provider}`);
  }
  if (!config.model) return fallback("model_not_configured");

  try {
    const { text, latencyMs } = await chatCompletion(env, buildPrompt(snapshot, kind, metals), {
      temperature: 0.2,
      maxTokens: 220,
    });

    const verdict = verifyCommentary(text, snapshot);
    if (!verdict.passed) {
      await recordGeneration(env, slotKey, kind, "ai_fallback", verdict.error, latencyMs);
      return fallback(verdict.error ?? "verification_failed");
    }

    await recordGeneration(env, slotKey, kind, "ai_sent", undefined, latencyMs);
    return { text, outcome: "ai_sent" };
  } catch (error) {
    return fallback((error as Error).message.slice(0, 180));
  }
}

async function recordGeneration(
  env: Env,
  slotKey: string,
  kind: string,
  outcome: "ai_sent" | "ai_fallback",
  reason: string | undefined,
  latencyMs: number,
): Promise<void> {
  const purpose =
    kind === "alert" || kind === "price_target"
      ? "alert"
      : kind === "digest"
        ? "digest"
        : "commentary";
  try {
    await env.DB.prepare(
      `INSERT INTO ai_generations (slot_key, purpose, outcome, reason, latency_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(slotKey, purpose, outcome, reason ?? null, latencyMs, new Date().toISOString())
      .run();
  } catch {
    // Bookkeeping must never block a send.
  }
}
