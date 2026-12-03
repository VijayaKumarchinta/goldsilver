-- Indian landed price (import duty + GST) alongside converted spot.
--
-- Additive only and nullable: old rows keep their spot values and are never
-- rewritten with today's tax rates. Each new snapshot stores the price it
-- calculated with the rates in force at capture time.

ALTER TABLE metal_prices ADD COLUMN tax_inr_per_gram REAL;
ALTER TABLE metal_prices ADD COLUMN tax_inr_per_10g REAL;
ALTER TABLE metal_prices ADD COLUMN tax_percent REAL;

ALTER TABLE live_quote ADD COLUMN gold_tax_inr_per_gram REAL;
ALTER TABLE live_quote ADD COLUMN gold_tax_inr_per_10g REAL;
ALTER TABLE live_quote ADD COLUMN gold_tax_percent REAL;
ALTER TABLE live_quote ADD COLUMN silver_tax_inr_per_gram REAL;
ALTER TABLE live_quote ADD COLUMN silver_tax_inr_per_10g REAL;
ALTER TABLE live_quote ADD COLUMN silver_tax_percent REAL;
