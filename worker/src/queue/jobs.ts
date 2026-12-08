// The delivery queue. D1/SQLite only; no PostgreSQL.
//   1. UNIQUE (chat_id, kind, slot_key) makes enqueue idempotent (ON CONFLICT DO NOTHING);
//   2. claimJobs() claims jobs with a single UPDATE ... RETURNING plus a lease,
//      which prevents overlapping claims in a single statement.
// The `attempts` counter is incremented inside the claim, so it always reflects
// real delivery attempts instead of being written back unchanged.

import { all, first, batch } from "../db.js";
import type { Env } from "../env.js";
import { num } from "../env.js";
import { normalizeMetals } from "../metals.js";
import type { SendOutcome } from "../telegram/api.js";
import { istDayStartIso } from "../time.js";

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

function parseMetals(value: string): unknown {
  try {
    return normalizeMetals(JSON.parse(value));
  } catch {
    return normalizeMetals([]);
  }
}

export interface CadenceSubscriber {
  chat_id: number;
  metals: string;
}

async function cadenceSubscribers(env: Env, cadence: string): Promise<CadenceSubscriber[]> {
  return all<CadenceSubscriber>(
    env.DB,
    `SELECT s.chat_id, s.metals
       FROM subscriptions s
       JOIN chats c ON c.chat_id = s.chat_id
      WHERE s.enabled = 1 AND s.cadence = ? AND c.status = 'active'
      ORDER BY s.chat_id`,
    cadence,
  );
}

/**
 * Enqueue a scheduled price message for every active subscriber of a cadence.
 * One batch, one query. The daily cap keeps a chat to a predictable number of
 * price messages per IST day; price targets and alerts use enqueue() directly
 * and are not capped.
 */
export async function enqueueForCadence(
  env: Env,
  cadence: string,
  snapshotId: number,
  kind: string,
  slotKey: string,
  now: Date = new Date(),
): Promise<number> {
  const subscribers = await cadenceSubscribers(env, cadence);
  if (subscribers.length === 0) return 0;

  const cap = num(env.DAILY_MESSAGE_CAP, 15);
  const counts = await all<{ chat_id: number; count: number }>(
    env.DB,
    `SELECT chat_id, COUNT(*) AS count
       FROM jobs
      WHERE created_at >= ?
      GROUP BY chat_id`,
    istDayStartIso(now),
  );
  const sentToday = new Map(counts.map((row) => [row.chat_id, row.count]));
  const due = subscribers.filter((sub) => (sentToday.get(sub.chat_id) ?? 0) < cap);
  if (due.length === 0) return 0;

  const statements = due.map((sub) => ({
    sql: `INSERT INTO jobs
           (chat_id, snapshot_id, kind, slot_key, payload, status, next_attempt_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)
         ON CONFLICT (chat_id, kind, slot_key) DO NOTHING`,
    params: [
      sub.chat_id,
      snapshotId,
      kind,
      slotKey,
      // The cadence lets dispatch state the next send for this chat.
      JSON.stringify({ metals: parseMetals(sub.metals), cadence }),
      now.toISOString(),
      now.toISOString(),
      now.toISOString(),
    ],
  }));

  const { results } = await batch(env.DB, statements);
  return results.reduce((count: number, result: { meta: { changes?: number } }) => count + (result.meta.changes ?? 0), 0);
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

/** Jobs waiting to be sent; excludes retries scheduled for the future. */
export async function pendingCount(env: Env, now: Date = new Date()): Promise<number> {
  const row = await first<{ count: number }>(
    env.DB,
    "SELECT COUNT(*) AS count FROM jobs WHERE status IN ('pending', 'retry') AND next_attempt_at <= ?",
    now.toISOString(),
  );
  return row?.count ?? 0;
}

/** Status of the newest scheduled delivery job, so the dashboard can show it. */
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
      WHERE kind IN ('periodic', 'daily_morning', 'daily_evening')
      ORDER BY id DESC
      LIMIT 1`,
  );
}

export async function lastSentAt(env: Env): Promise<string | null> {
  const row = await first<{ at: string | null }>(
    env.DB,
    `SELECT MAX(updated_at) AS at
       FROM jobs
      WHERE status = 'sent' AND kind IN ('periodic', 'daily_morning', 'daily_evening')`,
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
