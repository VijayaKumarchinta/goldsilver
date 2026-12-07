// Chat and subscription storage for the bot. These are the only places that
// read or write the bot's own tables, which keeps command handlers readable.

import { all, first, run } from "../db.js";
import type { Env } from "../env.js";
import { normalizeMetals, type MetalName } from "../metals.js";

export type { MetalName } from "../metals.js";

export interface Subscription {
  chat_id: number;
  metals: MetalName[];
  cadence: string;
  alert_z: number | null;
  /** Per-chat change threshold in percent; NULL inherits the global gate. */
  threshold_pct: number | null;
  enabled: number;
}

export async function upsertChat(
  env: Env,
  chatId: number,
  chatType: string,
  username: string | null,
  language = "en",
): Promise<void> {
  const now = new Date().toISOString();
  await run(
    env.DB,
    `INSERT INTO chats (chat_id, chat_type, username, language, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (chat_id) DO UPDATE SET
       chat_type = excluded.chat_type,
       username = excluded.username,
       language = excluded.language,
       last_seen_at = excluded.last_seen_at`,
    chatId,
    chatType,
    username,
    language,
    now,
    now,
  );
}

/** Current chat status, so /start can explain an automatic block. */
export async function getChatStatus(env: Env, chatId: number): Promise<string | null> {
  const row = await first<{ status: string | null }>(
    env.DB,
    "SELECT status FROM chats WHERE chat_id = ?",
    chatId,
  );
  return row?.status ?? null;
}

export async function setChatStatus(env: Env, chatId: number, status: string): Promise<void> {
  await run(
    env.DB,
    "UPDATE chats SET status = ?, last_seen_at = ? WHERE chat_id = ?",
    status,
    new Date().toISOString(),
    chatId,
  );
}

export async function getSubscription(env: Env, chatId: number): Promise<Subscription | null> {
  const row = await first<{
    chat_id: number;
    metals: string;
    cadence: string;
    alert_z: number | null;
    threshold_pct: number | null;
    enabled: number;
  }>(env.DB, "SELECT chat_id, metals, cadence, alert_z, threshold_pct, enabled FROM subscriptions WHERE chat_id = ?", chatId);
  if (!row) return null;
  return { ...row, metals: parseMetals(row.metals) };
}

function parseMetals(value: string): MetalName[] {
  try {
    return normalizeMetals(JSON.parse(value));
  } catch {
    return normalizeMetals([]);
  }
}

export async function setThreshold(
  env: Env,
  chatId: number,
  thresholdPct: number | null,
): Promise<void> {
  await run(
    env.DB,
    "UPDATE subscriptions SET threshold_pct = ?, updated_at = ? WHERE chat_id = ?",
    thresholdPct,
    new Date().toISOString(),
    chatId,
  );
}

export async function upsertSubscription(
  env: Env,
  chatId: number,
  metals: string[],
  cadence: string,
  alertZ: number | null = null,
  enabled = 1,
): Promise<void> {
  await run(
    env.DB,
    `INSERT INTO subscriptions (chat_id, metals, cadence, alert_z, enabled, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (chat_id) DO UPDATE SET
       metals = excluded.metals,
       cadence = excluded.cadence,
       alert_z = excluded.alert_z,
       enabled = excluded.enabled,
       updated_at = excluded.updated_at`,
    chatId,
    JSON.stringify(normalizeMetals(metals)),
    cadence,
    alertZ,
    enabled,
    new Date().toISOString(),
  );
}

/** Reset a chat to active so /start after /stop really resubscribes. */
export async function reactivate(env: Env, chatId: number): Promise<void> {
  await run(env.DB, "UPDATE chats SET status = 'active' WHERE chat_id = ?", chatId);
}

export async function countByCadence(env: Env): Promise<Record<string, number>> {
  const rows = await all<{ cadence: string; count: number }>(
    env.DB,
    "SELECT cadence, COUNT(*) AS count FROM subscriptions WHERE enabled = 1 GROUP BY cadence",
  );
  return Object.fromEntries(rows.map((row) => [row.cadence, row.count]));
}

export async function activeChatCount(env: Env): Promise<number> {
  const row = await first<{ count: number }>(
    env.DB,
    "SELECT COUNT(*) AS count FROM chats WHERE status = 'active'",
  );
  return row?.count ?? 0;
}
