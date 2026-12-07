-- Price targets and per-chat delivery thresholds.
--
-- Additive only. Existing rows keep their behaviour: threshold_pct is NULL and
-- NULL means "use the global MIN_PRICE_CHANGE_PERCENT", which is exactly what
-- every subscription does today.
--
-- Rollback (not run automatically; D1 has no down migrations):
--   DROP INDEX IF EXISTS idx_price_alerts_unique;
--   DROP INDEX IF EXISTS idx_price_alerts_armed;
--   DROP TABLE IF EXISTS price_alerts;
--   ALTER TABLE subscriptions DROP COLUMN threshold_pct;

CREATE TABLE IF NOT EXISTS price_alerts (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id            INTEGER NOT NULL REFERENCES chats(chat_id) ON DELETE CASCADE,
    symbol             TEXT    NOT NULL CHECK (symbol IN ('XAU', 'XAG')),
    direction          TEXT    NOT NULL CHECK (direction IN ('above', 'below')),
    -- Level in INR per gram. The bot quotes per gram and per 10 g; storing one
    -- unit and stating it in the reply keeps the comparison unambiguous.
    level_inr_per_gram REAL    NOT NULL CHECK (level_inr_per_gram > 0),
    -- 1 while the level has not been reached; 0 once it has fired.
    armed              INTEGER NOT NULL DEFAULT 1 CHECK (armed IN (0, 1)),
    created_at         TEXT    NOT NULL,
    triggered_at       TEXT
);

-- Rules this schema encodes (the plan asked for each ambiguity stated once):
--
--   * Crossing is INCLUSIVE. "above" fires when price >= level; "below" fires
--     when price <= level. This is implemented in market/anomaly.ts and must
--     match this comment.
--   * A level already crossed when the target is created fires on the NEXT
--     evaluation, not during /alert itself. The reply says so.
--   * Duplicate /alert for the same chat + symbol + direction + level is the
--     same target: the unique index rejects a second row, and re-issuing it
--     re-arms an existing disarmed target instead of creating a duplicate.
--   * A fired target disarms (armed = 0) rather than being deleted, so /list
--     can show what has already happened.

CREATE UNIQUE INDEX IF NOT EXISTS idx_price_alerts_unique
    ON price_alerts (chat_id, symbol, direction, level_inr_per_gram);

-- Evaluation reads armed targets per symbol on every tick.
CREATE INDEX IF NOT EXISTS idx_price_alerts_armed
    ON price_alerts (armed, symbol);

-- Per-chat change threshold, in percent. NULL = inherit the global gate.
ALTER TABLE subscriptions ADD COLUMN threshold_pct REAL;
