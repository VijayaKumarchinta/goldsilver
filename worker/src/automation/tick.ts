// The automation loop. One cron tick (every minute) replaces the scheduler:
//
//   1. fetch and store the quote;
//   2. archive a chart snapshot every five minutes;
//   3. at fixed IST slots, queue the scheduled messages:
//        daily  09:00 and 23:00 IST (skipped on a CLOSED day)
//        hourly on the hour, 08:00–22:00 IST while the market is OPEN
//   4. queue 1% move alerts and triggered price targets;
//   5. let the caller run the delivery sweep.
//
// Slot ownership is decided by inserting the slot key into `slots`, whose
// primary key is the idempotency check. A five-minute acceptance window makes a
// skipped cron minute forgiving without ever sending twice.

import type { Env } from "../env.js";
import { fetchQuote } from "../providers/gold.js";
import { marketState, type MarketStatus } from "../market/calendar.js";
import { taxRates } from "../market/tax.js";
import { findMoveAlerts } from "../market/moves.js";
import { messageSafe, type Snapshot } from "../market/snapshot.js";
import {
  feedStaleSeconds,
  fxStaleSeconds,
  holidaysFor,
  saveLiveQuote,
  saveSnapshot,
  todayOpen,
  snapshotFromQuote,
} from "../market/store.js";
import { enqueue, enqueueForCadence } from "../queue/jobs.js";
import { EVENING_HOUR_IST, HOURLY_HOURS_IST, MORNING_HOUR_IST } from "../config.js";
import { isPaused } from "../settings.js";
import { disarmTargets, findTriggeredTargets, formatTargetReason } from "../market/targets.js";
import { istParts } from "../time.js";

/** Chart history granularity, in minutes. */
const CHART_SNAPSHOT_MINUTES = 5;
/** A slot is accepted for the first five minutes of its hour. */
const SLOT_WINDOW_MINUTES = 5;

export interface TickResult {
  status: "ok" | "feed_unavailable";
  captured_at?: string;
  snapshot_id?: number;
  market_status: MarketStatus;
  archived: boolean;
  slots: string[];
  queued: number;
  alerts: number;
  /** Deliveries were held by the operator; nothing was queued. */
  paused?: boolean;
  feedError?: string;
  snapshot?: Snapshot;
}

export async function claimSlot(env: Env, slotKey: string, now: Date): Promise<boolean> {
  const result = await env.DB.prepare(
    "INSERT INTO slots (slot_key, created_at) VALUES (?, ?) ON CONFLICT (slot_key) DO NOTHING",
  )
    .bind(slotKey, now.toISOString())
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function dataTick(env: Env, now: Date = new Date()): Promise<TickResult> {
  const holidays = holidaysFor(env);
  const state = marketState(now, holidays);
  const result: TickResult = {
    status: "ok",
    market_status: state.status,
    archived: false,
    slots: [],
    queued: 0,
    alerts: 0,
  };

  let snapshot: Snapshot | null = null;
  try {
    // A successful HTTP response is not enough: the provider quote itself must
    // be fresh, and the FX rate must be usable before INR values are published.
    const quote = await fetchQuote(
      fetch,
      feedStaleSeconds(env),
      fxStaleSeconds(env),
      10_000,
      now,
    );
    await saveLiveQuote(env.DB, quote, {
      marketStatus: state.status,
      feedStatus: "LIVE",
      tax: taxRates(env),
    });
    const opens = await todayOpen(env.DB, now);
    snapshot = snapshotFromQuote(env, quote, opens, now);
    result.captured_at = snapshot.captured_at;
    result.snapshot = snapshot;

  } catch (error) {
    // Keep the previous quote in place; the feed-health block tells the
    // dashboard how stale it is. Never overwrite a good reading with nothing.
    result.status = "feed_unavailable";
    result.feedError = (error as Error).message.slice(0, 120);
    // Paused deliveries are held, not lost: report the pause alongside the
    // feed failure so the operator can tell the two situations apart.
    if (await isPaused(env)) result.paused = true;
    return result;
  }

  if (!messageSafe(snapshot)) {
    // The feed answered but the snapshot cannot be published (a metal or the
    // FX rate is missing or non-positive). Report it as a feed failure rather
    // than "ok", so the operator sees the gap. The last good quote is still
    // stored, so the dashboard keeps showing it.
    result.status = "feed_unavailable";
    result.feedError = "incomplete_snapshot";
    // A paused operator is told about the pause as well, so the two situations
    // can be told apart.
    if (await isPaused(env)) result.paused = true;
    return result;
  }

  const ist = istParts(now);

  // Chart history is written on its own cadence.
  if (ist.minute % CHART_SNAPSHOT_MINUTES === 0) {
    await saveSnapshot(env, snapshot, "chart_update");
    result.archived = true;
  }

  // An operator pause holds every scheduled send but not the feed: the
  // snapshot is still stored so the dashboard stays current.
  const paused = await isPaused(env);
  if (paused) {
    result.paused = true;
    // When paused, skip slot delivery and alerts but keep the snapshot so the
    // dashboard stays current.
    return result;
  }

  const atSlot = ist.minute < SLOT_WINDOW_MINUTES;
  if (atSlot) {
    if (state.status === "OPEN" && ist.hour >= HOURLY_HOURS_IST[0] && ist.hour <= HOURLY_HOURS_IST[1]) {
      const slotKey = `periodic:hourly:${ist.date}:${ist.hour}`;
      const delivered = await deliver(env, snapshot, now, slotKey, "hourly", "periodic");
      if (delivered) {
        result.slots.push(slotKey);
        result.snapshot_id = delivered.snapshotId;
        result.queued += delivered.queued;
      }
    }

    if (ist.hour === MORNING_HOUR_IST && state.status !== "CLOSED") {
      const slotKey = `daily:morning:${ist.date}`;
      const delivered = await deliver(env, snapshot, now, slotKey, "daily", "daily_morning");
      if (delivered) {
        result.slots.push(slotKey);
        result.snapshot_id = result.snapshot_id ?? delivered.snapshotId;
        result.queued += delivered.queued;
      }
    }

    if (ist.hour === EVENING_HOUR_IST && state.status !== "CLOSED") {
      const slotKey = `daily:evening:${ist.date}`;
      const delivered = await deliver(env, snapshot, now, slotKey, "daily", "daily_evening");
      if (delivered) {
        result.slots.push(slotKey);
        result.snapshot_id = result.snapshot_id ?? delivered.snapshotId;
        result.queued += delivered.queued;
      }
    }
  }

  // Alerts are event-driven, not slot-driven: a 1% move or a price-target
  // crossing must not wait for an unrelated send.
  result.alerts = await fanOutAlerts(env, snapshot, now);
  return result;
}

/**
 * Claim one slot, store the snapshot it will deliver, and queue the jobs.
 * Returns null when another invocation already owns the slot.
 */
async function deliver(
  env: Env,
  snapshot: Snapshot,
  now: Date,
  slotKey: string,
  cadence: string,
  kind: string,
): Promise<{ snapshotId: number; queued: number } | null> {
  if (!(await claimSlot(env, slotKey, now))) return null;
  const snapshotId = await saveSnapshot(env, snapshot, kind);
  const queued = await enqueueForCadence(env, cadence, snapshotId, kind, slotKey, now);
  return { snapshotId, queued };
}

async function fanOutAlerts(env: Env, snapshot: Snapshot, now: Date): Promise<number> {
  const moves = await findMoveAlerts(env, snapshot, now);
  const priceTargets = await findTriggeredTargets(env, snapshot);
  if (moves.length === 0 && priceTargets.length === 0) return 0;

  // Alerts need a snapshot id for the ledger, but only when something fires.
  // A quiet tick writes no alert snapshot, because no job references it.
  const snapshotId = await saveSnapshot(env, snapshot, "alert");

  // One move alert per metal per hour: the hour bucket in the slot key gives
  // the cooldown through the queue's own unique constraint.
  const bucket = now.toISOString().slice(0, 13);
  let created = 0;
  for (const move of moves) {
    const ok = await enqueue(env, {
      chatId: move.chat_id,
      snapshotId,
      kind: "alert",
      slotKey: `alert:${move.symbol}:${bucket}`,
      payload: {
        symbol: move.symbol,
        reason: move.reason,
        metals: move.metals,
        cadence: "alerts_only",
      },
      now,
    });
    if (ok) created += 1;
  }

  // A price target fires once: the slot key is the target id, so a retried
  // sweep cannot send it twice, and it disarms rather than repeating.
  for (const target of priceTargets) {
    const ok = await enqueue(env, {
      chatId: target.chat_id,
      snapshotId,
      kind: "price_target",
      slotKey: `target:${target.id}`,
      payload: {
        symbol: target.symbol,
        direction: target.direction,
        level: target.level,
        reason: formatTargetReason(target),
        metals: target.metals,
        cadence: target.cadence ?? "alerts_only",
      },
      now,
    });
    if (ok) created += 1;
  }
  await disarmTargets(env, priceTargets.map((target) => target.id), now);
  return created;
}
