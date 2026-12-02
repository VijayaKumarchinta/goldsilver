// Persistence for market data: the single live row, the history snapshots and
// the derived reads the API needs.

import { all, first, run } from "../db.js";
import type { Env } from "../env.js";
import type { Quote } from "../providers/gold.js";
import { istHourInstant } from "../time.js";
import { buildSnapshot, type MetalSymbol, type Snapshot } from "./snapshot.js";

export type { MetalSymbol, Snapshot } from "./snapshot.js";

interface LiveRow {
  captured_at: string;
  gold_usd_per_oz: number;
  gold_inr_per_gram: number;
  silver_usd_per_oz: number;
  silver_inr_per_gram: number;
  fx_rate: number;
  provider: string;
  last_success_at: string;
}

export async function saveLiveQuote(db: D1Database, quote: Quote): Promise<void> {
  await run(
    db,
    `INSERT INTO live_quote
       (id, captured_at, gold_usd_per_oz, gold_inr_per_gram,
        silver_usd_per_oz, silver_inr_per_gram, fx_rate, provider, last_success_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       captured_at = excluded.captured_at,
       gold_usd_per_oz = excluded.gold_usd_per_oz,
       gold_inr_per_gram = excluded.gold_inr_per_gram,
       silver_usd_per_oz = excluded.silver_usd_per_oz,
       silver_inr_per_gram = excluded.silver_inr_per_gram,
       fx_rate = excluded.fx_rate,
       provider = excluded.provider,
       last_success_at = excluded.last_success_at`,
    quote.captured_at,
    quote.metals.XAU.usd_per_oz,
    quote.metals.XAU.inr_per_gram,
    quote.metals.XAG.usd_per_oz,
    quote.metals.XAG.inr_per_gram,
    quote.fx,
    quote.provider,
    new Date().toISOString(),
  );
}

/** First reading of the current IST day, per gram, for each metal. */
export async function todayOpen(
  db: D1Database,
  now: Date,
): Promise<Partial<Record<MetalSymbol, number>>> {
  const start = istHourInstant(now, 0);
  const end = new Date(start.getTime() + 24 * 3600_000);
  const rows = await all<{ symbol: MetalSymbol; inr_per_gram: number }>(
    db,
    `SELECT m.symbol, m.inr_per_gram
       FROM metal_prices m
       JOIN snapshots s ON s.id = m.snapshot_id
      WHERE s.captured_at >= ? AND s.captured_at < ?
      ORDER BY s.captured_at ASC`,
    start.toISOString(),
    end.toISOString(),
  );

  const opens: Partial<Record<MetalSymbol, number>> = {};
  for (const row of rows) {
    // Ordered oldest first, so the first sighting of a symbol is its open.
    if (opens[row.symbol] === undefined && Number.isFinite(row.inr_per_gram)) {
      opens[row.symbol] = row.inr_per_gram;
    }
  }
  return opens;
}

export interface FeedHealth {
  stale: boolean;
  last_success_at: string | null;
  age_seconds: number;
  threshold_seconds: number;
}

export async function feedHealth(env: Env, now: Date = new Date()): Promise<FeedHealth> {
  const threshold = Number(env.FEED_STALE_SECONDS ?? 300);
  const row = await first<{ last_success_at: string | null }>(
    env.DB,
    "SELECT last_success_at FROM live_quote WHERE id = 1",
  );
  const last = row?.last_success_at ?? null;
  const age = last ? Math.max(0, Math.round((now.getTime() - Date.parse(last)) / 1000)) : null;
  return {
    stale: age === null || age >= threshold,
    last_success_at: last,
    age_seconds: age ?? 0,
    threshold_seconds: threshold,
  };
}

/** The newest accepted quote as a snapshot, with the day's opening prints. */
export async function latestSnapshot(env: Env, now: Date = new Date()): Promise<Snapshot | null> {
  const row = await first<LiveRow>(env.DB, "SELECT * FROM live_quote WHERE id = 1");
  if (!row) return null;

  const opens = await todayOpen(env.DB, now);
  const quote: Quote = {
    provider: row.provider,
    captured_at: row.captured_at,
    fx: row.fx_rate,
    metals: {
      XAU: {
        usd_per_oz: row.gold_usd_per_oz,
        inr_per_gram: row.gold_inr_per_gram,
        inr_per_10g: row.gold_inr_per_gram * 10,
        updated_at: row.captured_at,
        source: `${row.provider} - spot`,
        live: true,
      },
      XAG: {
        usd_per_oz: row.silver_usd_per_oz,
        inr_per_gram: row.silver_inr_per_gram,
        inr_per_10g: row.silver_inr_per_gram * 10,
        updated_at: row.captured_at,
        source: `${row.provider} - spot`,
        live: true,
      },
    },
  };
  return buildSnapshot(quote, opens, now);
}

/** Persist a snapshot so jobs can reference it and the chart can draw it. */
export async function saveSnapshot(
  env: Env,
  snapshot: Snapshot,
  eventType: string,
): Promise<number> {
  const inserted = await first<{ id: number }>(
    env.DB,
    `INSERT INTO snapshots (event_type, captured_at, base_currency, output_currency, market_open)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (event_type, captured_at) DO NOTHING
     RETURNING id`,
    eventType,
    snapshot.captured_at,
    snapshot.base_currency,
    snapshot.output_currency,
    snapshot.market_open ? 1 : 0,
  );

  if (!inserted) {
    // Same instant stored again: reuse the existing row instead of failing.
    const existing = await first<{ id: number }>(
      env.DB,
      "SELECT id FROM snapshots WHERE event_type = ? AND captured_at = ?",
      eventType,
      snapshot.captured_at,
    );
    if (existing) return existing.id;
    throw new Error("snapshot_insert_failed");
  }

  const statements: D1PreparedStatement[] = [];
  for (const symbol of ["XAU", "XAG"] as const) {
    const metal = snapshot.metals[symbol];
    if (!metal) continue;
    statements.push(
      env.DB.prepare(
        `INSERT INTO metal_prices
           (snapshot_id, symbol, usd_per_oz, inr_per_gram, provider, provider_updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(
        inserted.id,
        symbol,
        metal.usd_per_oz,
        metal.inr_per_gram,
        metal.source,
        metal.updated_at,
      ),
    );
  }
  statements.push(
    env.DB.prepare(
      `INSERT INTO fx_rates (snapshot_id, base, quote, rate, provider)
       VALUES (?, 'USD', 'INR', ?, ?)`,
    ).bind(inserted.id, snapshot.fx.USD_INR, snapshot.fx.FX_SOURCE ?? snapshot.metals.XAU?.source ?? "gold_api"),
  );

  // One batch counts as a single query against the per-invocation limit.
  await env.DB.batch(statements);
  return inserted.id;
}

/** Rebuild a stored snapshot for delivery. Runs once per claimed job. */
export async function loadSnapshot(env: Env, snapshotId: number): Promise<Snapshot | null> {
  const head = await first<{
    captured_at: string;
    base_currency: string;
    output_currency: string;
    market_open: number;
  }>(
    env.DB,
    "SELECT captured_at, base_currency, output_currency, market_open FROM snapshots WHERE id = ?",
    snapshotId,
  );
  if (!head) return null;

  const metals = await all<{
    symbol: MetalSymbol;
    usd_per_oz: number;
    inr_per_gram: number;
    provider: string;
    provider_updated_at: string;
  }>(env.DB, "SELECT * FROM metal_prices WHERE snapshot_id = ?", snapshotId);

  const fxRow = await first<{ rate: number; provider: string }>(
    env.DB,
    "SELECT rate, provider FROM fx_rates WHERE snapshot_id = ? AND base = 'USD' AND quote = 'INR'",
    snapshotId,
  );

  const snapshot: Snapshot = {
    captured_at: head.captured_at,
    base_currency: head.base_currency,
    output_currency: head.output_currency,
    market_open: head.market_open === 1,
    metals: {},
    fx: { USD_INR: fxRow?.rate ?? 0, FX_SOURCE: fxRow?.provider },
  };

  for (const row of metals) {
    snapshot.metals[row.symbol] = {
      usd_per_oz: row.usd_per_oz,
      inr_per_gram: row.inr_per_gram,
      inr_per_10g: row.inr_per_gram * 10,
      updated_at: row.provider_updated_at,
      source: row.provider,
      live: true,
    };
  }

  return snapshot;
}

