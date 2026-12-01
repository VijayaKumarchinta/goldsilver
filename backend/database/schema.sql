CREATE SCHEMA IF NOT EXISTS goldbot;
SET search_path TO goldbot;

CREATE TABLE IF NOT EXISTS price_snapshots (
    id              BIGSERIAL PRIMARY KEY,
    event_type      VARCHAR(50) NOT NULL,
    captured_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    base_currency   CHAR(3) NOT NULL DEFAULT 'USD',
    output_currency CHAR(3) NOT NULL DEFAULT 'INR',
    CONSTRAINT uq_snapshot_event_time UNIQUE (event_type, captured_at)
);

CREATE INDEX IF NOT EXISTS idx_snapshots_captured ON price_snapshots (captured_at DESC);

CREATE TABLE IF NOT EXISTS metal_prices (
    id                  BIGSERIAL PRIMARY KEY,
    snapshot_id         BIGINT NOT NULL REFERENCES price_snapshots(id) ON DELETE CASCADE,
    symbol              VARCHAR(3) NOT NULL,
    usd_per_oz          NUMERIC(18,6) NOT NULL,
    inr_per_gram        NUMERIC(18,4) NOT NULL,
    provider            VARCHAR(50) NOT NULL,
    provider_updated_at TIMESTAMPTZ NOT NULL,
    CONSTRAINT uq_metal_snapshot UNIQUE (snapshot_id, symbol),
    CONSTRAINT chk_metal_symbol CHECK (symbol IN ('XAU','XAG'))
);

CREATE TABLE IF NOT EXISTS fx_rates (
    id          BIGSERIAL PRIMARY KEY,
    snapshot_id BIGINT NOT NULL REFERENCES price_snapshots(id) ON DELETE CASCADE,
    base        CHAR(3) NOT NULL,
    quote       CHAR(3) NOT NULL,
    rate        NUMERIC(18,8) NOT NULL,
    provider    VARCHAR(50) NOT NULL,
    CONSTRAINT uq_fx_snapshot UNIQUE (snapshot_id, base, quote)
);

CREATE TABLE IF NOT EXISTS destinations (
    id          BIGSERIAL PRIMARY KEY,
    channel     VARCHAR(20) NOT NULL,
    identifier  VARCHAR(255) NOT NULL,
    label       VARCHAR(100),
    enabled     BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_destination UNIQUE (channel, identifier),
    CONSTRAINT chk_channel CHECK (channel IN ('telegram'))
);

CREATE TABLE IF NOT EXISTS notification_jobs (
    id             BIGSERIAL PRIMARY KEY,
    chat_id        BIGINT NOT NULL REFERENCES telegram_chats(chat_id),
    snapshot_id    BIGINT NOT NULL REFERENCES price_snapshots(id) ON DELETE CASCADE,
    kind           TEXT NOT NULL,          -- 'periodic' | 'open' | 'close' | 'alert' | 'reply'
    slot_key       TEXT NOT NULL,          -- e.g. '10m:2026-12-01T10:20+05:30'
    payload        JSONB NOT NULL,         -- text, parse_mode, snapshot_id
    status         TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','sending','sent','retry','failed','dead')),
    attempts       INT NOT NULL DEFAULT 0,
    last_error     TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    lease_until    TIMESTAMPTZ,
    sent_at        TIMESTAMPTZ,
    UNIQUE (chat_id, kind, slot_key)
);
CREATE INDEX IF NOT EXISTS idx_jobs_status_next ON notification_jobs (status, next_attempt_at);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON notification_jobs (status) WHERE status IN ('pending','sending');
CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_schedule_slot
    ON notification_jobs (event_type, scheduled_for, destination_id)
    WHERE scheduled_for IS NOT NULL;

CREATE TABLE IF NOT EXISTS telegram_chats (
    chat_id      BIGINT PRIMARY KEY,
    chat_type    TEXT NOT NULL CHECK (chat_type IN ('private','group','supergroup','channel')),
    username     TEXT,
    language     TEXT NOT NULL DEFAULT 'en',
    status       TEXT NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active','blocked','left')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS subscriptions (
    chat_id        BIGINT PRIMARY KEY REFERENCES telegram_chats(chat_id) ON DELETE CASCADE,
    metals         TEXT[] NOT NULL DEFAULT ARRAY['gold','silver']
                   CHECK (ARRAY_LENGTH(metals, 1) IS NOT NULL),
    cadence        TEXT NOT NULL DEFAULT 'hourly'
                   CHECK (cadence IN ('10m','hourly','open_close','alerts_only')),
    alert_z        REAL,
    quiet_start    TIME,
    quiet_end      TIME,
    enabled        BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_generations (
    id          BIGSERIAL PRIMARY KEY,
    slot_key    TEXT NOT NULL,
    purpose     TEXT NOT NULL CHECK (purpose IN ('commentary','qa','alert')),
    outcome     TEXT NOT NULL CHECK (outcome IN ('ai_sent','ai_fallback')),
    reason      TEXT,
    latency_ms  INT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
