-- A snapshot recorded at a market boundary must remember whether the market
-- was open at that instant. Without this, a stored snapshot rebuilt for
-- delivery defaulted to "open", so a market-close message announced an open
-- market.
--
-- Default 1 keeps existing rows readable; every new row writes the real value.

ALTER TABLE snapshots ADD COLUMN market_open INTEGER NOT NULL DEFAULT 1;
