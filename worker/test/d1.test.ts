import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { claimSlot } from "../src/automation/tick.js";
import { handleUpdate } from "../src/bot/router.js";
import { loadSnapshot, saveSnapshot } from "../src/market/store.js";
import { claimJobs, enqueue, enqueueForCadence, lastJobSummary, pendingCount, reclaimStale } from "../src/queue/jobs.js";
import type { Env } from "../src/env.js";
import { snapshot } from "./fixtures.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

async function reset(): Promise<void> {
  for (const table of ["jobs", "slots", "subscriptions", "chats", "snapshots", "telegram_updates", "live_quote"]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
}

async function addChat(
  chatId: number,
  cadence = "daily",
  enabled = 1,
  metals = '["gold","silver"]',
): Promise<void> {
  const now = new Date().toISOString();
  await db.prepare(
    `INSERT INTO chats (chat_id, chat_type, status, created_at) VALUES (?, 'private', 'active', ?)`,
  ).bind(chatId, now).run();
  await db.prepare(
    `INSERT INTO subscriptions (chat_id, metals, cadence, enabled, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(chatId, metals, cadence, enabled, now).run();
}

beforeEach(reset);

describe("slot idempotency", () => {
  it("lets exactly one invocation own a slot key", async () => {
    const now = new Date("2026-12-02T05:10:00.000Z");
    expect(await claimSlot(workerEnv, "periodic:10m:2026-12-02T05:10:00.000Z", now)).toBe(true);
    // Every later tick inside the same slot must lose.
    expect(await claimSlot(workerEnv, "periodic:10m:2026-12-02T05:10:00.000Z", now)).toBe(false);
    // A different slot is independent.
    expect(await claimSlot(workerEnv, "periodic:10m:2026-12-02T05:20:00.000Z", now)).toBe(true);
  });
});

describe("snapshot persistence", () => {
  it("keeps the market state recorded at the boundary", async () => {
    const id = await saveSnapshot(workerEnv, { ...snapshot, market_open: false }, "market_close");
    const loaded = await loadSnapshot(workerEnv, id);
    // A close notice must not be rebuilt as "market open".
    expect(loaded?.market_open).toBe(false);
  });
});

describe("enqueue", () => {
  it("cannot queue the same slot twice for one chat", async () => {
    await addChat(1);
    const id = await saveSnapshot(workerEnv, snapshot, "periodic_update");
    const params = { chatId: 1, snapshotId: id, kind: "periodic", slotKey: "periodic:10m:x" };

    expect(await enqueue(workerEnv, params)).toBe(true);
    expect(await enqueue(workerEnv, params)).toBe(false);

    const count = await db.prepare("SELECT COUNT(*) AS n FROM jobs").first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it("fans out to active subscribers of the cadence only", async () => {
    await addChat(1, "daily");
    await addChat(2, "hourly");
    await addChat(3, "daily", 0);
    const id = await saveSnapshot(workerEnv, snapshot, "periodic_update");

    expect(await enqueueForCadence(workerEnv, "daily", id, "periodic", "periodic:daily:y")).toBe(1);
  });

  it("puts each subscriber's metal choice in the job payload", async () => {
    await addChat(1, "daily", 1, '["gold"]');
    await addChat(2, "daily", 1, "[]");
    const id = await saveSnapshot(workerEnv, snapshot, "periodic_update");

    await enqueueForCadence(workerEnv, "daily", id, "periodic", "periodic:daily:z");
    const rows = await db.prepare(
      "SELECT chat_id, payload FROM jobs ORDER BY chat_id",
    ).all<{ chat_id: number; payload: string }>();

    expect(JSON.parse(rows.results[0].payload)).toMatchObject({ metals: ["gold"], cadence: "daily" });
    // A corrupt or empty selection must fall back to both, never send nothing.
    expect(JSON.parse(rows.results[1].payload).metals).toEqual(["gold", "silver"]);
  });
});

describe("claim", () => {
  it("increments attempts and takes each job once", async () => {
    await addChat(1);
    const id = await saveSnapshot(workerEnv, snapshot, "periodic_update");
    await enqueue(workerEnv, { chatId: 1, snapshotId: id, kind: "periodic", slotKey: "s1" });

    const first = await claimJobs(workerEnv, 10);
    expect(first).toHaveLength(1);
    expect(first[0].attempts).toBe(1);

    // A second sweep inside the lease sees nothing: the job is 'sending'.
    expect(await claimJobs(workerEnv, 10)).toHaveLength(0);
  });

  it("reclaims a job whose lease expired", async () => {
    await addChat(1);
    const id = await saveSnapshot(workerEnv, snapshot, "periodic_update");
    await enqueue(workerEnv, { chatId: 1, snapshotId: id, kind: "periodic", slotKey: "s1" });
    await claimJobs(workerEnv, 10);

    // While the lease is live the sweep must not take the job away from the
    // sender that owns it, even though it is no longer pending.
    const later = new Date(Date.now() + 10 * 60 * 1000);
    expect(await claimJobs(workerEnv, 10, later)).toHaveLength(0);

    // Releasing the expired lease is a separate, explicit step.
    await reclaimStale(workerEnv, later);
    const reclaimed = await claimJobs(workerEnv, 10, later);
    expect(reclaimed).toHaveLength(1);
    expect(reclaimed[0].attempts).toBe(2);
  });
});

describe("pending count", () => {
  it("counts jobs that are due now", async () => {
    await addChat(1);
    const id = await saveSnapshot(workerEnv, snapshot, "periodic_update");
    await enqueue(workerEnv, { chatId: 1, snapshotId: id, kind: "periodic", slotKey: "s1" });

    const now = new Date();
    expect(await pendingCount(workerEnv, now)).toBe(1);

    // A job claimed into 'sending' is no longer pending.
    await claimJobs(workerEnv, 10, now);
    expect(await pendingCount(workerEnv, now)).toBe(0);
  });

  it("does not count a backlog whose next attempt is still in the future", async () => {
    await addChat(1);
    const id = await saveSnapshot(workerEnv, snapshot, "periodic_update");
    await enqueue(workerEnv, { chatId: 1, snapshotId: id, kind: "periodic", slotKey: "s1" });

    // A failed send was rescheduled 5 minutes out, so the dashboard should not
    // call the queue stuck just because a job is still in flight to be retried.
    const now = new Date();
    await db
      .prepare("UPDATE jobs SET status = 'retry', next_attempt_at = ? WHERE id = (SELECT MAX(id) FROM jobs)")
      .bind(new Date(now.getTime() + 5 * 60_000).toISOString())
      .run();

    expect(await pendingCount(workerEnv, now)).toBe(0);
    // Once the retry is due it counts again.
    expect(await pendingCount(workerEnv, new Date(now.getTime() + 6 * 60_000))).toBe(1);
  });
});

describe("last job summary", () => {
  it("reports the newest job so the dashboard can show a failure", async () => {
    expect(await lastJobSummary(workerEnv)).toBeNull();

    await addChat(1);
    const id = await saveSnapshot(workerEnv, snapshot, "periodic_update");
    await enqueue(workerEnv, { chatId: 1, snapshotId: id, kind: "periodic", slotKey: "s1" });
    const [job] = await claimJobs(workerEnv, 10);
    await db
      .prepare("UPDATE jobs SET status = 'failed', attempts = 3, last_error = ? WHERE id = ?")
      .bind("telegram_http_400: Bad Request", job.id)
      .run();

    const summary = await lastJobSummary(workerEnv);
    expect(summary?.status).toBe("failed");
    expect(summary?.attempts).toBe(3);
    expect(summary?.last_error).toContain("telegram_http_400");
  });
});

describe("webhook", () => {
  function message(updateId: number, text: string) {
    return {
      update_id: updateId,
      message: {
        chat: { id: 555, type: "private" },
        from: { username: "tester", language_code: "en" },
        text,
      },
    };
  }

  it("ignores a redelivered update id", async () => {
    await handleUpdate(workerEnv, message(1, "/start"));
    await handleUpdate(workerEnv, message(2, "/stop"));

    let row = await db.prepare("SELECT enabled FROM subscriptions WHERE chat_id = 555").first<{ enabled: number }>();
    expect(row?.enabled).toBe(0);

    // Same id, different text: Telegram retrying must not be processed again.
    await handleUpdate(workerEnv, message(2, "/start"));
    row = await db.prepare("SELECT enabled FROM subscriptions WHERE chat_id = 555").first<{ enabled: number }>();
    expect(row?.enabled).toBe(0);
  });

  it("re-enables a stopped subscription on /start", async () => {
    await handleUpdate(workerEnv, message(10, "/stop"));
    await handleUpdate(workerEnv, message(11, "/start"));

    const row = await db.prepare(
      "SELECT enabled, cadence FROM subscriptions WHERE chat_id = 555",
    ).first<{ enabled: number; cadence: string }>();
    expect(row?.enabled).toBe(1);

    const chat = await db.prepare("SELECT status FROM chats WHERE chat_id = 555").first<{
      status: string;
    }>();
    expect(chat?.status).toBe("active");
  });
});
