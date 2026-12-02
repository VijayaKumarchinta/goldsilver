// The automation loop. One cron tick (every minute) replaces the APScheduler
// jobs, the leader lock and the external cron entirely:
//
//   1. fetch and store the quote;
//   2. archive a chart snapshot on the chart cadence;
//   3. decide whether a delivery slot is due, and fan it out;
//   4. let the caller run the delivery sweep.
//
// Slot ownership is decided by inserting the slot key into `slots`, whose
// primary key is the idempotency check. Two invocations in the same minute
// cannot both win, and a slot with no subscribers no longer raises an error.

import { num } from "../env.js";
import type { Env } from "../env.js";
import { fetchQuote } from "../providers/gold.js";
import { findAlertTargets } from "../market/anomaly.js";
import { buildSnapshot, messageSafe, type Snapshot } from "../market/snapshot.js";
import { saveLiveQuote, saveSnapshot, todayOpen } from "../market/store.js";
import { enqueue, enqueueForCadence } from "../queue/jobs.js";
import { istParts, marketBoundary, marketOpen } from "../time.js";

const MIN_ASK_DAILY = 1;
const MAX_ASK_DAILY = 500;

function validateStartup(env: Env): void {
  if (env.ANOMALY_Z_THRESHOLD !== undefined) {
    const parsed = Number(env.ANOMALY_Z_THRESHOLD);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      console.warn("anomaly_threshold_invalid", String(env.ANOMALY_Z_THRESHOLD));
    }
  }
  if (env.SEND_RATE_PER_SEC !== undefined) {
    const parsed = Number(env.SEND_RATE_PER_SEC);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      console.warn("send_rate_invalid", String(env.SEND_RATE_PER_SEC));
    }
  }
  if (env.ASK_DAILY_LIMIT !== undefined) {
    const parsed = Number(env.ASK_DAILY_LIMIT);
    if (!Number.isFinite(parsed) || parsed < MIN_ASK_DAILY || parsed > MAX_ASK_DAILY) {
      console.warn("ask_daily_limit_invalid", String(env.ASK_DAILY_LIMIT));
    }
  }
}

export interface TickResult {
  status: "ok" | "feed_unavailable";
  captured_at?: string;
  snapshot_id?: number;
  archived: boolean;
  slots: string[];
  queued: number;
  alerts: number;
  feedError?: string;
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
  const result: TickResult = {
    status: "ok",
    archived: false,
    slots: [],
    queued: 0,
    alerts: 0,
  };

  let snapshot: Snapshot | null = null;
  try {
    const quote = await fetchQuote(fetch, num(env.FEED_STALE_SECONDS, 300));
    await saveLiveQuote(env.DB, quote);
    const opens = await todayOpen(env.DB, now);
    snapshot = buildSnapshot(quote, opens, now);
    result.captured_at = snapshot.captured_at;
  } catch (error) {
    // Keep the previous quote in place; the feed-health block tells the
    // dashboard how stale it is. Never overwrite a good reading with nothing.
    result.status = "feed_unavailable";
    result.feedError = (error as Error).message.slice(0, 120);
    return result;
  }

  if (!messageSafe(snapshot)) return result;

  const interval = num(env.UPDATE_INTERVAL_MINUTES, 10);
  const chartEvery = num(env.CHART_SNAPSHOT_MINUTES, 5);
  const ist = istParts(now);
  const minute = ist.minute;

  const periodicDue = minute % interval === 0;
  const boundary = marketBoundary(now);
  const isOpen = marketOpen(now);

  // Chart history is written on its own cadence, but not on a minute that is
  // already writing a delivery snapshot.
  if (!periodicDue && minute % chartEvery === 0) {
    await saveSnapshot(env, snapshot, "chart_update");
    result.archived = true;
  }

  // Each cadence gets its own slot key. The Python scheduler fanned every
  // 10-minute slot out to `hourly` subscribers only, so anyone who chose `10m`
  // never received anything.
  if (periodicDue) {
    const slotTime = new Date(Math.floor(now.getTime() / (interval * 60_000)) * interval * 60_000);
    const slotKey = `periodic:${interval}m:${slotTime.toISOString()}`;
    const delivered = await deliver(env, snapshot, now, slotKey, `${interval}m`, "periodic");
    if (delivered) {
      result.slots.push(slotKey);
      result.snapshot_id = delivered.snapshotId;
      result.queued += delivered.queued;
      result.alerts = await fanOutAlerts(env, snapshot, delivered.snapshotId, now);
    }

    if (ist.minute === 0) {
      const hourlySlot = `periodic:hourly:${slotTime.toISOString()}`;
      const hourly = await deliver(env, snapshot, now, hourlySlot, "hourly", "periodic");
      if (hourly) {
        result.slots.push(hourlySlot);
        result.queued += hourly.queued;
      }
    }
  }

  // Market boundary notices go to open/close subscribers. The close notice is
  // sent at the 21:00 UTC break; the Python version gated it on the market
  // still being open, so it could never fire.
  if (boundary) {
    const weekday = now.getUTCDay();
    const tradingDay = weekday >= 1 && weekday <= 5;
    if (boundary === "open" ? isOpen : tradingDay) {
      const kind = boundary === "open" ? "market_open" : "market_close";
      const slotKey = `market:${boundary}:${ist.date}`;
      const delivered = await deliver(env, snapshot, now, slotKey, "open_close", kind);
      if (delivered) {
        result.slots.push(slotKey);
        result.queued += delivered.queued;
      }
    }
  }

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

async function fanOutAlerts(
  env: Env,
  snapshot: Snapshot,
  snapshotId: number,
  now: Date,
): Promise<number> {
  const targets = await findAlertTargets(env, snapshot, now);
  // One alert per chat per symbol per hour. The hour bucket in the slot key
  // gives the cooldown through the queue's own unique constraint, so a move
  // that stays anomalous is not re-sent every ten minutes.
  const bucket = now.toISOString().slice(0, 13);
  let created = 0;
  for (const target of targets) {
    const ok = await enqueue(env, {
      chatId: target.chat_id,
      snapshotId,
      kind: "alert",
      slotKey: `alert:${target.symbol}:${bucket}`,
      payload: { symbol: target.symbol, z_score: target.z_score, reason: target.reason },
      now,
    });
    if (ok) created += 1;
  }
  return created;
}

