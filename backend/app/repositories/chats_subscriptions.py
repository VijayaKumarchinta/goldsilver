"""Chat and subscription repositories for multi-user Telegram bot."""

from psycopg2.extras import RealDictCursor

from app.extensions import get_db


def upsert_chat(chat_id: int, chat_type: str, username: str | None, language: str = "en") -> dict:
    """Create or update a Telegram chat record.

    Returns the chat row as a dict.
    """
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute(
            """
            INSERT INTO telegram_chats (chat_id, chat_type, username, language)
            VALUES (%s, %s, %s, %s)
            ON CONFLICT (chat_id) DO UPDATE SET
                chat_type = EXCLUDED.chat_type,
                username = EXCLUDED.username,
                language = EXCLUDED.language,
                last_seen_at = NOW()
            RETURNING chat_id, chat_type, username, language, status, created_at, last_seen_at
            """,
            (chat_id, chat_type, username, language),
        )
        row = cur.fetchone()
        conn.commit()
        return dict(row)
    finally:
        conn.close()


def get_chat(chat_id: int) -> dict | None:
    """Get a chat by ID, or None if not found."""
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute(
            """
            SELECT chat_id, chat_type, username, language, status, created_at, last_seen_at
            FROM telegram_chats
            WHERE chat_id = %s
            """,
            (chat_id,),
        )
        row = cur.fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def set_chat_status(chat_id: int, status: str) -> bool:
    """Set a chat's status (active, blocked, left).

    Returns True if a row was updated.
    """
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            UPDATE telegram_chats
            SET status = %s, last_seen_at = NOW()
            WHERE chat_id = %s
            """,
            (status, chat_id),
        )
        changed = cur.rowcount
        conn.commit()
        return changed > 0
    finally:
        conn.close()


def upsert_subscription(
    chat_id: int,
    metals: list[str],
    cadence: str,
    alert_z: float | None = None,
    quiet_start: str | None = None,
    quiet_end: str | None = None,
    enabled: bool = True,
) -> dict:
    """Create or update a subscription for a chat.

    Returns the subscription row as a dict.
    """
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute(
            """
            INSERT INTO subscriptions (chat_id, metals, cadence, alert_z, quiet_start, quiet_end, enabled)
            VALUES (%s, %s, %s, %s, %s, %s, %s)
            ON CONFLICT (chat_id) DO UPDATE SET
                metals = EXCLUDED.metals,
                cadence = EXCLUDED.cadence,
                alert_z = EXCLUDED.alert_z,
                quiet_start = EXCLUDED.quiet_start,
                quiet_end = EXCLUDED.quiet_end,
                enabled = EXCLUDED.enabled,
                updated_at = NOW()
            RETURNING chat_id, metals, cadence, alert_z, quiet_start, quiet_end, enabled, updated_at
            """,
            (chat_id, metals, cadence, alert_z, quiet_start, quiet_end, enabled),
        )
        row = cur.fetchone()
        conn.commit()
        return dict(row)
    finally:
        conn.close()


def get_subscription(chat_id: int) -> dict | None:
    """Get a subscription by chat_id, or None if not found."""
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute(
            """
            SELECT chat_id, metals, cadence, alert_z, quiet_start, quiet_end, enabled, updated_at
            FROM subscriptions
            WHERE chat_id = %s
            """,
            (chat_id,),
        )
        row = cur.fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def list_enabled_subscriptions_for_cadence(cadence: str) -> list[dict]:
    """List all enabled subscriptions for a given cadence.

    Used by fan-out to find who should receive a periodic update.
    """
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute(
            """
            SELECT s.chat_id, s.metals, s.cadence, s.alert_z, s.enabled, c.chat_type, c.username
            FROM subscriptions s
            JOIN telegram_chats c ON c.chat_id = s.chat_id
            WHERE s.enabled = TRUE
              AND s.cadence = %s
              AND c.status = 'active'
            ORDER BY s.chat_id
            """,
            (cadence,),
        )
        return [dict(r) for r in cur.fetchall()]
    finally:
        conn.close()


def list_all_subscriptions() -> list[dict]:
    """List all subscriptions for admin stats."""
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute(
            """
            SELECT s.chat_id, s.metals, s.cadence, s.alert_z, s.enabled, s.updated_at,
                   c.chat_type, c.username, c.status as chat_status
            FROM subscriptions s
            JOIN telegram_chats c ON c.chat_id = s.chat_id
            ORDER BY s.chat_id
            """
        )
        return [dict(r) for r in cur.fetchall()]
    finally:
        conn.close()


def count_subscriptions_by_cadence() -> dict:
    """Count subscriptions grouped by cadence."""
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute(
            """
            SELECT cadence, COUNT(*) as count
            FROM subscriptions
            WHERE enabled = TRUE
            GROUP BY cadence
            """
        )
        return {row["cadence"]: row["count"] for row in cur.fetchall()}
    finally:
        conn.close()
