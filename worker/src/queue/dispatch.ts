// One delivery sweep. Jobs are claimed atomically, messages are built from the
// stored snapshot, and every outcome is written in a single batch so a sweep
// costs a bounded number of queries.

import { num } from "../env.js";
import type { Env } from "../env.js";
import { nextSendLabel } from "../config.js";
import { normalizeMetals, type MetalName } from "../metals.js";
import { parseHolidays } from "../market/calendar.js";
import { latestBar, todayStats, type TodayStats } from "../market/bars.js";
import { loadSnapshot, refreshSnapshot, type Snapshot } from "../market/store.js";
import { isPaused } from "../settings.js";
import { taxRates } from "../market/tax.js";
import { sendMessage, type SendOutcome } from "../telegram/api.js";
import {
  formatAlertMessage,
  formatEveningMessage,
  formatMorningMessage,
  formatPriceMessage,
  formatTargetMessage,
} from "../format/message.js";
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

  await reclaimStale(env, now);
  const jobs = await claimJobs(env, num(env.SWEEP_LIMIT, 12), now);
  result.claimed = jobs.length;
  if (jobs.length === 0) return result;

  // One label per cadence, not one per job: every subscriber of a cadence sees
  // the same next-send time, and the sweep may hold many of them.
  const paused = await isPaused(env);
  const holidays = parseHolidays(env.MARKET_HOLIDAYS);
  const labels = new Map<string, string>();

  // Daily summaries need one stored read each, not one per subscriber.
  const needsMorning = jobs.some((job) => job.kind === "daily_morning");
  const needsEvening = jobs.some((job) => job.kind === "daily_evening");
  const previousClose: Partial<Record<MetalName, number | null>> = {};
  if (needsMorning) {
    const [gold, silver] = await Promise.all([latestBar(env, "XAU"), latestBar(env, "XAG")]);
    previousClose.gold = gold ? gold.close_inr_per_gram * 10 : null;
    previousClose.silver = silver ? silver.close_inr_per_gram * 10 : null;
  }
  const eveningStats: TodayStats | null = needsEvening ? await todayStats(env, now) : null;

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

    const cadence = typeof payload.cadence === "string" ? payload.cadence : "";
    let label = labels.get(cadence);
    if (label === undefined) {
      label = nextSendLabel(cadence, now, { paused, holidays });
      labels.set(cadence, label);
    }

    const metals = normalizeMetals(payload.metals);
    const next_update = label || undefined;
    const reason =
      typeof payload.reason === "string" && payload.reason.trim()
        ? payload.reason
        : "Price move detected";
    const symbol = typeof payload.symbol === "string" ? payload.symbol : undefined;
    const marketStatus = snapshot.market.status as "OPEN" | "CLOSED" | "BREAK" | undefined;
    const rates = taxRates(env);

    let text: string;
    switch (job.kind) {
      case "alert":
        text = formatAlertMessage(reason, snapshot, { symbol, next_update, marketStatus, nextOpenAt: snapshot.market.next_open_at, closedReason: snapshot.market.closed_reason });
        break;
      case "price_target":
        text = formatTargetMessage(reason, { next_update, marketStatus, nextOpenAt: snapshot.market.next_open_at, closedReason: snapshot.market.closed_reason });
        break;
      case "daily_morning":
        text = formatMorningMessage(snapshot, { metals, next_update, previous_close: previousClose, marketStatus, nextOpenAt: snapshot.market.next_open_at, closedReason: snapshot.market.closed_reason,           tax: { duty: { gold: rates.gold_duty_percent, silver: rates.silver_duty_percent }, gst: rates.gst_percent }, sendHourIst: 9 });
        break;
      case "daily_evening":
        text = formatEveningMessage(snapshot, eveningStats ?? { bar_date: "", complete: false, gold: null, silver: null }, {
          metals,
          next_update,
          marketStatus,
          nextOpenAt: snapshot.market.next_open_at,
          closedReason: snapshot.market.closed_reason,
          tax: { duty: { gold: rates.gold_duty_percent, silver: rates.silver_duty_percent }, gst: rates.gst_percent },
          sendHourIst: 23,
        });
        break;
      default:
        text = formatPriceMessage(snapshot, job.kind, { metals, next_update, marketStatus, nextOpenAt: snapshot.market.next_open_at, closedReason: snapshot.market.closed_reason, tax: { duty: { gold: rates.gold_duty_percent, silver: rates.silver_duty_percent }, gst: rates.gst_percent }, sendHourIst: now.getHours() });
    }

    // Plain text only: no parse_mode, so Telegram cannot reject the body for
    // an unescaped character. The formatter adds no markup at all.
    const outcome: SendOutcome = await sendMessage(env, job.chat_id, text, { markdown: false });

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
  if (stmt.sql) return [stmt];
  return [];
}
