// Price-target evaluation.
//
// Rules (also stated in migrations/0005 so the schema and the code agree):
//   * crossing is INCLUSIVE: "above" fires at price >= level, "below" at <=;
//   * a level already crossed when the target is created fires on the next
//     evaluation, not during /alert;
//   * a fired target disarms instead of being deleted, so /alert can show it;
//   * one enqueue per target id, so a retry cannot send the same alert twice.

import { all, batch, first, run } from "../db.js";
import type { Env } from "../env.js";
import { normalizeMetals, type MetalName } from "../metals.js";
import type { Snapshot } from "./snapshot.js";

export type TargetSymbol = "XAU" | "XAG";
export type TargetDirection = "above" | "below";

export interface TriggeredTarget {
  id: number;
  chat_id: number;
  symbol: TargetSymbol;
  direction: TargetDirection;
  level: number;
  current: number;
  metals: MetalName[];
  /** The chat's cadence, for the `Next update:` line; null without a subscription. */
  cadence: string | null;
}

interface AlertRow {
  id: number;
  chat_id: number;
  symbol: TargetSymbol;
  direction: TargetDirection;
  level_inr_per_gram: number;
  metals: string | null;
  cadence: string | null;
}

function metalLabel(symbol: TargetSymbol): string {
  return symbol === "XAU" ? "Gold" : "Silver";
}

function inr(value: number): string {
  return value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatTargetReason(target: TriggeredTarget): string {
  const relation = target.direction === "above" ? "at or above" : "at or below";
  return `${metalLabel(target.symbol)} is ₹${inr(target.current * 10)} /10g, ${relation} your target.`;
}

/** Armed targets whose inclusive condition the current prices satisfy. */
export async function findTriggeredTargets(
  env: Env,
  snapshot: Snapshot,
): Promise<TriggeredTarget[]> {
  const rows = await all<AlertRow>(
    env.DB,
    `SELECT a.id, a.chat_id, a.symbol, a.direction, a.level_inr_per_gram,
            s.metals AS metals, s.cadence AS cadence
       FROM price_alerts a
       JOIN chats c ON c.chat_id = a.chat_id
       LEFT JOIN subscriptions s ON s.chat_id = a.chat_id
      WHERE a.armed = 1 AND c.status = 'active'
      ORDER BY a.id`,
  );

  const triggered: TriggeredTarget[] = [];
  for (const row of rows) {
    const current = snapshot.metals[row.symbol]?.inr_per_gram;
    if (typeof current !== "number") continue;
    const hit =
      row.direction === "above"
        ? current >= row.level_inr_per_gram
        : current <= row.level_inr_per_gram;
    if (!hit) continue;
    triggered.push({
      id: row.id,
      chat_id: row.chat_id,
      symbol: row.symbol,
      direction: row.direction,
      level: row.level_inr_per_gram,
      current,
      metals: normalizeMetals(row.metals ? JSON.parse(row.metals) : []),
      cadence: row.cadence,
    });
  }
  return triggered;
}

export interface StoredTarget {
  id: number;
  symbol: TargetSymbol;
  direction: TargetDirection;
  level_inr_per_gram: number;
  armed: number;
  triggered_at: string | null;
}

/**
 * Create a target, or re-arm the identical one. The unique index makes a
 * repeated /alert the same target rather than a duplicate that would fire
 * twice, and re-issuing after it fired arms it again.
 */
export async function saveTarget(
  env: Env,
  chatId: number,
  symbol: TargetSymbol,
  direction: TargetDirection,
  levelInrPerGram: number,
): Promise<number> {
  const row = await first<{ id: number }>(
    env.DB,
    `INSERT INTO price_alerts
       (chat_id, symbol, direction, level_inr_per_gram, armed, created_at)
     VALUES (?, ?, ?, ?, 1, ?)
     ON CONFLICT (chat_id, symbol, direction, level_inr_per_gram) DO UPDATE SET
       armed = 1,
       triggered_at = NULL
     RETURNING id`,
    chatId,
    symbol,
    direction,
    levelInrPerGram,
    new Date().toISOString(),
  );
  if (!row) throw new Error("target_insert_failed");
  return row.id;
}

export async function listTargets(env: Env, chatId: number): Promise<StoredTarget[]> {
  return all<StoredTarget>(
    env.DB,
    `SELECT id, symbol, direction, level_inr_per_gram, armed, triggered_at
       FROM price_alerts
      WHERE chat_id = ?
      ORDER BY armed DESC, id`,
    chatId,
  );
}

/** True when a target with that id belonged to this chat and was deleted. */
export async function removeTarget(env: Env, chatId: number, id: number): Promise<boolean> {
  const result = await run(
    env.DB,
    "DELETE FROM price_alerts WHERE id = ? AND chat_id = ?",
    id,
    chatId,
  );
  return (result.meta.changes ?? 0) > 0;
}

/** Disarm targets that have fired. They stay visible in /alert. */
export async function disarmTargets(env: Env, ids: number[], now: Date): Promise<void> {
  if (ids.length === 0) return;
  const iso = now.toISOString();
  await batch(
    env.DB,
    ids.map((id) => ({
      sql: "UPDATE price_alerts SET armed = 0, triggered_at = ? WHERE id = ? AND armed = 1",
      params: [iso, id],
    })),
  );
}
