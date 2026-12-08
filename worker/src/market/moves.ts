// One-percent move alerts.
//
// The rule is deliberately simple and stateless: compare the current per-gram
// price with the stored reading about an hour earlier. No per-chat baseline,
// no z-score window. Alerts go to `alerts_only` subscribers only.

import { all } from "../db.js";
import { num } from "../env.js";
import type { Env } from "../env.js";
import { normalizeMetals, type MetalName } from "../metals.js";
import type { Snapshot } from "./snapshot.js";

const SYMBOL = { gold: "XAU", silver: "XAG" } as const;
const LABEL = { gold: "Gold", silver: "Silver" } as const;

export interface MoveAlert {
  chat_id: number;
  symbol: "XAU" | "XAG";
  metals: MetalName[];
  reason: string;
}

/** Current price against the nearest stored reading 50–70 minutes ago. */
async function changeInLastHour(
  env: Env,
  symbol: "XAU" | "XAG",
  current: number,
  now: Date,
): Promise<number | null> {
  const until = new Date(now.getTime() - 50 * 60_000).toISOString();
  const since = new Date(now.getTime() - 70 * 60_000).toISOString();
  const row = await all<{ inr_per_gram: number }>(
    env.DB,
    `SELECT m.inr_per_gram
       FROM metal_prices m
       JOIN snapshots s ON s.id = m.snapshot_id
      WHERE m.symbol = ? AND s.captured_at >= ? AND s.captured_at <= ?
      ORDER BY s.captured_at DESC
      LIMIT 1`,
    symbol,
    since,
    until,
  );
  const previous = row[0]?.inr_per_gram;
  if (typeof previous !== "number" || previous <= 0) return null;
  return ((current - previous) / previous) * 100;
}

export async function findMoveAlerts(
  env: Env,
  snapshot: Snapshot,
  now: Date = new Date(),
): Promise<MoveAlert[]> {
  const threshold = num(env.ALERT_MOVE_PERCENT, 1);
  const alerts: MoveAlert[] = [];

  for (const metal of ["gold", "silver"] as const) {
    const current = snapshot.metals[SYMBOL[metal]]?.inr_per_gram;
    if (typeof current !== "number") continue;
    const pct = await changeInLastHour(env, SYMBOL[metal], current, now);
    if (pct === null || Math.abs(pct) < threshold) continue;

    const subscribers = await all<{ chat_id: number; metals: string }>(
      env.DB,
      `SELECT s.chat_id, s.metals
         FROM subscriptions s
         JOIN chats c ON c.chat_id = s.chat_id
        WHERE s.enabled = 1 AND s.cadence = 'alerts_only' AND c.status = 'active'
          AND s.metals LIKE ?
        ORDER BY s.chat_id`,
      `%${metal}%`,
    );

    const arrow = pct >= 0 ? "▲" : "▼";
    const reason = `${LABEL[metal]} moved ${arrow} ${Math.abs(pct).toFixed(1)}% in the last hour`;
    for (const sub of subscribers) {
      alerts.push({
        chat_id: sub.chat_id,
        symbol: SYMBOL[metal],
        metals: normalizeMetals(JSON.parse(sub.metals || "[]")),
        reason,
      });
    }
  }
  return alerts;
}
