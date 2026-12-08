-- Simplify the cadence set: 10-minute updates are retired and the open/close
-- notices become the twice-daily messages.
--
-- SQLite cannot alter a CHECK constraint, so the table is rebuilt once. The
-- unused columns alert_z and threshold_pct are carried over rather than
-- dropped: dropping columns in D1 adds risk for no user benefit.

CREATE TABLE subscriptions_new (
    chat_id       INTEGER PRIMARY KEY REFERENCES chats(chat_id) ON DELETE CASCADE,
    metals        TEXT    NOT NULL DEFAULT '["gold","silver"]',
    cadence       TEXT    NOT NULL DEFAULT 'daily'
                  CHECK (cadence IN ('daily', 'hourly', 'alerts_only')),
    alert_z       REAL,
    enabled       INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    updated_at    TEXT    NOT NULL,
    threshold_pct REAL
);

INSERT INTO subscriptions_new (chat_id, metals, cadence, alert_z, enabled, updated_at, threshold_pct)
SELECT chat_id,
       metals,
       CASE cadence
         WHEN '10m' THEN 'hourly'
         WHEN 'open_close' THEN 'daily'
         ELSE cadence
       END,
       NULL,
       enabled,
       updated_at,
       NULL
  FROM subscriptions;

DROP TABLE subscriptions;
ALTER TABLE subscriptions_new RENAME TO subscriptions;

CREATE INDEX IF NOT EXISTS idx_subscriptions_cadence
    ON subscriptions (cadence, enabled);
