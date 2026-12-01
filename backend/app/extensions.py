import logging
import threading

import psycopg2
from psycopg2 import pool
from psycopg2.extensions import STATUS_READY

from app.config import Config

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
log = logging.getLogger(__name__)

# One new TCP + auth session per request used to be the shape of every call.
# On a free-tier Postgres instance connections, not queries, are the scarce
# resource, so every caller borrows from this pool instead.
_POOL_MIN = 1
_POOL_MAX = 8

_pool = None
_pool_lock = threading.Lock()


def _new_connection():
    if not Config.DATABASE_URL:
        raise RuntimeError("DATABASE_URL is not configured")
    raw = psycopg2.connect(Config.DATABASE_URL)
    raw.autocommit = False
    # Applied once per physical session: pooled connections keep it.
    with raw.cursor() as cur:
        cur.execute("SET search_path TO goldbot, public")
    raw.commit()
    return raw


def run_migrations():
    """Run any pending database migrations on startup.

    This is a best-effort migration that updates the notification_jobs table
    from the old schema (event_type, scheduled_for, destination_id) to the
    new schema (chat_id, kind, slot_key, payload).
    """
    conn = None
    try:
        conn = get_db()
        cur = conn.cursor()

        # Check if notification_jobs has the old schema (no chat_id column)
        cur.execute("""
            SELECT column_name 
            FROM information_schema.columns 
            WHERE table_schema = 'goldbot' 
            AND table_name = 'notification_jobs'
            AND column_name = 'chat_id'
        """)
        has_chat_id = cur.fetchone() is not None

        if not has_chat_id:
            log.info("Running database migration for notification_jobs table...")
            migrate_notification_jobs_table(cur)
            conn.commit()
            log.info("Database migration complete.")
        else:
            log.info("notification_jobs table already has new schema, skipping migration.")

        cur.close()
    except Exception as e:
        log.warning("Database migration check failed: %s", e)
    finally:
        if conn is not None:
            conn.close()


class _SchemaConnectionPool(pool.ThreadedConnectionPool):
    """Pool whose new connections already resolve the ``goldbot`` schema.

    psycopg2 creates pooled connections lazily through ``_connect``; overriding
    it is the only place to run a session setting once per connection instead of
    on every borrow.
    """

    def _connect(self, key=None):
        raw = _new_connection()
        if key is not None:
            self._used[key] = raw
            self._rused[id(raw)] = key
        else:
            self._pool.append(raw)
        return raw


class _PooledConnection:
    """A connection that returns itself to the pool on ``close()``.

    Callers already use ``conn = get_db() ... finally: conn.close()``. Keeping
    that contract makes the pool an implementation detail instead of an edit to
    every repository.
    """

    def __init__(self, raw):
        object.__setattr__(self, "_raw", raw)
        object.__setattr__(self, "_released", False)

    def __getattr__(self, name):
        return getattr(object.__getattribute__(self, "_raw"), name)

    def __setattr__(self, name, value):
        if name.startswith("_"):
            object.__setattr__(self, name, value)
        else:
            setattr(object.__getattribute__(self, "_raw"), name, value)

    def close(self):
        raw = object.__getattribute__(self, "_raw")
        if object.__getattribute__(self, "_released"):
            return
        object.__setattr__(self, "_released", True)
        held = _get_pool()
        try:
            if not raw.closed:
                raw.rollback()
                raw.autocommit = False
        except Exception:
            # A connection that cannot be rolled back is unsafe to reuse.
            held.putconn(raw, close=True)
            return
        held.putconn(raw)


def _get_pool():
    global _pool
    if _pool is None:
        with _pool_lock:
            if _pool is None:
                _pool = _SchemaConnectionPool(
                    _POOL_MIN, _POOL_MAX, dsn=Config.DATABASE_URL
                )
    return _pool


def migrate_notification_jobs_table(cur):
    """Migrate notification_jobs from old schema to new schema.

    Old schema: id, event_type, scheduled_for, destination_id, status, 
                attempts, last_error, created_at, updated_at
    New schema: id, chat_id, snapshot_id, kind, slot_key, payload, status,
                attempts, last_error, created_at, updated_at, next_attempt_at,
                lease_until, sent_at
    """
    # Drop columns that don't exist in new schema
    cur.execute("""
        ALTER TABLE goldbot.notification_jobs
        DROP COLUMN IF EXISTS event_type,
        DROP COLUMN IF EXISTS scheduled_for,
        DROP COLUMN IF EXISTS destination_id
    """)
    log.info("Dropped old columns from notification_jobs")

    # Add new columns
    cur.execute("""
        ALTER TABLE goldbot.notification_jobs
        ADD COLUMN IF NOT EXISTS chat_id BIGINT,
        ADD COLUMN IF NOT EXISTS snapshot_id BIGINT REFERENCES goldbot.price_snapshots(id) ON DELETE CASCADE,
        ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'periodic',
        ADD COLUMN IF NOT EXISTS slot_key TEXT NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS payload JSONB NOT NULL DEFAULT '{}',
        ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ
    """)
    log.info("Added new columns to notification_jobs")

    # Create new indexes
    cur.execute("""
        CREATE INDEX IF NOT EXISTS idx_jobs_status_next 
            ON goldbot.notification_jobs (status, next_attempt_at)
    """)
    cur.execute("""
        CREATE INDEX IF NOT EXISTS idx_jobs_status 
            ON goldbot.notification_jobs (status) 
            WHERE status IN ('pending','sending')
    """)
    log.info("Created indexes on notification_jobs")


def get_db():
    """Borrow a pooled connection; ``close()`` returns it to the pool."""
    held = _get_pool()
    raw = held.getconn()
    if raw.closed or raw.status != STATUS_READY:
        # The server restarted or dropped an idle session; discard and retry.
        try:
            held.putconn(raw, close=True)
        except Exception:
            pass
        raw = held.getconn()
    return _PooledConnection(raw)


def close_pool():
    """Close every pooled connection (process shutdown and tests)."""
    global _pool
    if _pool is not None:
        _pool.closeall()
        _pool = None
