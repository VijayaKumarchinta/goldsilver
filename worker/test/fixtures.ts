import type { Snapshot } from "../src/market/snapshot.js";

const capturedAt = "2026-12-02T05:10:00.000Z";

export const snapshot: Snapshot = {
  captured_at: capturedAt,
  base_currency: "USD",
  output_currency: "INR",
  market_open: true,
  market: {
    status: "OPEN",
    closed_reason: null,
    next_open_at: null,
    closed_since: null,
    next_update_at: "2026-12-02T05:20:00.000Z",
  },
  metals: {
    XAU: {
      usd_per_oz: 3644.86,
      inr_per_gram: 10851.33,
      inr_per_10g: 108513.28,
      updated_at: capturedAt,
      retrieved_at: capturedAt,
      source: "gold-api.com - spot",
      live: true,
      feed_status: "LIVE",
      tax_inr_per_gram: 12853.4,
      tax_inr_per_10g: 128533.98,
      tax_percent: 18.45,
      open_per_10g: 108000,
    },
    XAG: {
      usd_per_oz: 43.23,
      inr_per_gram: 128.7,
      inr_per_10g: 1287.03,
      updated_at: capturedAt,
      retrieved_at: capturedAt,
      source: "gold-api.com - spot",
      live: true,
      feed_status: "LIVE",
      tax_inr_per_gram: 152.45,
      tax_inr_per_10g: 1524.48,
      tax_percent: 18.45,
      open_per_10g: 1280,
    },
  },
  fx: {
    USD_INR: 92.6,
    FX_SOURCE: "gold-api.com",
    FX_PROVIDER: "gold-api.com",
    FX_OBSERVED_AT: capturedAt,
    FX_FRESHNESS: "LIVE",
  },
  feed_status: "LIVE",
};

/** The same prices, captured just before the weekend closure. */
export const closedSnapshot: Snapshot = {
  ...snapshot,
  market_open: false,
  market: {
    status: "CLOSED",
    closed_reason: "WEEKEND",
    next_open_at: "2026-12-06T23:00:00.000Z", // Mon 07 Dec, 04:30 AM IST
    closed_since: "2026-12-04T22:00:00.000Z",
    next_update_at: "2026-12-06T23:00:00.000Z",
  },
};
