"""Notification jobs repository for the multi-user delivery queue."""

import json

from datetime import datetime, timezone

from psycopg2.extras import RealDictCursor, Json

from app.extensions import get_db


MAX_ATTEMPTS = 3
SEND_LEASE_SECONDS = 300


def create_job(
    chat_id: int,
    snapshot_id: int,
    kind: str,
    slot_key: str,
    payload: dict,
) -> int | None:
    """Insert a notification job, returning its ID.

    Uses ON CONFLICT DO NOTHING so a slot cannot be enqueued twice
    for the same chat.
    """
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute(
            """
            INSERT INTO notification_jobs (chat_id, snapshot_id, kind, slot_key, payload, status)
            VALUES (%s, %s, %s, %s, %s, 'pending')
            ON CONFLICT (chat_id, kind, slot_key) DO NOTHING
            RETURNING id
            """,
            (chat_id, snapshot_id, kind, slot_key, Json(payload),),
        )
        row = cur.fetchone()
        conn.commit()
        return row["id"] if row else None
    finally:
        conn.close()


def create_jobs_for_chat(
    chat_id: int,
    snapshot_id: int,
    kind: str,
    slot_key: str,
    payload: dict,
) -> bool:
    """Create a job for a chat if it doesn't already exist.

    Returns True if created, False if already exists.
    """
    job_id = create_job(chat_id, snapshot_id, kind, slot_key, payload)
    return job_id is not None


def claim_jobs(limit: int = 25) -> list[dict]:
    """Claim due jobs with SKIP LOCKED.

    Returns list of job dicts that are now in 'sending' status.
    """
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        now = datetime.now(timezone.utc)

        # First, reclaim stuck sending jobs past their lease
        cur.execute(
            """
            UPDATE notification_jobs
            SET status = 'pending', lease_until = NULL
            WHERE status = 'sending'
              AND lease_until IS NOT NULL
              AND lease_until < %s
            """,
            (now,),
        )
        conn.commit()

        # Claim due jobs
        cur.execute(
            """
            UPDATE notification_jobs
            SET status = 'sending', lease_until = NOW() + INTERVAL '5 minutes', attempts = attempts + 1
            WHERE id IN (
                SELECT id FROM notification_jobs
                WHERE status IN ('pending', 'retry')
                  AND next_attempt_at <= NOW()
                ORDER BY next_attempt_at
                LIMIT %s
                FOR UPDATE SKIP LOCKED
            )
            RETURNING *
            """,
            (limit,),
        )
        jobs = [dict(row) for row in cur.fetchall()]
        conn.commit()
        return jobs
    finally:
        conn.close()


def finish_job(
    job_id: int,
    success: bool,
    error: str | None = None,
    retry_after: int | None = None,
) -> dict:
    """Mark a job as sent, failed, or retry.

    Returns the new status.
    """
    conn = get_db()
    try:
        cur = conn.cursor()

        if success:
            cur.execute(
                """
                UPDATE notification_jobs
                SET status = 'sent', attempts = attempts,
                    last_error = NULL, lease_until = NULL, sent_at = NOW(), updated_at = NOW()
                WHERE id = %s
                """,
                (job_id,),
            )
            status = "sent"
        elif retry_after is not None:
            next_at = datetime.now(timezone.utc) + __import__("datetime").timedelta(seconds=retry_after)
            cur.execute(
                """
                UPDATE notification_jobs
                SET status = 'retry', attempts = attempts + 1,
                    last_error = %s, lease_until = NULL, next_attempt_at = %s, updated_at = NOW()
                WHERE id = %s
                """,
                (error, next_at, job_id),
            )
            status = "retry"
        elif _get_attempts(cur, job_id) >= MAX_ATTEMPTS:
            cur.execute(
                """
                UPDATE notification_jobs
                SET status = 'failed', attempts = attempts + 1,
                    last_error = %s, lease_until = NULL, updated_at = NOW()
                WHERE id = %s
                """,
                (error, job_id),
            )
            status = "failed"
        else:
            delay = _backoff_delay(_get_attempts(cur, job_id))
            next_at = datetime.now(timezone.utc) + __import__("datetime").timedelta(seconds=delay)
            cur.execute(
                """
                UPDATE notification_jobs
                SET status = 'retry', attempts = attempts + 1,
                    last_error = %s, lease_until = NULL, next_attempt_at = %s, updated_at = NOW()
                WHERE id = %s
                """,
                (error, next_at, job_id),
            )
            status = "retry"

        conn.commit()
        return {"status": status, "job_id": job_id}
    finally:
        conn.close()


def _get_attempts(cur, job_id: int) -> int:
    cur.execute("SELECT attempts FROM notification_jobs WHERE id = %s", (job_id,))
    row = cur.fetchone()
    return row[0] if row else 0


def _backoff_delay(attempts: int) -> int:
    """Simple exponential backoff: 30s, 120s, 480s."""
    delays = [30, 120, 480]
    return delays[min(attempts, len(delays)) - 1]


def mark_dead(job_id: int, error: str) -> None:
    """Mark a job as dead (e.g., user blocked bot, chat not found).

    Dead jobs are not retried.
    """
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            UPDATE notification_jobs
            SET status = 'dead', attempts = attempts,
                last_error = %s, lease_until = NULL, updated_at = NOW()
            WHERE id = %s
            """,
            (error, job_id),
        )
        conn.commit()
    finally:
        conn.close()


def get_job(job_id: int) -> dict | None:
    """Get a single job by ID."""
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute("SELECT * FROM notification_jobs WHERE id = %s", (job_id,))
        row = cur.fetchone()
        return dict(row) if row else None
    finally:
        conn.close()


def get_pending_count() -> int:
    """Count pending/retry jobs."""
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT COUNT(*) FROM notification_jobs WHERE status IN ('pending', 'retry')"
        )
        return cur.fetchone()[0]
    finally:
        conn.close()


def get_recent_jobs(limit: int = 50) -> list[dict]:
    """Get recent jobs for admin display."""
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute(
            """
            SELECT j.id, j.kind, j.status, j.attempts, j.last_error,
                   j.created_at, j.updated_at, j.sent_at, j.slot_key,
                   c.username, c.chat_type
            FROM notification_jobs j
            JOIN telegram_chats c ON c.chat_id = j.chat_id
            ORDER BY j.id DESC
            LIMIT %s
            """,
            (limit,),
        )
        return [dict(row) for row in cur.fetchall()]
    finally:
        conn.close()


def cleanup_old_jobs(age_days: int = 14) -> int:
    """Delete old jobs beyond retention period.

    Returns count of deleted rows.
    """
    conn = get_db()
    try:
        cur = conn.cursor()
        cutoff = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
        from datetime import timedelta
        cutoff -= timedelta(days=age_days)
        cur.execute(
            "DELETE FROM notification_jobs WHERE created_at < %s AND status IN ('sent', 'failed', 'dead')",
            (cutoff,),
        )
        deleted = cur.rowcount
        conn.commit()
        return deleted
    finally:
        conn.close()
