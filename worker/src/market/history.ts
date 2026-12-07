// Chart series from stored snapshots.
//
// The Postgres version picked a provider family (mcx / spot / estimate) so two
// feeders never mixed in one trace. There is exactly one feeder now, so the
// filter is gone; the outlier drop and the point budget remain, because they
// protect the axis from a bad stored row.

import { all, round2 } from "../db.js";

const RANGE_HOURS: Record<string, number> = { "1D": 24, "7D": 168, "30D": 720 };

/** The ranges this endpoint can serve, in menu order. */
export const CHART_RANGES = ["1D", "7D", "30D", "1Y"] as const;

/**
 * Below this many daily bars a 1Y series is not a year, and drawing it would
 * imply a span the data does not cover.
 */
const MIN_YEAR_BARS = 30;
const MAX_POINTS: Record<string, number> = { "1D": 288, "7D": 336, "30D": 360 };

export interface ChartSeries {
  labels: string[];
  gold: (number | null)[];
  silver: (number | null)[];
  live: boolean;
  /** Why the series is empty or partial, in words the dashboard can show. */
  note?: string;
  /** The series is a completed-day series rather than intraday snapshots. */
  daily?: boolean;
}

function dropOutliers(
  points: { time: string; XAU: number | null; XAG: number | null }[],
  symbol: "XAU" | "XAG",
): void {
  const values = points
    .map((p) => p[symbol])
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  if (values.length < 3) return;

  const median = values[Math.floor(values.length / 2)];
  if (median <= 0) return;

  for (const point of points) {
    const value = point[symbol];
    if (value !== null && (value < median / 5 || value > median * 5)) {
      point[symbol] = null;
    }
  }
}

function downsample<T>(items: T[], maxPoints: number): T[] {
  if (items.length <= maxPoints) return items;
  const step = items.length / (maxPoints - 1);
  const indexes = new Set<number>();
  for (let i = 0; i < maxPoints - 1; i += 1) indexes.add(Math.floor(i * step));
  indexes.add(items.length - 1);
  return [...indexes].sort((a, b) => a - b).map((i) => items[i]);
}

/**
 * Series for a supported range, or null for an unsupported one.
 *
 * Returning null rather than falling back to 7D is deliberate: a caller that
 * asked for 1Y and was handed a week of data cannot tell the difference, and
 * would draw a chart that silently misrepresents the span.
 */
export async function chartHistory(
  db: D1Database,
  range: string,
  now: Date = new Date(),
): Promise<ChartSeries | null> {
  if (range === "1Y") return yearHistory(db);
  if (!(range in RANGE_HOURS)) return null;
  const key = range;
  const since = new Date(now.getTime() - RANGE_HOURS[key] * 3600_000).toISOString();

  const rows = await all<{ captured_at: string; symbol: "XAU" | "XAG"; inr_per_gram: number }>(
    db,
    `SELECT s.captured_at, m.symbol, m.inr_per_gram
       FROM snapshots s
       JOIN metal_prices m ON m.snapshot_id = s.id
      WHERE s.captured_at >= ?
      ORDER BY s.captured_at ASC`,
    since,
  );

  if (rows.length === 0) return { labels: [], gold: [], silver: [], live: false };

  const byTime = new Map<string, { time: string; XAU: number | null; XAG: number | null }>();
  for (const row of rows) {
    const time = row.captured_at.replace("T", " ");
    const point = byTime.get(time) ?? { time, XAU: null, XAG: null };
    point[row.symbol] = row.inr_per_gram;
    byTime.set(time, point);
  }

  const points = [...byTime.values()].sort((a, b) => a.time.localeCompare(b.time));
  dropOutliers(points, "XAU");
  dropOutliers(points, "XAG");
  const bounded = downsample(points, MAX_POINTS[key]);

  return {
    labels: bounded.map((p) => p.time),
    // Gold is charted per 10 g, silver per gram — the dashboard's convention.
    gold: bounded.map((p) => (p.XAU === null ? null : round2(p.XAU * 10))),
    silver: bounded.map((p) => (p.XAG === null ? null : round2(p.XAG))),
    live: true,
  };
}

/**
 * A year of completed days from daily_bars. Intraday snapshots are retained for
 * 90 days, so they cannot answer this range; the daily table can.
 */
async function yearHistory(db: D1Database): Promise<ChartSeries> {
  const rows = await all<{
    bar_date: string;
    symbol: "XAU" | "XAG";
    close_inr_per_gram: number;
  }>(
    db,
    `SELECT bar_date, symbol, close_inr_per_gram
       FROM daily_bars
      ORDER BY bar_date ASC`,
  );

  const dates = [...new Set(rows.map((row) => row.bar_date))];
  if (dates.length < MIN_YEAR_BARS) {
    return {
      labels: [],
      gold: [],
      silver: [],
      live: false,
      daily: true,
      note: `A 1Y chart needs at least ${MIN_YEAR_BARS} completed days; only ${dates.length} are stored so far.`,
    };
  }

  const byDate = new Map<string, { XAU: number | null; XAG: number | null }>();
  for (const row of rows) {
    const point = byDate.get(row.bar_date) ?? { XAU: null, XAG: null };
    point[row.symbol] = row.close_inr_per_gram;
    byDate.set(row.bar_date, point);
  }

  const labels = [...byDate.keys()];
  return {
    labels,
    // Same dashboard convention as the intraday series: gold per 10 g.
    gold: labels.map((label) => {
      const value = byDate.get(label)?.XAU;
      return typeof value === "number" ? round2(value * 10) : null;
    }),
    silver: labels.map((label) => {
      const value = byDate.get(label)?.XAG;
      return typeof value === "number" ? round2(value) : null;
    }),
    live: false,
    daily: true,
  };
}
