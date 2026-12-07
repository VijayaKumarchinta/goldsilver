// Daily bars, derived from stored snapshots.
//
// A bar is one IST day of a metal: open, high, low and close in INR per gram.
// It is computed once per day and stored, so a 1Y chart does not depend on the
// 90-day snapshot retention and a digest cannot disagree with the chart.

import { all, run } from "../db.js";
import type { Env } from "../env.js";
import { istParts } from "../time.js";

export type BarSymbol = "XAU" | "XAG";

export interface DailyBar {
  bar_date: string;
  symbol: BarSymbol;
  open_inr_per_gram: number;
  high_inr_per_gram: number;
  low_inr_per_gram: number;
  close_inr_per_gram: number;
  samples: number;
}

// IST is UTC+05:30 year-round; there is no daylight saving to account for.
const IST_OFFSET_MS = (5 * 60 + 30) * 60_000;

/** The IST calendar date of an instant, as YYYY-MM-DD. */
export function istDateOf(at: Date): string {
  const parts = istParts(at);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

/** The IST date before the given one exist by subtracting a day from noon UTC. */
export function previousIstDate(istDate: string): string {
  const noonUtc = Date.parse(`${istDate}T12:00:00Z`);
  return istDateOf(new Date(noonUtc - 24 * 3600_000));
}

function istDayRange(istDate: string): { start: string; end: string } {
  const startMs = Date.parse(`${istDate}T00:00:00Z`) - IST_OFFSET_MS;
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(startMs + 24 * 3600_000).toISOString(),
  };
}

/**
 * Rebuild the bar for one IST date from the snapshots stored for it.
 * Returns the number of rows written (0 when the day has no data).
 */
export async function buildDailyBar(env: Env, istDate: string, now: Date = new Date()): Promise<number> {
  const { start, end } = istDayRange(istDate);
  const rows = await all<{ symbol: BarSymbol; inr_per_gram: number }>(
    env.DB,
    `SELECT m.symbol, m.inr_per_gram
       FROM snapshots s
       JOIN metal_prices m ON m.snapshot_id = s.id
      WHERE s.captured_at >= ? AND s.captured_at < ?
      ORDER BY s.captured_at ASC`,
    start,
    end,
  );
  if (rows.length === 0) return 0;

  const grouped = new Map<BarSymbol, number[]>();
  for (const row of rows) {
    const list = grouped.get(row.symbol) ?? [];
    list.push(row.inr_per_gram);
    grouped.set(row.symbol, list);
  }

  const iso = now.toISOString();
  let written = 0;
  for (const [symbol, prices] of grouped) {
    if (prices.length === 0) continue;
    await run(
      env.DB,
      `INSERT INTO daily_bars
         (bar_date, symbol, open_inr_per_gram, high_inr_per_gram, low_inr_per_gram,
          close_inr_per_gram, samples, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (bar_date, symbol) DO UPDATE SET
         open_inr_per_gram = excluded.open_inr_per_gram,
         high_inr_per_gram = excluded.high_inr_per_gram,
         low_inr_per_gram = excluded.low_inr_per_gram,
         close_inr_per_gram = excluded.close_inr_per_gram,
         samples = excluded.samples,
         created_at = excluded.created_at`,
      istDate,
      symbol,
      prices[0],
      Math.max(...prices),
      Math.min(...prices),
      prices[prices.length - 1],
      prices.length,
      iso,
    );
    written += 1;
  }
  return written;
}

/**
 * Rebuild the last `days` bars, newest first. The daily trigger only sees one
 * day, so a run that was skipped would otherwise leave a permanent hole.
 */
export async function rebuildDailyBars(env: Env, days = 7, now: Date = new Date()): Promise<number> {
  let written = 0;
  let date = istDateOf(now);
  for (let i = 0; i < days; i += 1) {
    written += await buildDailyBar(env, date, now);
    date = previousIstDate(date);
  }
  return written;
}

export async function barsForRange(env: Env, days: number, now: Date = new Date()): Promise<DailyBar[]> {
  const since = previousIstDate(istDateOf(new Date(now.getTime() - days * 24 * 3600_000)));
  return all<DailyBar>(
    env.DB,
    `SELECT bar_date, symbol, open_inr_per_gram, high_inr_per_gram, low_inr_per_gram,
            close_inr_per_gram, samples
       FROM daily_bars
      WHERE bar_date >= ?
      ORDER BY bar_date ASC`,
    since,
  );
}

/** The most recent bar for one metal, or null. */
export async function latestBar(env: Env, symbol: BarSymbol): Promise<DailyBar | null> {
  const rows = await all<DailyBar>(
    env.DB,
    `SELECT bar_date, symbol, open_inr_per_gram, high_inr_per_gram, low_inr_per_gram,
            close_inr_per_gram, samples
       FROM daily_bars
      WHERE symbol = ?
      ORDER BY bar_date DESC
      LIMIT 1`,
    symbol,
  );
  return rows[0] ?? null;
}
