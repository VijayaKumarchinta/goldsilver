-- Migration: notification_jobs from old schema to new schema
-- Run this once to update the existing table in production

-- Step 1: Check current schema state
-- The old table has: id, event_type, scheduled_for, destination_id, status, attempts, last_error, created_at, updated_at
-- The new table needs: id, chat_id, snapshot_id, kind, slot_key, payload, status, attempts, last_error, created_at, updated_at, next_attempt_at, lease_until, sent_at

-- Step 2: Drop columns that don't exist in new schema
ALTER TABLE goldbot.notification_jobs
    DROP COLUMN IF EXISTS event_type,
    DROP COLUMN IF EXISTS scheduled_for,
    DROP COLUMN IF EXISTS destination_id;

-- Step 3: Add new columns
ALTER TABLE goldbot.notification_jobs
    ADD COLUMN IF NOT EXISTS chat_id BIGINT,
    ADD COLUMN IF NOT EXISTS snapshot_id BIGINT REFERENCES goldbot.price_snapshots(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'periodic',
    ADD COLUMN IF NOT EXISTS slot_key TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS payload JSONB NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;

-- Step 4: Drop old unique constraint if it exists (on event_type, scheduled_for, destination_id)
-- Note: We can't easily drop a constraint without knowing its name, so we'll skip this
-- The new UNIQUE constraint will be: UNIQUE (chat_id, kind, slot_key)

-- Step 5: Create new indexes
CREATE INDEX IF NOT EXISTS idx_jobs_status_next ON goldbot.notification_jobs (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON goldbot.notification_jobs (status) WHERE status IN ('pending','sending');

-- Step 6: Add new unique constraint (will fail if duplicates exist, handle manually if needed)
-- UNCOMMENT ONLY AFTER VERIFYING NO DUPLICATES EXIST:
-- ALTER TABLE goldbot.notification_jobs 
--     ADD CONSTRAINT uq_notification_jobs_chat_kind_slot UNIQUE (chat_id, kind, slot_key);

-- Migration complete. Verify with:
-- SELECT column_name FROM information_schema.columns WHERE table_schema = 'goldbot' AND table_name = 'notification_jobs' ORDER BY ordinal_position;
