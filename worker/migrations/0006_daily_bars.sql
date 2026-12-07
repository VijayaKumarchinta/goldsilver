-- One row per IST day per metal, derived from stored snapshots.
--
-- Why a separate table: a 1Y chart and the daily digest need a day-level open,
-- high, low and close. Aggregating 90 days of five-minute snapshots on every
-- request would be both slow and dependent on retention, and a partial day must
-- never be presented as a complete one.
--
-- Bars are rebuilt from snapshots by the daily trigger for the last week, so a
-- missed run repairs itself. The primary key makes that rebuild idempotent.
--
-- Rollback (documented, not automated):
--   DROP TABLE IF EXISTS daily_bars;

CREATE TABLE IF NOT EXISTS daily_bars (
    -- IST trading date, YYYY-MM-DD.
    bar_date             TEXT    NOT NULL,
    symbol               TEXT    NOT NULL CHECK (symbol IN ('XAU', 'XAG')),
    open_inr_per_gram    REAL    NOT NULL,
    high_inr_per_gram    REAL    NOT NULL,
    low_inr_per_gram     REAL    NOT NULL,
    close_inr_per_gram   REAL    NOT NULL,
    -- How many snapshots the bar was built from, so a thin day is visible
    -- instead of being trusted like a full one.
    samples              INTEGER NOT NULL,
    created_at           TEXT    NOT NULL,
    PRIMARY KEY (bar_date, symbol)
);

CREATE INDEX IF NOT EXISTS idx_daily_bars_date
    ON daily_bars (bar_date);
