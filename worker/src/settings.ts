// Runtime switches an operator can change without a redeploy.

import { first, run } from "./db.js";
import type { Env } from "./env.js";

export const PAUSE_KEY = "paused";

/**
 * True when an operator has paused deliveries.
 *
 * Pausing stops new messages from being queued; it does not stop the feed, so
 * the dashboard keeps showing current prices while the queue is held.
 */
export async function isPaused(env: Env): Promise<boolean> {
  const row = await first<{ value: string }>(
    env.DB,
    "SELECT value FROM app_settings WHERE key = ?",
    PAUSE_KEY,
  );
  return row?.value === "1";
}

export async function setPaused(env: Env, paused: boolean, now: Date = new Date()): Promise<void> {
  await run(
    env.DB,
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    PAUSE_KEY,
    paused ? "1" : "0",
    now.toISOString(),
  );
}
