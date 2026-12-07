// Delivery-gap monitor.
//
// The 2026-12-05 incident ran for 46 hours: snapshots kept being stored while no
// delivery slot was claimed, and nothing said so. This module answers one
// question from the slot ledger — "were the last few intervals actually acted
// on?" — so a silent delivery outage becomes a visible one.
//
// What counts as evidence for an interval:
//
//   * `periodic:<n>m:<stamp>`  — a slot was claimed and messages queued, or
//   * `unchanged:<n>m:<stamp>` — the tick ran, evaluated the gate and found
//     nobody due. A genuinely flat market is healthy, not a gap, so the tick
//     records that decision too.
//
// An interval with neither is the failure this monitor exists to catch:
// snapshots may be arriving, but the delivery path is not running.
//
// Limits, stated rather than implied:
//
//   * If the cron stops completely, no tick runs and this check cannot run.
//     That case is covered from outside by /api/health/ready, which evaluates
//     the same rule read-only, so an uptime monitor sees it.
//   * It only judges intervals where the market was open for the whole window
//     and at least one subscriber is active; anything else expects no delivery.

import { all, first } from "../db.js";
import type { Env } from "../env.js";
import { marketState, parseHolidays } from "../market/calendar.js";

/** Consecutive intervals with no evidence before a gap is declared. */
export const GAP_INTERVALS = 3;

export interface GapStatus {
  /** How many past intervals were examined. */
  checked: number;
  /** Slot stamps that should have carried evidence and did not. */
  missing: string[];
  gap: boolean;
  /** Why the check was skipped, when it was. */
  skipped?: "no_subscribers" | "market_closed";
}

/** The aligned interval stamps before `now`, oldest first. */
export function expectedSlots(now: Date, intervalMinutes: number, count = GAP_INTERVALS): string[] {
  const span = intervalMinutes * 60_000;
  const current = Math.floor(now.getTime() / span) * span;
  const stamps: string[] = [];
  for (let i = count; i >= 1; i -= 1) {
    stamps.push(new Date(current - i * span).toISOString());
  }
  return stamps;
}

async function hasActiveSubscribers(env: Env): Promise<boolean> {
  const row = await first<{ n: number }>(
    env.DB,
    `SELECT COUNT(*) AS n
       FROM subscriptions s
       JOIN chats c ON c.chat_id = s.chat_id
      WHERE s.enabled = 1 AND c.status = 'active'`,
  );
  return (row?.n ?? 0) > 0;
}

/**
 * Evaluate the last GAP_INTERVALS intervals. Read-only: no slot is claimed, so
 * this is safe to call from a health check.
 */
export async function detectDeliveryGap(
  env: Env,
  now: Date = new Date(),
  intervalMinutes = 10,
): Promise<GapStatus> {
  const stamps = expectedSlots(now, intervalMinutes);
  const empty = (skipped: GapStatus["skipped"]): GapStatus => ({
    checked: 0,
    missing: [],
    gap: false,
    skipped,
  });

  if (!(await hasActiveSubscribers(env))) return empty("no_subscribers");

  // Both ends of the window must be open. A window that starts before the open
  // would otherwise be reported as a gap on every trading morning.
  const holidays = parseHolidays(env.MARKET_HOLIDAYS);
  if (marketState(now, holidays).status !== "OPEN") return empty("market_closed");
  if (marketState(new Date(stamps[0]), holidays).status !== "OPEN") return empty("market_closed");

  const keys = stamps.flatMap((stamp) => [
    `periodic:${intervalMinutes}m:${stamp}`,
    `unchanged:${intervalMinutes}m:${stamp}`,
  ]);
  const placeholders = keys.map(() => "?").join(",");
  const rows = await all<{ slot_key: string }>(
    env.DB,
    `SELECT slot_key FROM slots WHERE slot_key IN (${placeholders})`,
    ...keys,
  );
  const found = new Set(rows.map((row) => row.slot_key));

  const missing = stamps.filter(
    (stamp) =>
      !found.has(`periodic:${intervalMinutes}m:${stamp}`) &&
      !found.has(`unchanged:${intervalMinutes}m:${stamp}`),
  );

  return {
    checked: stamps.length,
    missing,
    gap: missing.length >= GAP_INTERVALS,
  };
}
