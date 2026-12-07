// The automation loop. One cron tick (every minute) replaces the APScheduler
// jobs, the leader lock and the external cron entirely:
//
//   1. fetch and store the quote;
//   2. archive a chart snapshot on the chart cadence;
//   3. fan out a delivery slot only when the market is open, both feeds and FX
//      are fresh, the price changed, and the slot is unclaimed;
//   4. send one closed notice when the market leaves OPEN;
//   5. let the caller run the delivery sweep.
//
// Slot ownership is decided by inserting the slot key into `slots`, whose
// primary key is the idempotency check. Two invocations in the same minute
// cannot both win, and a slot with no subscribers no longer raises an error.

import { num } from "../env.js";
import type { Env } from "../env.js";
import { fetchQuote } from "../providers/gold.js";
import { marketState, openSessionStart, type MarketStatus } from "../market/calendar.js";
import { taxRates } from "../market/tax.js";
import { findAlertTargets } from "../market/anomaly.js";
import { messageSafe, type Snapshot } from "../market/snapshot.js";
import {
  feedStaleSeconds,
  holidaysFor,
  saveLiveQuote,
  saveSnapshot,
  todayOpen,
  snapshotFromQuote,
} from "../market/store.js";
import {
  countDeliverable,
  enqueue,
  enqueueDigest,
  enqueueForCadence,
  type DeliveryGate,
} from "../queue/jobs.js";
import { all } from "../db.js";
import { formatDigestMessage, type DigestBar } from "../format/message.js";
import { newestSnapshotId } from "../market/store.js";
import { istDateOf, previousIstDate } from "../market/bars.js";
import { DIGEST_HOUR_IST } from "../config.js";
import { isPaused } from "../settings.js";
import { detectDeliveryGap } from "../monitor/gap.js";
import { disarmTargets, findTriggeredTargets, formatTargetReason } from "../market/targets.js";
import { istParts } from "../time.js";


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
}

export interface TickResult {
  status: "ok" | "feed_unavailable";
  captured_at?: string;
  snapshot_id?: number;
  market_status: MarketStatus;
  archived: boolean;
  slots: string[];
  queued: number;
  alerts: number;
  /** Digest jobs queued by the 09:00 IST run, 0 on any other tick. */
  digest?: number;
  /** A slot that was due but skipped because prices had not moved. */
  unchanged?: boolean;
  /** Deliveries were held by the operator; nothing was queued. */
  paused?: boolean;
  /** The delivery-gap monitor raised an alert on this tick. */
  gap?: boolean;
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
      num(env.FX_STALE_SECONDS, 300),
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

  // Chart history is written on its own cadence, but not on a minute that is
  // already writing a delivery snapshot.
  const periodicDue = minute % interval === 0;
  if (!periodicDue && minute % chartEvery === 0) {
    await saveSnapshot(env, snapshot, "chart_update");
    result.archived = true;
  }

  // An operator pause holds the queue but not the feed: the snapshot is still
  // stored so the dashboard stays current while no messages go out.
  const paused = await isPaused(env);
  if (paused) result.paused = true;

  // The 10-minute cadence is gated on a price change, applied per subscriber:
  // each chat's own threshold decides whether it is skipped, so one chat's
  // tolerance cannot suppress another chat's delivery.
  if (periodicDue && state.status === "OPEN" && !paused) {
    const gate: DeliveryGate = {
      gold: snapshot.metals.XAU?.inr_per_gram,
      silver: snapshot.metals.XAG?.inr_per_gram,
      globalThreshold: Number(env.MIN_PRICE_CHANGE_PERCENT ?? 0),
    };
    const deliverable = await countDeliverable(env, `${interval}m`, gate);
    const slotTime = new Date(Math.floor(now.getTime() / (interval * 60_000)) * interval * 60_000);
    if (deliverable > 0) {
      const slotKey = `periodic:${interval}m:${slotTime.toISOString()}`;
      const delivered = await deliver(env, snapshot, now, slotKey, `${interval}m`, "periodic", gate);
      if (delivered) {
        result.slots.push(slotKey);
        result.snapshot_id = delivered.snapshotId;
        result.queued += delivered.queued;
      }
    } else {
      result.unchanged = true;
      // Record that this interval was evaluated and deliberately sent nothing.
      // Without it a flat market is indistinguishable from a broken delivery
      // path, and the gap monitor below would cry wolf on every quiet day.
      await claimSlot(env, `unchanged:${interval}m:${slotTime.toISOString()}`, now);
    }

    // The hourly cadence is its own delivery and must not sit inside the
    // 10-minute change gate. When it did, an hourly subscriber received nothing
    // whenever the 10m gate saw a flat price. The key is hour-aligned, so the
    // slot still fires at most once per hour.
    if (ist.minute === 0) {
      const hourTime = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
      const hourlySlot = `periodic:hourly:${hourTime.toISOString()}`;
      const hourly = await deliver(env, snapshot, now, hourlySlot, "hourly", "periodic");
      if (hourly) {
        result.slots.push(hourlySlot);
        result.queued += hourly.queued;
      }
    }
  }

  // Alerts are event-driven. They are evaluated on every tick that has a fresh
  // snapshot, independent of periodic slots and of the change gate: a plain
  // z-score or price-target crossing must not wait for an unrelated slot.
  if (!paused) result.alerts = await fanOutAlerts(env, snapshot, now);

  // The digest is a fixed-time summary of a completed day, not of the current
  // tick, so it does not depend on the periodic slots either.
  if (!paused && ist.hour === DIGEST_HOUR_IST && ist.minute === 0) {
    result.digest = await fanOutDigest(env, now);
  }

  // Delivery-gap monitor. It can only report that the loop is running but the
  // delivery path is not, so it runs on an aligned interval — the same cadence
  // it judges — rather than on every tick. One alert per incident: the slot key
  // is the first missing interval, and a later tick in the same outage finds it
  // already claimed.
  if (periodicDue && state.status === "OPEN" && !paused) {
    try {
      const gap = await detectDeliveryGap(env, now, interval);
      if (gap.gap && (await claimSlot(env, `gap:${gap.missing[0]}`, now))) {
        result.gap = true;
        console.warn(
          "delivery_gap",
          JSON.stringify({ missing: gap.missing, interval, at: now.toISOString() }),
        );
      }
    } catch (error) {
      // A monitor must never be able to break delivery.
      console.warn("delivery_gap_check_failed", String(error));
    }
  }

  // Open and close notices are keyed by the calendar boundary, not by whether
  // the previous tick observed the transition. A skipped tick, a cold start or
  // a deploy mid-session therefore cannot suppress or repeat the notice, and
  // the slot key keeps it to one per boundary.
  if (state.status !== "OPEN" && state.closed_since) {
    const slotKey = `market_closed:${state.closed_since}`;
    const delivered = await deliver(env, snapshot, now, slotKey, "open_close", "market_closed");
    if (delivered) {
      result.slots.push(slotKey);
      result.queued += delivered.queued;
    }
  } else if (state.status === "OPEN") {
    const openStart = openSessionStart(now, holidays);
    if (openStart) {
      const slotKey = `market_open:${openStart}`;
      const delivered = await deliver(env, snapshot, now, slotKey, "open_close", "market_open");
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
  gate?: DeliveryGate,
): Promise<{ snapshotId: number; queued: number } | null> {
  if (!(await claimSlot(env, slotKey, now))) return null;
  const snapshotId = await saveSnapshot(env, snapshot, kind);
  const queued = await enqueueForCadence(env, cadence, snapshotId, kind, slotKey, now, gate);
  return { snapshotId, queued };
}

async function fanOutDigest(env: Env, now: Date): Promise<number> {
  const day = istDateOf(now);
  const yesterday = previousIstDate(day);
  const slotKey = `digest:${yesterday}`;
  if (!(await claimSlot(env, slotKey, now))) return 0;

  const rows = await all<DigestBar & { symbol: "XAU" | "XAG" }>(
    env.DB,
    `SELECT bar_date, symbol, open_inr_per_gram, high_inr_per_gram, low_inr_per_gram,
            close_inr_per_gram, samples
       FROM daily_bars
      WHERE bar_date = ?`,
    yesterday,
  );
  const gold = rows.find((row) => row.symbol === "XAU") ?? null;
  const silver = rows.find((row) => row.symbol === "XAG") ?? null;

  const snapshotId = await newestSnapshotId(env);
  if (!snapshotId) return 0;

  const text = formatDigestMessage({ gold, silver });
  return enqueueDigest(env, snapshotId, slotKey, { text }, now);
}

async function fanOutAlerts(env: Env, snapshot: Snapshot, now: Date): Promise<number> {
  const targets = await findAlertTargets(env, snapshot, now);
  const priceTargets = await findTriggeredTargets(env, snapshot);
  if (targets.length === 0 && priceTargets.length === 0) return 0;

  // Alerts need a snapshot id for the ledger. Store one only when something
  // has actually fired, so a quiet tick writes no extra row.
  const snapshotId = await saveSnapshot(env, snapshot, "alert");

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
      payload: {
        symbol: target.symbol,
        z_score: target.z_score,
        reason: target.reason,
        metals: target.metals,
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
      },
      now,
    });
    if (ok) created += 1;
  }
  await disarmTargets(env, priceTargets.map((target) => target.id), now);
  return created;
}
