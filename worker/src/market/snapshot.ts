// The snapshot shape every consumer shares: the dashboard API, the message
// formatter, the AI prompt and the delivery queue. Keeping one shape is what
// lets those parts stay independent of the database.

import type { MetalQuote, Quote } from "../providers/gold.js";
import {
  marketState,
  nextUpdateAt,
  type FeedStatus,
  type MarketState,
} from "./calendar.js";
import { applyTax, DEFAULT_TAX_RATES, type TaxRates } from "./tax.js";

export type { FeedStatus } from "./calendar.js";

export type MetalSymbol = "XAU" | "XAG";

export interface SnapshotMetal extends MetalQuote {
  open_per_10g?: number | null;
  feed_status: FeedStatus;
  /** Indian landed price: spot + import duty + GST, computed at capture. */
  tax_inr_per_gram: number;
  tax_inr_per_10g: number;
  /** Effective compounded levy, e.g. 18.45. */
  tax_percent: number;
}

export interface SnapshotMarket extends MarketState {
  /** Next scheduled backend check, UTC. Never null. */
  next_update_at: string;
}

export interface Snapshot {
  captured_at: string;
  base_currency: string;
  output_currency: string;
  /** Kept for older consumers; mirrors `market.status === "OPEN"`. */
  market_open: boolean;
  market: SnapshotMarket;
  metals: Partial<Record<MetalSymbol, SnapshotMetal>>;
  fx: {
    USD_INR: number;
    FX_SOURCE?: string;
    FX_PROVIDER?: string;
    FX_OBSERVED_AT?: string;
    FX_FRESHNESS?: FeedStatus;
  };
  /** Worst state across both metals. */
  feed_status: FeedStatus;
}

export interface BuildOptions {
  holidays?: readonly string[];
  intervalMinutes?: number;
  feedStatus?: FeedStatus;
  tax?: TaxRates;
}

export function buildSnapshot(
  quote: Quote,
  opens: Partial<Record<MetalSymbol, number>> = {},
  now: Date = new Date(),
  options: BuildOptions = {},
): Snapshot {
  const market = marketState(now, options.holidays);
  const feedStatus = options.feedStatus ?? "LIVE";
  const rates = options.tax ?? DEFAULT_TAX_RATES;
  const withTax = (symbol: MetalSymbol): SnapshotMetal => {
    const open = opens[symbol];
    const metal = quote.metals[symbol];
    const duty = symbol === "XAU" ? rates.gold_duty_percent : rates.silver_duty_percent;
    return {
      ...metal,
      ...applyTax(metal.usd_per_oz, quote.fx, duty, rates.gst_percent),
      open_per_10g: typeof open === "number" ? open * 10 : null,
      feed_status: feedStatus,
    };
  };

  return {
    captured_at: quote.captured_at,
    base_currency: "USD",
    output_currency: "INR",
    market_open: market.status === "OPEN",
    market: {
      ...market,
      next_update_at: nextUpdateAt(now, options.intervalMinutes ?? 10, market),
    },
    metals: { XAU: withTax("XAU"), XAG: withTax("XAG") },
    fx: {
      USD_INR: quote.fx,
      FX_SOURCE: quote.fx_provider,
      FX_PROVIDER: quote.fx_provider,
      FX_OBSERVED_AT: quote.fx_observed_at,
      FX_FRESHNESS: feedStatus,
    },
    feed_status: feedStatus,
  };
}

/** Feed state from the source observation time; a 200 response can be old. */
export function feedStatusFor(
  observedAt: string | null | undefined,
  now: Date,
  staleSeconds: number,
): FeedStatus {
  if (!observedAt) return "UNAVAILABLE";
  const at = Date.parse(observedAt);
  if (!Number.isFinite(at)) return "UNAVAILABLE";
  return (now.getTime() - at) / 1000 <= staleSeconds ? "LIVE" : "STALE";
}

/** Worst of two feed states, for a single headline status. */
export function worstFeedStatus(...states: FeedStatus[]): FeedStatus {
  if (states.includes("UNAVAILABLE")) return "UNAVAILABLE";
  if (states.includes("STALE")) return "STALE";
  return "LIVE";
}

/** True when a message can be built without inventing a number. */
export function messageSafe(snapshot: Snapshot): boolean {
  for (const symbol of ["XAU", "XAG"] as const) {
    const value = snapshot.metals[symbol]?.inr_per_gram;
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
      return false;
    }
  }
  const fx = snapshot.fx?.USD_INR;
  return typeof fx === "number" && Number.isFinite(fx) && fx > 0;
}
