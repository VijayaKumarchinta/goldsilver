// Read-only queries behind /ask. They answer from stored data only, so an
// answer can never disagree with the dashboard or the last delivered message.

import { all, first } from "../db.js";
import type { Env } from "../env.js";

import { formatIst, istHourInstant, istParts } from "../time.js";
import type { MetalName } from "../metals.js";

export type { MetalName } from "../metals.js";

const SYMBOL: Record<MetalName, "XAU" | "XAG"> = { gold: "XAU", silver: "XAG" };
const LABEL: Record<MetalName, string> = { gold: "Gold 24K", silver: "Silver 999" };

export function metalLabel(metal: MetalName): string {
  return LABEL[metal];
}

export interface PricePoint {
  perGram: number;
  per10g: number;
  readingTime: string;
  provider: string;
}

export async function latestPrice(env: Env, metal: MetalName): Promise<PricePoint | null> {
  const row = await first<{
    captured_at: string;
    gold_inr_per_gram: number;
    silver_inr_per_gram: number;
    provider: string;
  }>(env.DB, "SELECT captured_at, gold_inr_per_gram, silver_inr_per_gram, provider FROM live_quote WHERE id = 1");
  if (!row) return null;
  const perGram = SYMBOL[metal] === "XAU" ? row.gold_inr_per_gram : row.silver_inr_per_gram;
  return {
    perGram,
    per10g: perGram * 10,
    readingTime: formatIst(row.captured_at),
    provider: row.provider,
  };
}

/** UTC bounds of an IST calendar day (YYYY-MM-DD). */
export function istDayBounds(dateIso: string): { start: string; end: string } | null {
  const [year, month, day] = dateIso.split("-").map(Number);
  if (!year || !month || !day) return null;
  const startMs = Date.UTC(year, month - 1, day) - 5.5 * 3600_000;
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(startMs + 24 * 3600_000).toISOString(),
  };
}

export interface DaySummary {
  open: number;
  high: number;
  low: number;
  close: number;
  closeTime: string;
}

export async function daySummary(
  env: Env,
  metal: MetalName,
  dateIso: string,
): Promise<DaySummary | null> {
  const bounds = istDayBounds(dateIso);
  if (!bounds) return null;

  const rows = await all<{ captured_at: string; inr_per_gram: number }>(
    env.DB,
    `SELECT s.captured_at, m.inr_per_gram
       FROM metal_prices m
       JOIN snapshots s ON s.id = m.snapshot_id
      WHERE m.symbol = ? AND s.captured_at >= ? AND s.captured_at < ?
      ORDER BY s.captured_at ASC`,
    SYMBOL[metal],
    bounds.start,
    bounds.end,
  );
  if (rows.length === 0) return null;

  const values = rows.map((row) => row.inr_per_gram);
  return {
    open: values[0],
    high: Math.max(...values),
    low: Math.min(...values),
    close: values[values.length - 1],
    closeTime: formatIst(rows[rows.length - 1].captured_at),
  };
}

export interface Change {
  from: number;
  to: number;
  percent: number;
}

export async function rangeChange(
  env: Env,
  metal: MetalName,
  hours: number,
  now: Date = new Date(),
): Promise<Change | null> {
  const since = new Date(now.getTime() - hours * 3600_000).toISOString();
  const rows = await all<{ inr_per_gram: number }>(
    env.DB,
    `SELECT m.inr_per_gram
       FROM metal_prices m
       JOIN snapshots s ON s.id = m.snapshot_id
      WHERE m.symbol = ? AND s.captured_at >= ?
      ORDER BY s.captured_at ASC`,
    SYMBOL[metal],
    since,
  );
  if (rows.length < 2) return null;

  const from = rows[0].inr_per_gram;
  const to = rows[rows.length - 1].inr_per_gram;
  if (from <= 0) return null;
  return { from, to, percent: ((to - from) / from) * 100 };
}

/** Yesterday's IST date relative to `now`. */
export function yesterdayIso(now: Date = new Date()): string {
  const p = istParts(now);
  const previous = new Date(Date.UTC(p.year, p.month - 1, p.day) - 24 * 3600_000);
  return previous.toISOString().slice(0, 10);
}

export function todayIso(now: Date = new Date()): string {
  return istParts(now).date;
}
