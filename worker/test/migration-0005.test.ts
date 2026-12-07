import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

beforeEach(async () => {
  for (const table of ["price_alerts", "subscriptions", "chats"]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
});

async function addChat(chatId: number): Promise<void> {
  await db
    .prepare("INSERT INTO chats (chat_id, chat_type, status, created_at) VALUES (?, 'private', 'active', ?)")
    .bind(chatId, new Date().toISOString())
    .run();
}

describe("migration 0005", () => {
  it("defaults a new subscription threshold to NULL, inheriting the global gate", async () => {
    await addChat(1);
    await db
      .prepare(
        "INSERT INTO subscriptions (chat_id, metals, cadence, enabled, updated_at) VALUES (1, '[\"gold\"]', 'hourly', 1, ?)",
      )
      .bind(new Date().toISOString())
      .run();

    const row = await db
      .prepare("SELECT threshold_pct FROM subscriptions WHERE chat_id = 1")
      .first<{ threshold_pct: number | null }>();
    expect(row?.threshold_pct).toBeNull();
  });

  it("stores a target with its unit and direction", async () => {
    await addChat(2);
    await db
      .prepare(
        "INSERT INTO price_alerts (chat_id, symbol, direction, level_inr_per_gram, created_at) VALUES (2, 'XAU', 'above', 155000, ?)",
      )
      .bind(new Date().toISOString())
      .run();

    const row = await db
      .prepare("SELECT symbol, direction, level_inr_per_gram, armed FROM price_alerts WHERE chat_id = 2")
      .first<{ symbol: string; direction: string; level_inr_per_gram: number; armed: number }>();
    expect(row).toEqual({ symbol: "XAU", direction: "above", level_inr_per_gram: 155000, armed: 1 });
  });

  it("rejects a duplicate target for the same chat, symbol, direction and level", async () => {
    await addChat(3);
    const insert = () =>
      db
        .prepare(
          "INSERT INTO price_alerts (chat_id, symbol, direction, level_inr_per_gram, created_at) VALUES (3, 'XAG', 'below', 100, ?)",
        )
        .bind(new Date().toISOString())
        .run();

    await insert();
    await expect(insert()).rejects.toThrow();
  });

  it("rejects an invalid direction and a non-positive level", async () => {
    await addChat(4);
    await expect(
      db
        .prepare(
          "INSERT INTO price_alerts (chat_id, symbol, direction, level_inr_per_gram, created_at) VALUES (4, 'XAU', 'sideways', 10, ?)",
        )
        .bind(new Date().toISOString())
        .run(),
    ).rejects.toThrow();

    await expect(
      db
        .prepare(
          "INSERT INTO price_alerts (chat_id, symbol, direction, level_inr_per_gram, created_at) VALUES (4, 'XAU', 'above', 0, ?)",
        )
        .bind(new Date().toISOString())
        .run(),
    ).rejects.toThrow();
  });
});
