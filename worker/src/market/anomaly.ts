// Z-score anomaly detection.
//
// One behaviour is fixed versus the Python original: it selected the *oldest*
// 60 rows of the last 24 hours, which meant the window never moved. This takes
// the newest 60.

import { all } from "../db.js";
import type { Env } from "../env.js";
import type { Snapshot } from "./snapshot.js";
import { normalizeMetals, type MetalName } from "../metals.js";

const MIN_Z = 0.1;
const MAX_Z = 10;
const WINDOW_POINTS = 60;

export const DEFAULT_Z = 2.5;

function configThreshold(env: Env): number {
  const raw = env.ANOMALY_Z_THRESHOLD;
  if (raw === undefined || raw === "") return DEFAULT_Z;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < MIN_Z || parsed > MAX_Z) return DEFAULT_Z;
  return parsed;
}

export interface AlertTarget {
  chat_id: number;
  symbol: "XAU" | "XAG";
  z_score: number;
  reason: string;
  /** The subscriber's metal selection, so the alert matches what they get. */
  metals: MetalName[];
}

export async function recentPrices(
  db: D1Database,
  symbol: "XAU" | "XAG",
  now: Date = new Date(),
): Promise<number[]> {
  const since = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const rows = await all<{ inr_per_gram: number }>(
    db,
    `SELECT m.inr_per_gram
       FROM metal_prices m
       JOIN snapshots s ON s.id = m.snapshot_id
      WHERE m.symbol = ? AND s.captured_at >= ?
      ORDER BY s.captured_at DESC
      LIMIT ?`,
    symbol,
    since,
    WINDOW_POINTS,
  );
  // Newest-first for the LIMIT, oldest-last for the caller.
  return rows.map((row) => row.inr_per_gram).reverse();
}

export function zScore(current: number, history: number[]): number {
  if (history.length < 10) return 0;
  const mean = history.reduce((sum, value) => sum + value, 0) / history.length;
  if (mean === 0) return 0;
  const variance =
    history.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (history.length - 1);
  const sd = Math.sqrt(variance);
  if (!Number.isFinite(sd) || sd === 0) return 0;
  return (current - mean) / sd;
}

export async function findAlertTargets(
  env: Env,
  snapshot: Snapshot,
  now: Date = new Date(),
): Promise<AlertTarget[]> {
  const targets: AlertTarget[] = [];
  for (const symbol of ["XAU", "XAG"] as const) {
    const current = snapshot.metals[symbol]?.inr_per_gram;
    if (typeof current !== "number") continue;

    const history = await recentPrices(env.DB, symbol, now);
    if (history.length === 0) continue;

    const z = zScore(current, history);
    if (Math.abs(z) < configThreshold(env)) continue;

    const metalName = symbol === "XAU" ? "gold" : "silver";
    const subscribers = await all<{ chat_id: number; alert_z: number | null; metals: string }>(
      env.DB,
      `SELECT s.chat_id, s.alert_z, s.metals
         FROM subscriptions s
         JOIN chats c ON c.chat_id = s.chat_id
        WHERE s.enabled = 1
          AND s.cadence = 'alerts_only'
          AND c.status = 'active'
          AND s.metals LIKE ?`,
      `%${metalName}%`,
    );

    for (const sub of subscribers) {
      const threshold = sub.alert_z ?? configThreshold(env);
      if (Math.abs(z) < threshold) continue;
      targets.push({
        chat_id: sub.chat_id,
        symbol,
        z_score: z,
        reason: `Price move detected: ${metalName} shifted ${Math.abs(z).toFixed(1)} standard deviations`,
        metals: normalizeMetals(JSON.parse(sub.metals || "[]")),
      });
    }
  }
  return targets;
}
