// The snapshot shape every consumer shares: the dashboard API, the message
// formatter, the AI prompt and the delivery queue. Keeping one shape is what
// lets those parts stay independent of the database.

import type { MetalQuote, Quote } from "../providers/gold.js";
import { marketOpen } from "../time.js";

export type MetalSymbol = "XAU" | "XAG";

export interface SnapshotMetal extends MetalQuote {
  open_per_10g?: number | null;
}

export interface Snapshot {
  captured_at: string;
  base_currency: string;
  output_currency: string;
  market_open: boolean;
  metals: Partial<Record<MetalSymbol, SnapshotMetal>>;
  fx: { USD_INR: number; FX_SOURCE?: string };
}

export function buildSnapshot(
  quote: Quote,
  opens: Partial<Record<MetalSymbol, number>> = {},
  now: Date = new Date(),
): Snapshot {
  const withOpen = (symbol: MetalSymbol): SnapshotMetal => {
    const open = opens[symbol];
    return {
      ...quote.metals[symbol],
      open_per_10g: typeof open === "number" ? open * 10 : null,
    };
  };

  return {
    captured_at: quote.captured_at,
    base_currency: "USD",
    output_currency: "INR",
    market_open: marketOpen(now),
    metals: { XAU: withOpen("XAU"), XAG: withOpen("XAG") },
    fx: { USD_INR: quote.fx, FX_SOURCE: quote.provider },
  };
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
