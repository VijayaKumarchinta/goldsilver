// Chart series from stored snapshots.
//
// The Postgres version picked a provider family (mcx / spot / estimate) so two
// feeders never mixed in one trace. There is exactly one feeder now, so the
// filter is gone; the outlier drop and the point budget remain, because they
// protect the axis from a bad stored row.

import { all, round2 } from "../db.js";

const RANGE_HOURS: Record<string, number> = { "1D": 24, "7D": 168, "30D": 720 };

/** The ranges this endpoint can serve, in menu order. */
export const CHART_RANGES = ["1D", "7D", "30D"] as const;

const MAX_POINTS: Record<string, number> = { "1D": 288, "7D": 336, "30D": 360 };

export interface ChartSeries {
  labels: string[];
  gold: (number | null)[];
  silver: (number | null)[];
  live: boolean;
  /** Why the series is empty or partial, in words the dashboard can show. */
  note?: string;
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
 * asked for an unsupported range and was handed a week of data cannot tell the
 * difference, and would draw a chart that silently misrepresents the span.
 */
export async function chartHistory(
  db: D1Database,
  range: string,
  now: Date = new Date(),
): Promise<ChartSeries | null> {
  if (!(range in RANGE_HOURS)) return null;
  const since = new Date(now.getTime() - RANGE_HOURS[range] * 3600_000).toISOString();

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
  const bounded = downsample(points, MAX_POINTS[range]);

  return {
    labels: bounded.map((p) => p.time),
    // Gold is charted per 10 g, silver per gram — the dashboard's convention.
    gold: bounded.map((p) => (p.XAU === null ? null : round2(p.XAU * 10))),
    silver: bounded.map((p) => (p.XAG === null ? null : round2(p.XAG))),
    live: true,
  };
}
