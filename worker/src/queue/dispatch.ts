// One delivery sweep. Jobs are claimed atomically, messages are generated from
// the stored snapshot, and every outcome is written in a single batch so a
// sweep costs a bounded number of queries.

import { num } from "../env.js";
import type { Env } from "../env.js";
import { generateText } from "../ai/generator.js";
import { loadSnapshot, type Snapshot } from "../market/store.js";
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
    const snapshot = snapshots.get(job.snapshot_id) ?? null;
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
    const outcome: SendOutcome = await sendMessage(env, job.chat_id, generated.text, {}, rateLimiter);

    statements.push(...finishStatementAsStatements(env, job, outcome, now));
    if (outcome.ok) {
      result.sent += 1;
      continue;
    }
    if (outcome.terminal) {
      statements.push(...terminalStatement(env, job.chat_id));
      result.dead += 1;
    } else if (job.attempts >= MAX_ATTEMPTS) {
      result.failed += 1;
    } else {
      result.retry += 1;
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
  // finishStatement returns a D1PreparedStatement; for batch() we need the
  // raw SQL and params. Reconstruct them here.
  const iso = now.toISOString();

  if (outcome.ok) {
    return [{ sql: `UPDATE jobs SET status = 'sent', last_error = NULL, lease_until = NULL, sent_at = ?, updated_at = ? WHERE id = ?`, params: [iso, iso, job.id] }];
  }

  const detail = outcome.detail.slice(0, 240);

  if (outcome.terminal) {
    return [{ sql: `UPDATE jobs SET status = 'dead', last_error = ?, lease_until = NULL, updated_at = ? WHERE id = ?`, params: [detail, iso, job.id] }];
  }

  if (job.attempts >= MAX_ATTEMPTS) {
    return [{ sql: `UPDATE jobs SET status = 'failed', last_error = ?, lease_until = NULL, updated_at = ? WHERE id = ?`, params: [detail, iso, job.id] }];
  }

  const delay = retryDelay(job.attempts, outcome.retryAfter);
  return [{ sql: `UPDATE jobs SET status = 'retry', last_error = ?, lease_until = NULL, next_attempt_at = ?, updated_at = ? WHERE id = ?`, params: [detail, new Date(now.getTime() + delay * 1000).toISOString(), iso, job.id] }];
}

function retryDelay(attempts: number, retryAfter?: number): number {
  if (retryAfter !== undefined && Number.isFinite(retryAfter)) {
    return Math.max(5, Math.min(Math.round(retryAfter), 3600));
  }
  const BACKOFF_SECONDS = [30, 120, 480];
  const index = Math.min(Math.max(attempts, 1), BACKOFF_SECONDS.length) - 1;
  return BACKOFF_SECONDS[index];
}
