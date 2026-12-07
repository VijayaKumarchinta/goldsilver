// The delivery queue. D1/SQLite only; no PostgreSQL.
//   1. UNIQUE (chat_id, kind, slot_key) makes enqueue idempotent (ON CONFLICT DO NOTHING);
//   2. claimJobs() claims jobs with a single UPDATE ... RETURNING plus a lease,
//      which prevents overlapping claims in a single statement.
// The `attempts` counter is incremented inside the claim, so it always reflects
// real delivery attempts instead of being written back unchanged.

import { all, first, run, batch } from "../db.js";
import type { Env } from "../env.js";
import { normalizeMetals } from "../metals.js";
import type { SendOutcome } from "../telegram/api.js";

export const MAX_ATTEMPTS = 3;
export const SEND_LEASE_SECONDS = 300;
const BACKOFF_SECONDS = [30, 120, 480];

export interface JobRow {
  id: number;
  chat_id: number;
  snapshot_id: number;
  kind: string;
  slot_key: string;
  payload: string;
  attempts: number;
}

export async function enqueue(
  env: Env,
  params: {
    chatId: number;
    snapshotId: number;
    kind: string;
    slotKey: string;
    payload?: Record<string, unknown>;
    now?: Date;
  },
): Promise<boolean> {
  const now = params.now ?? new Date();
  const result = await env.DB.prepare(
    `INSERT INTO jobs
       (chat_id, snapshot_id, kind, slot_key, payload, status, next_attempt_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)
     ON CONFLICT (chat_id, kind, slot_key) DO NOTHING`,
  )
    .bind(
      params.chatId,
      params.snapshotId,
      params.kind,
      params.slotKey,
      JSON.stringify(params.payload ?? {}),
      now.toISOString(),
      now.toISOString(),
      now.toISOString(),
    )
    .run();
  return (result.meta.changes ?? 0) > 0;
}

/** Enqueue for every active subscriber of a cadence. One batch, one query. */
function parseMetals(value: string): unknown {
  try {
    return normalizeMetals(JSON.parse(value));
  } catch {
    return normalizeMetals([]);
  }
}

/**
 * The change gate, applied per subscriber.
 *
 * `globalThreshold` comes from MIN_PRICE_CHANGE_PERCENT. A subscription with
 * its own `threshold_pct` overrides it, so one chat's tolerance no longer
 * decides whether another chat is skipped.
 */
export interface DeliveryGate {
  gold?: number;
  silver?: number;
  globalThreshold: number;
}

export interface CadenceSubscriber {
  chat_id: number;
  metals: string;
  threshold_pct: number | null;
}

function moved(current: number | undefined, previous: number | undefined, threshold: number): boolean {
  if (typeof current !== "number" || typeof previous !== "number" || previous <= 0) return true;
  if (current === previous) return false;
  if (!Number.isFinite(threshold) || threshold <= 0) return true;
  return (Math.abs(current - previous) / previous) * 100 >= threshold;
}

/** Whether this subscriber's own threshold is met by the current prices. */
function wantsDelivery(
  subscriber: CadenceSubscriber,
  gate: DeliveryGate,
  last: { gold: number; silver: number },
): boolean {
  const threshold = subscriber.threshold_pct ?? gate.globalThreshold;
  return (
    moved(gate.gold, last.gold, threshold) ||
    moved(gate.silver, last.silver, threshold)
  );
}

async function cadenceSubscribers(env: Env, cadence: string): Promise<CadenceSubscriber[]> {
  return all<CadenceSubscriber>(
    env.DB,
    `SELECT s.chat_id, s.metals, s.threshold_pct
       FROM subscriptions s
       JOIN chats c ON c.chat_id = s.chat_id
      WHERE s.enabled = 1 AND s.cadence = ? AND c.status = 'active'
      ORDER BY s.chat_id`,
    cadence,
  );
}

/**
 * How many subscribers of this cadence would actually receive a message now.
 * Used to skip claiming a slot when nobody is due, without making one chat's
 * threshold suppress another chat's delivery.
 */
export async function countDeliverable(
  env: Env,
  cadence: string,
  gate: DeliveryGate,
): Promise<number> {
  const subscribers = await cadenceSubscribers(env, cadence);
  if (subscribers.length === 0) return 0;
  const last = await lastDeliveredPrices(env);
  if (!last) return subscribers.length;
  return subscribers.filter((sub) => wantsDelivery(sub, gate, last)).length;
}

export async function enqueueForCadence(
  env: Env,
  cadence: string,
  snapshotId: number,
  kind: string,
  slotKey: string,
  now: Date = new Date(),
  gate?: DeliveryGate,
): Promise<number> {
  const allSubscribers = await cadenceSubscribers(env, cadence);
  let subscribers = allSubscribers;
  if (gate && allSubscribers.length > 0) {
    const last = await lastDeliveredPrices(env);
    subscribers = last ? allSubscribers.filter((sub) => wantsDelivery(sub, gate, last)) : allSubscribers;
  }
  if (subscribers.length === 0) return 0;

  const statements = subscribers.map((sub) => ({
    sql: `INSERT INTO jobs
           (chat_id, snapshot_id, kind, slot_key, payload, status, next_attempt_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)
         ON CONFLICT (chat_id, kind, slot_key) DO NOTHING`,
    params: [
      sub.chat_id,
      snapshotId,
      kind,
      slotKey,
      JSON.stringify({ metals: parseMetals(sub.metals) }),
      now.toISOString(),
      now.toISOString(),
      now.toISOString(),
    ],
  }));

  const { results } = await batch(env.DB, statements);
  return results.reduce((count: number, result: { meta: { changes?: number; }; }) => count + (result.meta.changes ?? 0), 0);
}

export async function reclaimStale(env: Env, now: Date = new Date()): Promise<void> {
  await env.DB.prepare(
    `UPDATE jobs
        SET status = 'pending', lease_until = NULL, updated_at = ?
      WHERE status = 'sending' AND lease_until IS NOT NULL AND lease_until < ?`,
  )
    .bind(now.toISOString(), now.toISOString())
    .run();
}

export async function claimJobs(env: Env, limit: number, now: Date = new Date()): Promise<JobRow[]> {
  const leaseUntil = new Date(now.getTime() + SEND_LEASE_SECONDS * 1000).toISOString();
  const result = await env.DB.prepare(
    `UPDATE jobs
        SET status = 'sending',
            attempts = attempts + 1,
            lease_until = ?,
            updated_at = ?
      WHERE id IN (
        SELECT id FROM jobs
         WHERE status IN ('pending', 'retry') AND next_attempt_at <= ?
         ORDER BY next_attempt_at
         LIMIT ?
      )
      RETURNING id, chat_id, snapshot_id, kind, slot_key, payload, attempts`,
  )
    .bind(leaseUntil, now.toISOString(), now.toISOString(), limit)
    .all<JobRow>();
  return result.results ?? [];
}

/** Build (do not run) the statement that records one delivery outcome. */
export function finishStatement(
  env: Env,
  job: JobRow,
  outcome: SendOutcome,
  now: Date = new Date(),
): { sql: string; params?: unknown[] } {
  const iso = now.toISOString();

  if (outcome.ok) {
    return {
      sql: `UPDATE jobs
          SET status = 'sent', last_error = NULL, lease_until = NULL,
              sent_at = ?, updated_at = ?
        WHERE id = ?`,
      params: [iso, iso, job.id],
    };
  }

  const detail = outcome.detail.slice(0, 240);

  if (outcome.terminal) {
    return {
      sql: `UPDATE jobs
          SET status = 'dead', last_error = ?, lease_until = NULL, updated_at = ?
        WHERE id = ?`,
      params: [detail, iso, job.id],
    };
  }

  if (job.attempts >= MAX_ATTEMPTS) {
    return {
      sql: `UPDATE jobs
          SET status = 'failed', last_error = ?, lease_until = NULL, updated_at = ?
        WHERE id = ?`,
      params: [detail, iso, job.id],
    };
  }

  const delay = retryDelay(job.attempts, outcome.retryAfter);
  return {
    sql: `UPDATE jobs
        SET status = 'retry', last_error = ?, lease_until = NULL,
            next_attempt_at = ?, updated_at = ?
      WHERE id = ?`,
    params: [detail, new Date(now.getTime() + delay * 1000).toISOString(), iso, job.id],
  };
}

export function retryDelay(attempts: number, retryAfter?: number): number {
  if (retryAfter !== undefined && Number.isFinite(retryAfter)) {
    return Math.max(5, Math.min(Math.round(retryAfter), 3600));
  }
  const index = Math.min(Math.max(attempts, 1), BACKOFF_SECONDS.length) - 1;
  return BACKOFF_SECONDS[index];
}

/**
 * Jobs that are waiting to be sent. This deliberately excludes jobs whose
 * next_attempt_at is in the future: they are still in the queue, but the
 * dashboard reports how much is actionable right now so "4 pending" does not
 * mean the system is stuck when the backlog is already retried on schedule.
 */
export async function pendingCount(env: Env, now: Date = new Date()): Promise<number> {
  const row = await first<{ count: number }>(
    env.DB,
    "SELECT COUNT(*) AS count FROM jobs WHERE status IN ('pending', 'retry') AND next_attempt_at <= ?",
    now.toISOString(),
  );
  return row?.count ?? 0;
}

/** Per-gram INR values from the newest delivered snapshot, or null. */
export async function lastDeliveredPrices(
  env: Env,
): Promise<{ gold: number; silver: number } | null> {
  const last = await first<{ snapshot_id: number }>(
    env.DB,
    `SELECT snapshot_id FROM jobs
      WHERE status = 'sent' AND kind IN ('periodic', 'alert')
      ORDER BY sent_at DESC LIMIT 1`,
  );
  if (!last) return null;
  const rows = await all<{ symbol: "XAU" | "XAG"; inr_per_gram: number }>(
    env.DB,
    "SELECT symbol, inr_per_gram FROM metal_prices WHERE snapshot_id = ?",
    last.snapshot_id,
  );
  const gold = rows.find((row) => row.symbol === "XAU")?.inr_per_gram;
  const silver = rows.find((row) => row.symbol === "XAG")?.inr_per_gram;
  if (typeof gold !== "number" || typeof silver !== "number") return null;
  return { gold, silver };
}

/**
 * Queue the same payload for every subscriber that wants scheduled messages.
 *
 * `alerts_only` subscribers are excluded: they chose not to receive a daily
 * summary. The slot key carries the IST date, so a second run of the same day
 * cannot send a second digest.
 */
export async function enqueueDigest(
  env: Env,
  snapshotId: number,
  slotKey: string,
  payload: Record<string, unknown>,
  now: Date = new Date(),
): Promise<number> {
  const subscribers = await all<{ chat_id: number }>(
    env.DB,
    `SELECT s.chat_id
       FROM subscriptions s
       JOIN chats c ON c.chat_id = s.chat_id
      WHERE s.enabled = 1 AND s.cadence <> 'alerts_only' AND c.status = 'active'
      ORDER BY s.chat_id`,
  );
  if (subscribers.length === 0) return 0;

  const iso = now.toISOString();
  const body = JSON.stringify(payload);
  const statements = subscribers.map((sub) => ({
    sql: `INSERT INTO jobs
           (chat_id, snapshot_id, kind, slot_key, payload, status, next_attempt_at, created_at, updated_at)
         VALUES (?, ?, 'digest', ?, ?, 'pending', ?, ?, ?)
         ON CONFLICT (chat_id, kind, slot_key) DO NOTHING`,
    params: [sub.chat_id, snapshotId, slotKey, body, iso, iso, iso],
  }));
  const { results } = await batch(env.DB, statements);
  return results.filter((row) => (row.meta?.changes ?? 0) > 0).length;
}

/** Status of the newest delivery job, so the dashboard can show a failure. */
export async function lastJobSummary(env: Env) {
  return first<{
    status: string;
    attempts: number;
    last_error: string | null;
    updated_at: string;
  }>(
    env.DB,
    `SELECT status, attempts, last_error, updated_at
       FROM jobs
      WHERE kind IN ('periodic', 'alert')
      ORDER BY id DESC
      LIMIT 1`,
  );
}

export async function lastSentAt(env: Env): Promise<string | null> {
  const row = await first<{ at: string | null }>(
    env.DB,
    "SELECT MAX(updated_at) AS at FROM jobs WHERE status = 'sent' AND kind IN ('periodic', 'alert')",
  );
  return row?.at ?? null;
}

export async function recentJobs(env: Env, limit = 50) {
  return all<{
    id: number;
    kind: string;
    status: string;
    attempts: number;
    last_error: string | null;
    created_at: string;
    updated_at: string;
    sent_at: string | null;
    payload: string;
    username: string | null;
    chat_type: string;
    chat_id: number;
    metals: string | null;
    cadence: string | null;
    enabled: number | null;
  }>(
    env.DB,
    `SELECT j.id, j.kind, j.status, j.attempts, j.last_error,
            j.created_at, j.updated_at, j.sent_at, j.payload,
            c.username, c.chat_type, c.chat_id,
            s.metals, s.cadence, s.enabled
       FROM jobs j
       JOIN chats c ON c.chat_id = j.chat_id
       LEFT JOIN subscriptions s ON s.chat_id = j.chat_id
      ORDER BY j.id DESC
      LIMIT ?`,
    limit,
  );
}
