-- gold-api.com provider migration.
--
-- Additive only: every column has a default so existing snapshots stay
-- readable and old-provider history keeps its original values. No row is
-- recalculated with today's exchange rate.
--
-- Source observation time (when the provider updated its quote) is stored
-- separately from retrieval time: snapshots.captured_at / live_quote.captured_at
-- remain the retrieval instant, provider_updated_at (metal_prices) and the new
-- gold_observed_at / silver_observed_at / fx_observed_at are the source times.

ALTER TABLE snapshots ADD COLUMN market_status TEXT NOT NULL DEFAULT 'OPEN';
ALTER TABLE snapshots ADD COLUMN closed_reason TEXT;
ALTER TABLE snapshots ADD COLUMN next_open_at TEXT;
ALTER TABLE snapshots ADD COLUMN fx_provider TEXT;
ALTER TABLE snapshots ADD COLUMN fx_observed_at TEXT;
ALTER TABLE snapshots ADD COLUMN feed_status TEXT NOT NULL DEFAULT 'LIVE';

ALTER TABLE metal_prices ADD COLUMN inr_per_10g REAL;
ALTER TABLE metal_prices ADD COLUMN feed_status TEXT NOT NULL DEFAULT 'LIVE';

ALTER TABLE live_quote ADD COLUMN gold_inr_per_10g REAL;
ALTER TABLE live_quote ADD COLUMN silver_inr_per_10g REAL;
ALTER TABLE live_quote ADD COLUMN fx_provider TEXT;
ALTER TABLE live_quote ADD COLUMN fx_observed_at TEXT;
ALTER TABLE live_quote ADD COLUMN gold_observed_at TEXT;
ALTER TABLE live_quote ADD COLUMN silver_observed_at TEXT;
ALTER TABLE live_quote ADD COLUMN feed_status TEXT NOT NULL DEFAULT 'LIVE';
ALTER TABLE live_quote ADD COLUMN market_status TEXT NOT NULL DEFAULT 'OPEN';
