// Persistence for market data: the single live row, the history snapshots and
// the derived reads the API needs.
//
// Each stored snapshot keeps its own FX value and observation times, so history
// is never recalculated with today's exchange rate.

import { all, first, run, batch } from "../db.js";
import { num } from "../env.js";
import type { Env } from "../env.js";
import type { Quote } from "../providers/gold.js";
import { istDateOf } from "../market/bars.js";
import { istHourInstant } from "../time.js";
import { marketState, nextUpdateAt, parseHolidays, type FeedStatus } from "./calendar.js";
import { applyTax, taxRates, type TaxRates } from "./tax.js";
import {
  buildSnapshot,
  worstFeedStatus,
  type MetalSymbol,
  type Snapshot,
} from "./snapshot.js";

export type { MetalSymbol, Snapshot } from "./snapshot.js";

/** Chart snapshots are written every five minutes; the payload says so too. */
const SNAPSHOT_INTERVAL_MINUTES = 5;

interface LiveRow {
  captured_at: string;
  gold_usd_per_oz: number;
  gold_inr_per_gram: number;
  silver_usd_per_oz: number;
  silver_inr_per_gram: number;
  gold_inr_per_10g: number | null;
  gold_tax_inr_per_gram: number | null;
  gold_tax_inr_per_10g: number | null;
  gold_tax_percent: number | null;
  silver_inr_per_10g: number | null;
  silver_tax_inr_per_gram: number | null;
  silver_tax_inr_per_10g: number | null;
  silver_tax_percent: number | null;
  fx_rate: number;
  provider: string;
  last_success_at: string;
  fx_provider: string | null;
  fx_observed_at: string | null;
  gold_observed_at: string | null;
  silver_observed_at: string | null;
  feed_status: string | null;
  market_status: string | null;
}

export function feedStaleSeconds(env: Env): number {
  return num(env.MARKET_DATA_STALE_SECONDS ?? env.FEED_STALE_SECONDS, 180);
}

/** USD/INR is a daily reference rate, so its freshness is measured in days. */
export function fxStaleSeconds(env: Env): number {
  return num(env.FX_STALE_SECONDS, 345_600);
}

export function holidaysFor(env: Env): string[] {
  return parseHolidays(env.MARKET_HOLIDAYS);
}

function statusFromAge(
  observedAt: string | null | undefined,
  fallback: string | null,
  now: Date,
  staleSeconds: number,
): FeedStatus {
  const at = observedAt ?? fallback;
  if (!at) return "UNAVAILABLE";
  const parsed = Date.parse(at);
  if (!Number.isFinite(parsed)) return "UNAVAILABLE";
  return (now.getTime() - parsed) / 1000 <= staleSeconds ? "LIVE" : "STALE";
}

export async function saveLiveQuote(
  db: D1Database,
  quote: Quote,
  state: { marketStatus: string; feedStatus: FeedStatus; tax: TaxRates },
): Promise<void> {
  const rates = state.tax;
  const goldTax = applyTax(
    quote.metals.XAU.usd_per_oz,
    quote.fx,
    rates.gold_duty_percent,
    rates.gst_percent,
  );
  const silverTax = applyTax(
    quote.metals.XAG.usd_per_oz,
    quote.fx,
    rates.silver_duty_percent,
    rates.gst_percent,
  );
  await run(
    db,
    `INSERT INTO live_quote
       (id, captured_at, gold_usd_per_oz, gold_inr_per_gram, gold_inr_per_10g,
        gold_tax_inr_per_gram, gold_tax_inr_per_10g, gold_tax_percent,
        silver_usd_per_oz, silver_inr_per_gram, silver_inr_per_10g,
        silver_tax_inr_per_gram, silver_tax_inr_per_10g, silver_tax_percent,
        fx_rate, provider, last_success_at,
        fx_provider, fx_observed_at, gold_observed_at, silver_observed_at,
        feed_status, market_status)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       captured_at = excluded.captured_at,
       gold_usd_per_oz = excluded.gold_usd_per_oz,
       gold_inr_per_gram = excluded.gold_inr_per_gram,
       gold_inr_per_10g = excluded.gold_inr_per_10g,
       gold_tax_inr_per_gram = excluded.gold_tax_inr_per_gram,
       gold_tax_inr_per_10g = excluded.gold_tax_inr_per_10g,
       gold_tax_percent = excluded.gold_tax_percent,
       silver_usd_per_oz = excluded.silver_usd_per_oz,
       silver_inr_per_gram = excluded.silver_inr_per_gram,
       silver_inr_per_10g = excluded.silver_inr_per_10g,
       silver_tax_inr_per_gram = excluded.silver_tax_inr_per_gram,
       silver_tax_inr_per_10g = excluded.silver_tax_inr_per_10g,
       silver_tax_percent = excluded.silver_tax_percent,
       fx_rate = excluded.fx_rate,
       provider = excluded.provider,
       last_success_at = excluded.last_success_at,
       fx_provider = excluded.fx_provider,
       fx_observed_at = excluded.fx_observed_at,
       gold_observed_at = excluded.gold_observed_at,
       silver_observed_at = excluded.silver_observed_at,
       feed_status = excluded.feed_status,
       market_status = excluded.market_status`,
    quote.captured_at,
    quote.metals.XAU.usd_per_oz,
    quote.metals.XAU.inr_per_gram,
    quote.metals.XAU.inr_per_10g,
    goldTax.tax_inr_per_gram,
    goldTax.tax_inr_per_10g,
    goldTax.tax_percent,
    quote.metals.XAG.usd_per_oz,
    quote.metals.XAG.inr_per_gram,
    quote.metals.XAG.inr_per_10g,
    silverTax.tax_inr_per_gram,
    silverTax.tax_inr_per_10g,
    silverTax.tax_percent,
    quote.fx,
    quote.provider,
    new Date().toISOString(),
    quote.fx_provider,
    quote.fx_observed_at,
    quote.metals.XAU.updated_at,
    quote.metals.XAG.updated_at,
    state.feedStatus,
    state.marketStatus,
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
  status: FeedStatus;
  last_success_at: string | null;
  age_seconds: number;
  threshold_seconds: number;
}

export async function feedHealth(env: Env, now: Date = new Date()): Promise<FeedHealth> {
  const threshold = feedStaleSeconds(env);
  const row = await first<{
    last_success_at: string | null;
    gold_observed_at: string | null;
    silver_observed_at: string | null;
    fx_observed_at: string | null;
  }>(
    env.DB,
    `SELECT last_success_at, gold_observed_at, silver_observed_at, fx_observed_at
       FROM live_quote WHERE id = 1`,
  );
  const last = row?.last_success_at ?? null;
  const age = last ? Math.max(0, Math.round((now.getTime() - Date.parse(last)) / 1000)) : null;
  const status = worstFeedStatus(
    statusFromAge(row?.gold_observed_at, last, now, threshold),
    statusFromAge(row?.silver_observed_at, last, now, threshold),
  );
  return {
    stale: status !== "LIVE",
    status,
    last_success_at: last,
    age_seconds: age ?? 0,
    threshold_seconds: threshold,
  };
}

/** The newest accepted quote as a snapshot, with current market/feed state. */
/**
 * Id of the newest stored snapshot. Jobs reference a snapshot even when their
 * text does not come from one (a digest, a delivery notice), because the ledger
 * column is not nullable.
 */
export async function newestSnapshotId(env: Env): Promise<number | null> {
  const row = await first<{ id: number }>(
    env.DB,
    "SELECT id FROM snapshots ORDER BY captured_at DESC, id DESC LIMIT 1",
  );
  return row?.id ?? null;
}

export async function latestSnapshot(env: Env, now: Date = new Date()): Promise<Snapshot | null> {
  const row = await first<LiveRow>(env.DB, "SELECT * FROM live_quote WHERE id = 1");
  if (!row) return null;

  const opens = await todayOpen(env.DB, now);
  const market = marketState(now, holidaysFor(env));
  const interval = SNAPSHOT_INTERVAL_MINUTES;
  const threshold = feedStaleSeconds(env);
  const xauFeed = statusFromAge(row.gold_observed_at, row.captured_at, now, threshold);
  const xagFeed = statusFromAge(row.silver_observed_at, row.captured_at, now, threshold);
  const feed = worstFeedStatus(xauFeed, xagFeed);
  const rates = taxRates(env);

  const metal = (
    symbol: MetalSymbol,
    usdPerOz: number,
    inrPerGram: number,
    inrPer10g: number | null,
    stake: {
      taxGram: number | null;
      tax10g: number | null;
      taxPercent: number | null;
    },
    observedAt: string | null,
    status: FeedStatus,
  ) => {
    // Rows written before the tax migration have no stored tax values; derive
    // them with the configured rates rather than hiding the Indian price.
    const fallback = applyTax(
      usdPerOz,
      row.fx_rate,
      symbol === "XAU" ? rates.gold_duty_percent : rates.silver_duty_percent,
      rates.gst_percent,
    );
    return {
      usd_per_oz: usdPerOz,
      inr_per_gram: inrPerGram,
      inr_per_10g: inrPer10g ?? Math.round(inrPerGram * 1000) / 100,
      tax_inr_per_gram: stake.taxGram ?? fallback.tax_inr_per_gram,
      tax_inr_per_10g: stake.tax10g ?? fallback.tax_inr_per_10g,
      tax_percent: stake.taxPercent ?? fallback.tax_percent,
      updated_at: observedAt ?? row.captured_at,
      retrieved_at: row.captured_at,
      source: `${row.provider} - spot`,
      live: status === "LIVE",
      feed_status: status,
      open_per_10g: opens[symbol] === undefined ? null : opens[symbol]! * 10,
    };
  };

  return {
    captured_at: row.captured_at,
    base_currency: "USD",
    output_currency: "INR",
    market_open: market.status === "OPEN",
    market: { ...market, next_update_at: nextUpdateAt(now, interval, market) },
    metals: {
      XAU: metal(
        "XAU",
        row.gold_usd_per_oz,
        row.gold_inr_per_gram,
        row.gold_inr_per_10g,
        {
          taxGram: row.gold_tax_inr_per_gram,
          tax10g: row.gold_tax_inr_per_10g,
          taxPercent: row.gold_tax_percent,
        },
        row.gold_observed_at,
        xauFeed,
      ),
      XAG: metal(
        "XAG",
        row.silver_usd_per_oz,
        row.silver_inr_per_gram,
        row.silver_inr_per_10g,
        {
          taxGram: row.silver_tax_inr_per_gram,
          tax10g: row.silver_tax_inr_per_10g,
          taxPercent: row.silver_tax_percent,
        },
        row.silver_observed_at,
        xagFeed,
      ),
    },
    fx: {
      USD_INR: row.fx_rate,
      FX_SOURCE: row.fx_provider ?? row.provider,
      FX_PROVIDER: row.fx_provider ?? row.provider,
      FX_OBSERVED_AT: row.fx_observed_at ?? row.captured_at,
      FX_FRESHNESS: xauFeed,
    },
    feed_status: feed,
  };
}

/**
 * Overlay the current schedule and feed freshness on a stored snapshot, so a
 * queued message cannot describe the market as open after it has closed.
 */
export function refreshSnapshot(env: Env, snapshot: Snapshot, now: Date = new Date()): Snapshot {
  const market = marketState(now, holidaysFor(env));
  const interval = SNAPSHOT_INTERVAL_MINUTES;
  const threshold = feedStaleSeconds(env);
  const statusOf = (symbol: MetalSymbol): FeedStatus => {
    const metal = snapshot.metals[symbol];
    if (!metal) return "UNAVAILABLE";
    const age = (now.getTime() - Date.parse(metal.updated_at)) / 1000;
    return Number.isFinite(age) && age <= threshold ? "LIVE" : "STALE";
  };
  const xau = statusOf("XAU");
  const xag = statusOf("XAG");
  return {
    ...snapshot,
    market_open: market.status === "OPEN",
    market: { ...market, next_update_at: nextUpdateAt(now, interval, market) },
    metals: {
      XAU: snapshot.metals.XAU
        ? { ...snapshot.metals.XAU, live: xau === "LIVE", feed_status: xau }
        : undefined,
      XAG: snapshot.metals.XAG
        ? { ...snapshot.metals.XAG, live: xag === "LIVE", feed_status: xag }
        : undefined,
    },
    feed_status: worstFeedStatus(xau, xag),
  };
}

/** Persist a snapshot so jobs can reference it and the chart can draw it. */
export async function saveSnapshot(
  env: Env,
  snapshot: Snapshot,
  eventType: string,
): Promise<number> {
  const inserted = await first<{ id: number }>(
    env.DB,
    `INSERT INTO snapshots
       (event_type, captured_at, base_currency, output_currency, market_open,
        market_status, closed_reason, next_open_at, fx_provider, fx_observed_at, feed_status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (event_type, captured_at) DO NOTHING
     RETURNING id`,
    eventType,
    snapshot.captured_at,
    snapshot.base_currency,
    snapshot.output_currency,
    snapshot.market_open ? 1 : 0,
    snapshot.market.status,
    snapshot.market.closed_reason,
    snapshot.market.next_open_at,
    snapshot.fx.FX_PROVIDER ?? snapshot.metals.XAU?.source ?? "gold-api.com",
    snapshot.fx.FX_OBSERVED_AT ?? snapshot.captured_at,
    snapshot.feed_status,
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

  const rates = taxRates(env);
  const statements: Array<{ sql: string; params?: unknown[] }> = [];
  for (const symbol of ["XAU", "XAG"] as const) {
    const metal = snapshot.metals[symbol];
    if (!metal) continue;
    const duty = symbol === "XAU" ? rates.gold_duty_percent : rates.silver_duty_percent;
    statements.push({
      sql: `INSERT INTO metal_prices
             (snapshot_id, symbol, usd_per_oz, inr_per_gram, inr_per_10g,
              tax_inr_per_gram, tax_inr_per_10g, tax_percent,
              provider, provider_updated_at, feed_status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        inserted.id,
        symbol,
        metal.usd_per_oz,
        metal.inr_per_gram,
        metal.inr_per_10g,
        metal.tax_inr_per_gram,
        metal.tax_inr_per_10g,
        metal.tax_percent,
        metal.source,
        metal.updated_at,
        metal.feed_status,
      ],
    });
  }
  statements.push({
    sql: `INSERT INTO fx_rates (snapshot_id, base, quote, rate, provider)
          VALUES (?, 'USD', 'INR', ?, ?)`,
    params: [
      inserted.id,
      snapshot.fx.USD_INR,
      snapshot.fx.FX_PROVIDER ?? snapshot.metals.XAU?.source ?? "gold-api.com",
    ],
  });

  // One batch counts as a single query against the per-invocation limit.
  await batch(env.DB, statements);
  return inserted.id;
}

/** Rebuild a stored snapshot for delivery. Runs once per claimed job. */
export async function loadSnapshot(env: Env, snapshotId: number): Promise<Snapshot | null> {
  const head = await first<{
    captured_at: string;
    base_currency: string;
    output_currency: string;
    market_open: number;
    market_status: string | null;
    closed_reason: string | null;
    next_open_at: string | null;
    fx_provider: string | null;
    fx_observed_at: string | null;
    feed_status: string | null;
  }>(
    env.DB,
    `SELECT captured_at, base_currency, output_currency, market_open, market_status,
            closed_reason, next_open_at, fx_provider, fx_observed_at, feed_status
       FROM snapshots WHERE id = ?`,
    snapshotId,
  );
  if (!head) return null;

  const metals = await all<{
    symbol: MetalSymbol;
    usd_per_oz: number;
    inr_per_gram: number;
    inr_per_10g: number | null;
    tax_inr_per_gram: number | null;
    tax_inr_per_10g: number | null;
    tax_percent: number | null;
    provider: string;
    provider_updated_at: string;
    feed_status: string | null;
  }>(env.DB, "SELECT * FROM metal_prices WHERE snapshot_id = ?", snapshotId);

  const fxRow = await first<{ rate: number; provider: string }>(
    env.DB,
    "SELECT rate, provider FROM fx_rates WHERE snapshot_id = ? AND base = 'USD' AND quote = 'INR'",
    snapshotId,
  );

  const feedStatus = (head.feed_status ?? "LIVE") as FeedStatus;
  const snapshot: Snapshot = {
    captured_at: head.captured_at,
    base_currency: head.base_currency,
    output_currency: head.output_currency,
    market_open: head.market_open === 1,
    market: {
      status: (head.market_status ?? (head.market_open === 1 ? "OPEN" : "CLOSED")) as Snapshot["market"]["status"],
      closed_reason: (head.closed_reason ?? null) as Snapshot["market"]["closed_reason"],
      next_open_at: head.next_open_at,
      closed_since: null,
      next_update_at: new Date().toISOString(),
    },
    metals: {},
    fx: {
      USD_INR: fxRow?.rate ?? 0,
      FX_SOURCE: fxRow?.provider ?? head.fx_provider ?? undefined,
      FX_PROVIDER: head.fx_provider ?? fxRow?.provider ?? undefined,
      FX_OBSERVED_AT: head.fx_observed_at ?? undefined,
      FX_FRESHNESS: feedStatus,
    },
    feed_status: feedStatus,
  };

  // The day's open (first snapshot of the IST day) is needed for the change
  // arrow in price messages. It is not stored in the metal_prices table, so we
  // recompute it from the day's snapshots via todayOpen().
  const captureDate = istDateOf(new Date(head.captured_at));
  const dayOpens = await todayOpen(env.DB, new Date(head.captured_at));

  // Configured tax rates for fallback computation. Old rows written before the
  // tax migration have NULL tax fields; we recompute them from the spot price
  // and the current configured rates rather than delivering zero values.
  const rates = taxRates(env);

  for (const row of metals) {
    const metalFeed = (row.feed_status ?? feedStatus) as FeedStatus;
    const openPer10g = dayOpens[row.symbol] !== undefined ? dayOpens[row.symbol]! * 10 : null;
    const symbol = row.symbol;
    const duty = symbol === "XAU" ? rates.gold_duty_percent : rates.silver_duty_percent;
    // Use the fx_rate from the snapshot's fx field if available, else the FX rate
    // stored with this snapshot. Fall back to recomputing the tax from spot when
    // the stored tax fields are NULL (rows written before the tax migration),
    // to avoid delivering "Landed ₹0.00" or "... = 0%" to users.
    const fxRate = snapshot.fx.USD_INR;
    const fallback = applyTax(row.usd_per_oz, fxRate, duty, rates.gst_percent);
    snapshot.metals[row.symbol] = {
      usd_per_oz: row.usd_per_oz,
      inr_per_gram: row.inr_per_gram,
      inr_per_10g: row.inr_per_10g ?? Math.round(row.inr_per_gram * 1000) / 100,
      tax_inr_per_gram: row.tax_inr_per_gram ?? fallback.tax_inr_per_gram,
      tax_inr_per_10g: row.tax_inr_per_10g ?? fallback.tax_inr_per_10g,
      tax_percent: row.tax_percent ?? fallback.tax_percent,
      open_per_10g: openPer10g,
      updated_at: row.provider_updated_at,
      retrieved_at: head.captured_at,
      source: row.provider,
      live: metalFeed === "LIVE",
      feed_status: metalFeed,
    };
  }

  return snapshot;
}

/** Build a snapshot from a fresh quote using the configured calendar. */
export function snapshotFromQuote(env: Env, quote: Quote, opens: Partial<Record<MetalSymbol, number>>, now: Date): Snapshot {
  return buildSnapshot(quote, opens, now, {
    holidays: holidaysFor(env),
    intervalMinutes: SNAPSHOT_INTERVAL_MINUTES,
    feedStatus: "LIVE",
    tax: taxRates(env),
  });
}
