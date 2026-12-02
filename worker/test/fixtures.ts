import type { Snapshot } from "../src/market/snapshot.js";

export const snapshot: Snapshot = {
  captured_at: "2026-12-02T05:10:00.000Z",
  base_currency: "USD",
  output_currency: "INR",
  market_open: true,
  metals: {
    XAU: {
      usd_per_oz: 2700.12,
      inr_per_gram: 8200.5,
      inr_per_10g: 82005,
      updated_at: "2026-12-02T05:10:00.000Z",
      source: "gold_api - spot",
      live: true,
      open_per_10g: 81800,
    },
    XAG: {
      usd_per_oz: 32.1,
      inr_per_gram: 98.4,
      inr_per_10g: 984,
      updated_at: "2026-12-02T05:10:00.000Z",
      source: "gold_api - spot",
      live: true,
      open_per_10g: 980,
    },
  },
  fx: { USD_INR: 92.2, FX_SOURCE: "gold_api" },
};
