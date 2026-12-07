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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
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
      const bars = await rebuildDailyBars(env, 7);
      const removed = await maintenance(env);
      console.log("maintenance", JSON.stringify({ bars, ...removed }));
      return;
    }

    const tick = await dataTick(env);
    const sweep = await dispatchPending(env);
    console.log("tick", JSON.stringify({ ...tick, sweep }));
  },
} satisfies ExportedHandler<Env>;

const RETENTION = {
  jobsDays: 14,
  snapshotsDays: 90,
  generationsDays: 30,
  updatesDays: 7,
  slotsDays: 30,
};

/**
 * Bounded retention. D1 on the free plan is 500 MB per database, so history
 * must not grow forever; 90 days of five-minute snapshots is a few MB.
 */
async function maintenance(env: Env): Promise<Record<string, number>> {
  const now = Date.now();
  const iso = (days: number) => new Date(now - days * 24 * 3600_000).toISOString();
  const snapshotCutoff = iso(RETENTION.snapshotsDays);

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
    env.DB.prepare("DELETE FROM ai_generations WHERE created_at < ?").bind(
      iso(RETENTION.generationsDays),
    ),
    env.DB.prepare("DELETE FROM telegram_updates WHERE seen_at < ?").bind(iso(RETENTION.updatesDays)),
  ];

  const { results } = await batch(env.DB, statements);
  return results.reduce<Record<string, number>>((counts: Record<string, number>, result: { meta: { changes?: number } }, index: number) => {
    counts[`delete_${index}`] = result.meta.changes ?? 0;
    return counts;
  }, {});
}
