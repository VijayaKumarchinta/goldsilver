import threading

import psycopg2
from psycopg2 import pool
from psycopg2.extensions import STATUS_READY

from app.config import Config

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
