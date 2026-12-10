// Minimal env + TickResult contract for LiveHub unit tests.

import type { Env } from "../env.js";
import type { Snapshot, SnapshotMetal } from "../market/snapshot.js";
import type { LiveSnapshot } from "../live/hub.js";
import { liveSnapshotFromSnapshot } from "../live/hub.js";
import type { TickResult } from "../automation/tick.js";

export const env: Env = {
  DB: { prepare: () => ({ run: () => ({ meta: {} }), first: () => ({}), all: () => ([]), exec: () => ({}) }) } as unknown as Env["DB"],
  LIVE_HUB: undefined,
};

// Re-export for backward compatibility with tests that import from stub.
export type { LiveSnapshot } from "../live/hub.js";
export type { TickResult } from "../automation/tick.js";

export function liveSnapshotFromWorkerSnapshot(snapshot: Snapshot): LiveSnapshot {
  return liveSnapshotFromSnapshot(snapshot);
}

export const snapshot: Snapshot = {
  captured_at: "2026-12-03T12:00:00Z",
  base_currency: "USD",
  output_currency: "INR",
  market_open: true,
  market: {
    status: "OPEN",
    closed_reason: null,
    next_open_at: null,
    closed_since: null,
    next_update_at: "2026-12-03T12:05:00Z",
  },
  metals: {
    XAU: {
      usd_per_oz: 3644.86,
      inr_per_gram: 10851.33,
      inr_per_10g: 108513.28,
      updated_at: "2026-12-03T12:00:00Z",
      retrieved_at: "2026-12-03T12:00:00Z",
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
      updated_at: "2026-12-03T12:00:00Z",
      retrieved_at: "2026-12-03T12:00:00Z",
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
    FX_OBSERVED_AT: "2026-12-03T12:00:00Z",
    FX_FRESHNESS: "LIVE",
  },
  feed_status: "LIVE",
};
