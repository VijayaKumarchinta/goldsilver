-- Schema for the Cloudflare Workers port (D1 / SQLite).
--
-- Two differences from the Postgres schema they replace, both deliberate:
--   * every timestamp is ISO-8601 UTC text, so lexical order is time order and
--     no timezone conversion happens inside SQL;
--   * tables are created parents-first. The Postgres file declared
--     notification_jobs before telegram_chats, which fails on a fresh database.
--
-- All timestamps are written as new Date().toISOString() by the Worker, which
-- is the only form SQLite must compare.

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------- chats/subscriptions

CREATE TABLE IF NOT EXISTS chats (
    chat_id      INTEGER PRIMARY KEY,
    chat_type    TEXT    NOT NULL DEFAULT 'private'
                 CHECK (chat_type IN ('private', 'group', 'supergroup', 'channel')),
    username     TEXT,
    language     TEXT    NOT NULL DEFAULT 'en',
    status       TEXT    NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active', 'blocked', 'left')),
    created_at   TEXT    NOT NULL,
    last_seen_at TEXT
);

CREATE TABLE IF NOT EXISTS subscriptions (
    chat_id    INTEGER PRIMARY KEY REFERENCES chats(chat_id) ON DELETE CASCADE,
    metals     TEXT    NOT NULL DEFAULT '["gold","silver"]',
    cadence    TEXT    NOT NULL DEFAULT 'hourly'
               CHECK (cadence IN ('10m', 'hourly', 'open_close', 'alerts_only')),
    alert_z    REAL,
    enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    updated_at TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_cadence
    ON subscriptions (cadence, enabled);

-- ---------------------------------------------------------------- market data

CREATE TABLE IF NOT EXISTS snapshots (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type      TEXT NOT NULL,
    captured_at     TEXT NOT NULL,
    base_currency   TEXT NOT NULL DEFAULT 'USD',
    output_currency TEXT NOT NULL DEFAULT 'INR',
    UNIQUE (event_type, captured_at)
);

CREATE INDEX IF NOT EXISTS idx_snapshots_captured ON snapshots (captured_at DESC);

CREATE TABLE IF NOT EXISTS metal_prices (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_id         INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
    symbol              TEXT    NOT NULL CHECK (symbol IN ('XAU', 'XAG')),
    usd_per_oz          REAL    NOT NULL,
    inr_per_gram        REAL    NOT NULL,
    provider            TEXT    NOT NULL,
    provider_updated_at TEXT    NOT NULL,
    UNIQUE (snapshot_id, symbol)
);

CREATE INDEX IF NOT EXISTS idx_metal_prices_symbol
    ON metal_prices (symbol, snapshot_id);

CREATE TABLE IF NOT EXISTS fx_rates (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
    base        TEXT    NOT NULL,
    quote       TEXT    NOT NULL,
    rate        REAL    NOT NULL,
    provider    TEXT    NOT NULL,
    UNIQUE (snapshot_id, base, quote)
);

-- One row holding the newest accepted quote. The tick rewrites it every
-- minute, so the table stays a single row while history lives in snapshots.
CREATE TABLE IF NOT EXISTS live_quote (
    id                 INTEGER PRIMARY KEY CHECK (id = 1),
    captured_at        TEXT    NOT NULL,
    gold_usd_per_oz    REAL    NOT NULL,
    gold_inr_per_gram  REAL    NOT NULL,
    silver_usd_per_oz  REAL    NOT NULL,
    silver_inr_per_gram REAL   NOT NULL,
    fx_rate            REAL    NOT NULL,
    provider           TEXT    NOT NULL,
    last_success_at    TEXT    NOT NULL
);

-- ---------------------------------------------------------------- delivery queue

CREATE TABLE IF NOT EXISTS jobs (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id         INTEGER NOT NULL REFERENCES chats(chat_id) ON DELETE CASCADE,
    snapshot_id     INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
    kind            TEXT    NOT NULL,
    slot_key        TEXT    NOT NULL,
    payload         TEXT    NOT NULL DEFAULT '{}',
    status          TEXT    NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'sending', 'sent', 'retry', 'failed', 'dead')),
    attempts        INTEGER NOT NULL DEFAULT 0,
    last_error      TEXT,
    next_attempt_at TEXT    NOT NULL,
    lease_until     TEXT,
    sent_at         TEXT,
    created_at      TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL,
    -- The one guarantee that keeps a slot from being sent twice.
    UNIQUE (chat_id, kind, slot_key)
);

CREATE INDEX IF NOT EXISTS idx_jobs_due ON jobs (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs (created_at DESC);

-- Slot ledger: the primary key itself is the idempotency check. Whichever
-- invocation inserts a slot key first owns that slot, even with no subscribers.
CREATE TABLE IF NOT EXISTS slots (
    slot_key   TEXT PRIMARY KEY,
    created_at TEXT NOT NULL
);

-- Telegram retries updates after a timeout. Remembering the update id keeps a
-- redelivered command from being answered twice.
CREATE TABLE IF NOT EXISTS telegram_updates (
    update_id INTEGER PRIMARY KEY,
    seen_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_generations (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    slot_key   TEXT NOT NULL,
    purpose    TEXT NOT NULL CHECK (purpose IN ('commentary', 'qa', 'alert')),
    outcome    TEXT NOT NULL CHECK (outcome IN ('ai_sent', 'ai_fallback')),
    reason     TEXT,
    latency_ms INTEGER,
    created_at TEXT NOT NULL
);
