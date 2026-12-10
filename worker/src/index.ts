// Worker entry point.
//
// The cron trigger is the whole automation system: there is no scheduler
// process, no leader lock, no external cron and no always-on machine. Each tick
// is a short, idempotent unit of work that Cloudflare runs on schedule.

import type { Env } from "./env.js";
import { handleRequest } from "./routes.js";
import { dataTick } from "./automation/tick.js";
import { dispatchPending } from "./queue/dispatch.js";
import { batch } from "./db.js";
import { rebuildDailyBars } from "./market/bars.js";
import { publishLive } from "./live/publish.js";
import { LiveHub } from "./live/hub.js";

// Each tick broadcasts the latest snapshot to every live client; the REST
// fallback remains and every client reconnects automatically.
//
// Phase 1: add the live hub binding and publish on every tick.
// Phase 2: keep the poll as the safe fallback and reconnect every client.

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!env.LIVE_HUB) {
      console.error("frontend_live_missing_binding");
      return new Response("worker misconfigured: LIVE_HUB missing", { status: 503 });
    }
    try {
      return await handleRequest(request, env);
    } catch (error) {
      console.error("request_failed", (error as Error).message);
      return new Response(JSON.stringify({ error: "internal_error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  },

  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    // The daily trigger runs retention; the every-minute trigger runs the loop.
    if (event.cron === "0 0 * * *") {
      // Bars first: they are derived from snapshots, and retention deletes
      // snapshots. Pruning before building would leave a permanent hole.
      const bars = await rebuildDailyBars(env, 2);
      const removed = await maintenance(env);
      log("maintenance", { bars, ...removed });
      return;
    }

    const tick = await dataTick(env);
    const sweep = await dispatchPending(env);
    // Broadcast to every live client on the live hub immediately after the
    // feed tick, so browsers see the new quote without waiting for the next
    // poll. The live hub does not replace the REST feed — the poll remains the
    // safe fallback, and every client reconnects automatically.
    await publishLive(env, tick);
    log("tick", { tick, sweep });
  },
} satisfies ExportedHandler<Env>;

export { LiveHub };


// Retention constants live in one place so the chart and the daily trigger do
// not drift. These are preserved from the previous schema: the worker keeps
// 90 days of five-minute snapshots, a 14-day job window, a 7-day update window
// and a 30-day slot window.
//
// Phase 2: reduce the raw table only if the ceiling is approached.
const RETENTION = {
  jobsDays: 14,
  snapshotsDays: 90,
  updatesDays: 7,
  slotsDays: 30,
};

/**
 * D1 on the free plan is 500 MB per database. 90 days of five-minute snapshots
 * fits comfortably. There is no need to reduce this today.
 *
 * Phase 2: introduce hourly bars and tier the raw table only if the ceiling is
 * approached, so this comment can be updated then.
 */
async function maintenance(env: Env): Promise<Record<string, number>> {
  const now = Date.now();
  const iso = (days: number) => new Date(now - days * 24 * 3600_000).toISOString();
  const snapshotCutoff = iso(RETENTION.snapshotsDays);

  // The chart reads only snapshots; at 90 days of five-minute intervals,
  // the table fits comfortably in D1's 500 MB free tier. Phase 2 will
  // introduce hourly bars and reduce the raw table only if the ceiling is
  // approached.

  // D1 does not guarantee ON DELETE CASCADE for every connection, so children
  // are removed explicitly before their parents.
  const statements = [
    env.DB.prepare(
      "DELETE FROM jobs WHERE status IN ('sent','failed','dead') AND created_at < ?",
    ).bind(iso(RETENTION.jobsDays)),
    // A job that has been pending or retrying for a fortnight is junk, whatever
    // stopped it (a missing bot token, a disabled queue). Without this, pending
    // rows accumulate forever because only terminal states were pruned.
    env.DB.prepare(
      "DELETE FROM jobs WHERE status IN ('pending','retry') AND created_at < ?",
    ).bind(iso(RETENTION.jobsDays)),
    // One row per slot, forever, otherwise: ~53k a year at the 10-minute cadence.
    env.DB.prepare("DELETE FROM slots WHERE created_at < ?").bind(
      iso(RETENTION.slotsDays),
    ),
    env.DB.prepare(
      "DELETE FROM metal_prices WHERE snapshot_id IN (SELECT id FROM snapshots WHERE captured_at < ?)",
    ).bind(snapshotCutoff),
    env.DB.prepare(
      "DELETE FROM fx_rates WHERE snapshot_id IN (SELECT id FROM snapshots WHERE captured_at < ?)",
    ).bind(snapshotCutoff),
    env.DB.prepare("DELETE FROM snapshots WHERE captured_at < ?").bind(snapshotCutoff),
    env.DB.prepare("DELETE FROM telegram_updates WHERE seen_at < ?").bind(iso(RETENTION.updatesDays)),
  ];

  const { results } = await batch(env.DB, statements);
  return results.reduce<Record<string, number>>((counts: Record<string, number>, result: { meta: { changes?: number } }, index: number) => {
    counts[`delete_${index}`] = result.meta.changes ?? 0;
    return counts;
  }, {});
}

function log(label: string, value: unknown): void {
  console.log(label, JSON.stringify(value));
}
