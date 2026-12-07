// One delivery sweep. Jobs are claimed atomically, messages are generated from
// the stored snapshot, and every outcome is written in a single batch so a
// sweep costs a bounded number of queries.

import { num } from "../env.js";
import type { Env } from "../env.js";
import { generateText } from "../ai/generator.js";
import { loadSnapshot, refreshSnapshot, type Snapshot } from "../market/store.js";
import { sendMessage, type SendOutcome } from "../telegram/api.js";
import { createRateLimiter } from "./rate_limiter.js";
import { batch } from "../db.js";
import { MAX_ATTEMPTS, claimJobs, finishStatement, reclaimStale, type JobRow } from "./jobs.js";

export interface SweepResult {
  claimed: number;
  sent: number;
  retry: number;
  failed: number;
  dead: number;
}

function terminalStatement(env: Env, chatId: number): Array<{ sql: string; params?: unknown[] }> {
  // A 403 or "chat not found" means this chat will never accept another
  // message. Retrying wastes the budget and keeps the queue busy, so the
  // subscription is switched off here instead of on the next slot.
  const now = new Date().toISOString();
  return [
    { sql: "UPDATE subscriptions SET enabled = 0, updated_at = ? WHERE chat_id = ?", params: [now, chatId] },
    { sql: "UPDATE chats SET status = 'blocked' WHERE chat_id = ? AND status = 'active'", params: [chatId] },
  ];
}

/**
 * Tell a chat that delivery is failing, at most once per hour.
 *
 * The hourly bucket in the slot key gives the rate limit through the queue's
 * own unique constraint, so a long outage produces one notice an hour instead
 * of one per failed send. The notice is never generated for a notice, so an
 * outage cannot produce notices about notices.
 */
function failureNoticeStatement(
  job: JobRow,
  now: Date,
): { sql: string; params?: unknown[] } | null {
  if (job.kind === "failure_notice") return null;
  const bucket = now.toISOString().slice(0, 13);
  const iso = now.toISOString();
  return {
    sql: `INSERT INTO jobs
            (chat_id, snapshot_id, kind, slot_key, payload, status, next_attempt_at, created_at, updated_at)
          VALUES (?, ?, 'failure_notice', ?, '{}', 'pending', ?, ?, ?)
          ON CONFLICT (chat_id, kind, slot_key) DO NOTHING`,
    params: [job.chat_id, job.snapshot_id, `failure_notice:${job.chat_id}:${bucket}`, iso, iso, iso],
  };
}

export async function dispatchPending(env: Env, now: Date = new Date()): Promise<SweepResult> {
  const result: SweepResult = { claimed: 0, sent: 0, retry: 0, failed: 0, dead: 0 };
  if (!env.TELEGRAM_BOT_TOKEN) return result;

  // Create the rate limiter once per sweep (it is stateless beyond its bucket).
  const rateLimiter = createRateLimiter(env);

  await reclaimStale(env, now);
  const jobs = await claimJobs(env, num(env.SWEEP_LIMIT, 12), now);
  result.claimed = jobs.length;
  if (jobs.length === 0) return result;

  // Every job in one slot shares a snapshot, so it is loaded once per sweep.
  const snapshots = new Map<number, Snapshot | null>();
  const statements: Array<{ sql: string; params?: unknown[] }> = [];

  for (const job of jobs) {
    if (!snapshots.has(job.snapshot_id)) {
      snapshots.set(job.snapshot_id, await loadSnapshot(env, job.snapshot_id));
    }
    const stored = snapshots.get(job.snapshot_id) ?? null;
    // A job can be delivered minutes after it was queued; describe the market
    // as it is now, not as it was when the snapshot was captured.
    const snapshot = stored ? refreshSnapshot(env, stored, now) : null;
    if (!snapshot) {
      statements.push(...finishStatementAsStatements(env, job, { ok: false, detail: "snapshot_missing", terminal: true }, now));
      result.dead += 1;
      continue;
    }

    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(job.payload || "{}") as Record<string, unknown>;
    } catch {
      payload = {};
    }

    const generated = await generateText(env, snapshot, job.kind, job.slot_key, payload);
    // Plain text only: no parse_mode, so Telegram cannot reject the body for
    // an unescaped character. The formatter adds no markup at all.
    const outcome: SendOutcome = await sendMessage(
      env,
      job.chat_id,
      generated.text,
      { markdown: false },
      rateLimiter,
    );

    statements.push(...finishStatementAsStatements(env, job, outcome, now));
    if (outcome.ok) {
      result.sent += 1;
      continue;
    }
    if (outcome.terminal) {
      // The chat cannot receive anything, so it cannot be told either. /start
      // explains the block when the user comes back.
      statements.push(...terminalStatement(env, job.chat_id));
      result.dead += 1;
    } else {
      if (job.attempts >= MAX_ATTEMPTS) result.failed += 1;
      else result.retry += 1;
      const notice = failureNoticeStatement(job, now);
      if (notice) statements.push(notice);
    }
  }

  // Execute all the outcome statements in one batch.
  await batch(env.DB, statements);
  return result;
}

// Flatten finishStatement into an array of { sql, params } for batch().
function finishStatementAsStatements(
  env: Env,
  job: JobRow,
  outcome: SendOutcome,
  now: Date,
): Array<{ sql: string; params?: unknown[] }> {
  const stmt = finishStatement(env, job, outcome, now);
  if (stmt.sql) return [stmt];
  return [];
}

function retryDelay(attempts: number, retryAfter?: number): number {
  if (retryAfter !== undefined && Number.isFinite(retryAfter)) {
    return Math.max(5, Math.min(Math.round(retryAfter), 3600));
  }
  const BACKOFF_SECONDS = [30, 120, 480];
  const index = Math.min(Math.max(attempts, 1), BACKOFF_SECONDS.length) - 1;
  return BACKOFF_SECONDS[index];
}
