import logging
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from app.config import Config
from app.extensions import get_db
from app.messaging.telegram import TelegramSender
from app.repositories.destinations import list_enabled
from app.services.message_formatter import (
    format_price_message,
    message_safe_snapshot,
)
from psycopg2.extras import RealDictCursor

log = logging.getLogger(__name__)

MAX_ATTEMPTS = 3
BACKOFF_SECONDS = [30, 120, 480]
# A job claimed by a process that then died is retried after this lease, so a
# crash cannot strand a delivery and cannot loop it forever either: the attempt
# was counted at claim time.
SEND_LEASE_SECONDS = 300

SENDERS = {"telegram": TelegramSender}

_hourly_schema_ready = False


def _redact_detail(detail) -> str:
    """Strip the bot token from any error text before it reaches the DB.

    Senders redact their own errors, but this keeps the guarantee in one place
    so a future sender cannot leak the token into ``last_error``.
    """
    text = "" if detail is None else str(detail)
    token = Config.TELEGRAM_BOT_TOKEN
    if token:
        text = text.replace(token, "[redacted]")
    return text


def create_sender(channel: str = "telegram"):
    """Sender for a destination channel, or ``None`` when it is unsupported."""
    sender_cls = SENDERS.get((channel or "").strip().lower())
    return sender_cls() if sender_cls else None


def ensure_hourly_notification_schema():
    global _hourly_schema_ready
    if _hourly_schema_ready:
        return

    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("""
            ALTER TABLE goldbot.notification_jobs
              ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ,
              ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
              ADD COLUMN IF NOT EXISTS sending_since TIMESTAMPTZ
            """)
        cur.execute("""
            CREATE UNIQUE INDEX IF NOT EXISTS idx_notification_schedule_slot
            ON goldbot.notification_jobs (event_type, scheduled_for, destination_id)
            WHERE scheduled_for IS NOT NULL
            """)
        conn.commit()
        _hourly_schema_ready = True
    finally:
        conn.close()


def get_notification_status() -> dict:
    ensure_hourly_notification_schema()
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute("""
            SELECT
                MAX(j.updated_at) FILTER (WHERE j.status = 'sent') AS last_sent_at,
                MAX(j.updated_at) FILTER (
                    WHERE j.status = 'sent'
                      AND j.event_type IN ('periodic_update', 'hourly_update', 'hourly')
                ) AS last_periodic_sent_at,
                MAX(COALESCE(j.scheduled_for, j.updated_at)) FILTER (
                    WHERE j.event_type IN ('periodic_update', 'hourly_update', 'hourly')
                ) AS last_periodic_attempt_at
            FROM goldbot.notification_jobs j
            JOIN goldbot.destinations d ON d.id = j.destination_id
            WHERE d.enabled = TRUE
            """)
        # An aggregate query always returns a row, but guard anyway: an empty
        # or unexpectedly shaped result must not raise TypeError here.
        status_row = cur.fetchone()
        status = (
            dict(status_row)
            if status_row
            else {
                "last_sent_at": None,
                "last_periodic_sent_at": None,
                "last_periodic_attempt_at": None,
            }
        )
        # Ignore disabled destinations so a pending job for a previous chat ID
        # cannot block periodic sends to the currently configured chat.
        cur.execute("""
            SELECT j.status
            FROM goldbot.notification_jobs j
            JOIN goldbot.destinations d ON d.id = j.destination_id
            WHERE d.enabled = TRUE
              AND j.event_type IN ('periodic_update', 'hourly_update', 'hourly')
            ORDER BY COALESCE(j.scheduled_for, j.updated_at) DESC, j.id DESC
            LIMIT 1
            """)
        latest_periodic = cur.fetchone()
        status["last_periodic_status"] = (
            latest_periodic["status"] if latest_periodic else None
        )

        interval = timedelta(minutes=Config.UPDATE_INTERVAL_MINUTES)
        now = datetime.now(timezone.utc)
        baseline = max(
            (
                value
                for value in (
                    status["last_sent_at"],
                    status["last_periodic_attempt_at"],
                )
                if value is not None
            ),
            default=None,
        )
        if baseline is None or now >= baseline + interval:
            status["next_send_at"] = _next_cron_slot_ist(now)
        else:
            status["next_send_at"] = _next_cron_slot_ist(baseline + interval)
        status["interval_minutes"] = Config.UPDATE_INTERVAL_MINUTES
        return status
    finally:
        conn.close()


def _next_cron_slot_ist(moment: datetime) -> datetime:
    """Next IST delivery slot, so 'Next send' matches the Telegram cadence.

    The apscheduler cron for the periodic_update job runs in IST, but the value
    the UI reads is a UTC instant, so it is never a stale timestamp the
    dashboard shows as already past.
    """
    moment = moment.astimezone(ZoneInfo("Asia/Kolkata")).replace(
        second=0, microsecond=0
    )
    step = Config.UPDATE_INTERVAL_MINUTES
    remainder = moment.minute % step
    if remainder:
        moment += timedelta(minutes=step - remainder)
    return moment.astimezone(timezone.utc)


def has_scheduled_slot(scheduled_for: datetime) -> bool:
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT EXISTS (
                SELECT 1
                FROM goldbot.notification_jobs
                WHERE event_type = 'periodic_update'
                  AND scheduled_for = %s
            )
            """,
            (scheduled_for,),
        )
        return cur.fetchone()[0]
    finally:
        conn.close()


def create_jobs(
    snapshot_id: int,
    event_type: str,
    scheduled_for: datetime | None = None,
) -> int:
    ensure_hourly_notification_schema()
    destinations = list_enabled()
    if not destinations:
        return 0
    conn = get_db()
    created = 0
    try:
        cur = conn.cursor()
        for d in destinations:
            cur.execute(
                """
                INSERT INTO notification_jobs
                    (snapshot_id, destination_id, event_type, status, scheduled_for)
                VALUES (%s, %s, %s, 'pending', %s)
                ON CONFLICT DO NOTHING
                """,
                (snapshot_id, d["id"], event_type, scheduled_for),
            )
            created += cur.rowcount
        conn.commit()
        return created
    finally:
        conn.close()


def _retry_delay(new_attempts: int, retry_after) -> int:
    """Delay before the next attempt, honouring Telegram's ``retry_after``.

    Telegram asks for a specific wait on 429; the fixed backoff ignores that and
    can either hammer the API too early or wait eight minutes when two seconds
    were requested.
    """
    if retry_after is not None:
        try:
            return max(5, min(int(retry_after), 3600))
        except (TypeError, ValueError):
            pass
    index = min(new_attempts, len(BACKOFF_SECONDS)) - 1
    return BACKOFF_SECONDS[index]


def _finish_job(
    cur,
    job_id: int,
    new_attempts: int,
    outcome: dict,
    results: dict,
) -> None:
    """Apply the outcome of one delivery attempt to the job row and counters.

    Three outcomes exist: the message was accepted (``ok``), the job exhausted
    its retry budget, or a backoff slot still remains. Returned values are
    appended to ``results`` in place.
    """
    detail = _redact_detail(outcome.get("detail"))
    if outcome.get("ok"):
        cur.execute(
            """
            UPDATE notification_jobs
            SET status = 'sent', attempts = %s, last_error = NULL,
                sending_since = NULL, updated_at = NOW()
            WHERE id = %s
            """,
            (new_attempts, job_id),
        )
        results["sent"] += 1
        return

    if new_attempts >= MAX_ATTEMPTS:
        cur.execute(
            """
            UPDATE notification_jobs
            SET status = 'failed', attempts = %s, last_error = %s,
                sending_since = NULL, updated_at = NOW()
            WHERE id = %s
            """,
            (new_attempts, detail, job_id),
        )
        results["exhausted"] += 1
        return

    delay = _retry_delay(new_attempts, outcome.get("retry_after"))
    next_at = datetime.now(timezone.utc) + timedelta(seconds=delay)
    cur.execute(
        """
        UPDATE notification_jobs
        SET status = 'pending', attempts = %s, last_error = %s,
            next_attempt_at = %s, sending_since = NULL, updated_at = NOW()
        WHERE id = %s
        """,
        (new_attempts, detail, next_at, job_id),
    )
    results["retry_scheduled"] += 1


def _fail_job(cur, job_id: int, detail: str, results: dict) -> None:
    """Mark a job terminally failed for a problem a retry cannot fix.

    ``attempts`` is pinned to ``MAX_ATTEMPTS`` so the dispatcher's
    ``attempts < MAX_ATTEMPTS`` filter never picks the row up again.
    """
    cur.execute(
        """
        UPDATE notification_jobs
        SET status = 'failed', attempts = %s, last_error = %s,
            sending_since = NULL, updated_at = NOW()
        WHERE id = %s
        """,
        (MAX_ATTEMPTS, _redact_detail(detail), job_id),
    )
    results["failed"] += 1


def _load_snapshot(cur, snapshot_id: int) -> dict:
    cur.execute(
        """
        SELECT s.captured_at, s.base_currency, s.output_currency,
               (SELECT jsonb_object_agg(
                   symbol,
                   jsonb_build_object(
                       'usd_per_oz', usd_per_oz,
                       'inr_per_gram', inr_per_gram,
                       'updated_at', provider_updated_at,
                       'source', provider
                   )
               ) FROM metal_prices WHERE snapshot_id = s.id) AS metals,
               (SELECT jsonb_object_agg(base || '_' || quote, rate)
                FROM fx_rates WHERE snapshot_id = s.id) AS fx,
               (SELECT provider
                FROM fx_rates
                WHERE snapshot_id = s.id AND base = 'USD' AND quote = 'INR'
                LIMIT 1) AS fx_source
        FROM price_snapshots s
        WHERE s.id = %s
        """,
        (snapshot_id,),
    )
    row = cur.fetchone()
    if row is None:
        raise ValueError(f"snapshot {snapshot_id} not found")
    metals = row["metals"] or {}
    return {
        "captured_at": row["captured_at"].isoformat(),
        "base_currency": row["base_currency"],
        "output_currency": row["output_currency"],
        "metals": {
            k: {
                **v,
                "usd_per_oz": str(v["usd_per_oz"]),
                "inr_per_gram": str(v["inr_per_gram"]),
                "updated_at": v["updated_at"],
            }
            for k, v in metals.items()
        },
        "fx": {k: str(v) for k, v in (row["fx"] or {}).items()},
        "fx_source": row["fx_source"],
    }


def _attempt_job(cur, job: dict, sender, results: dict) -> None:
    """Run one delivery attempt. Data-shape failures are terminal."""
    # destination_id is the local destinations row id; Telegram needs the chat
    # identifier stored alongside it.
    identifier = job.get("identifier")
    if not identifier:
        _fail_job(cur, job["id"], "destination identifier missing", results)
        return

    snap = _load_snapshot(cur, job["snapshot_id"])
    if not message_safe_snapshot(snap):
        _fail_job(cur, job["id"], "snapshot incomplete for notification", results)
        return

    try:
        text = format_price_message(snap, job["event_type"])
    except Exception as exc:
        _fail_job(
            cur,
            job["id"],
            f"message_format_error: {type(exc).__name__}: {exc}",
            results,
        )
        return

    try:
        outcome = sender.send(identifier, text)
    except Exception as exc:
        outcome = {
            "ok": False,
            "detail": f"sender_error: {type(exc).__name__}: {exc}",
        }
    if not isinstance(outcome, dict):
        outcome = {"ok": False, "detail": "sender returned an invalid outcome"}
    _finish_job(cur, job["id"], job["attempts"], outcome, results)


def _claim_jobs(conn, limit: int) -> list[dict]:
    """Take ownership of due jobs in one short transaction.

    Sending inside the selection transaction held row locks (and a slow HTTP
    call) for the whole batch. The attempt is counted here, so a process that
    dies mid-send cannot retry forever; a ``sending`` row whose lease expired is
    reclaimed instead of being stuck.
    """
    cur = conn.cursor(cursor_factory=RealDictCursor)
    cur.execute(
        """
        SELECT j.id, j.event_type, j.snapshot_id, j.attempts,
               d.channel, d.identifier
        FROM notification_jobs j
        JOIN destinations d ON d.id = j.destination_id
        WHERE d.enabled = TRUE
          AND j.attempts < %s
          AND j.next_attempt_at <= NOW()
          AND (
                j.status IN ('pending', 'failed')
             OR (j.status = 'sending'
                 AND (j.sending_since IS NULL
                      OR j.sending_since < NOW() - (%s * INTERVAL '1 second')))
          )
        ORDER BY j.id
        LIMIT %s
        FOR UPDATE OF j SKIP LOCKED
        """,
        (MAX_ATTEMPTS, SEND_LEASE_SECONDS, limit),
    )
    jobs = cur.fetchall()
    if not jobs:
        return []

    cur.execute(
        """
        UPDATE notification_jobs
        SET status = 'sending', attempts = attempts + 1,
            sending_since = NOW(), updated_at = NOW()
        WHERE id = ANY(%s)
        RETURNING id, attempts
        """,
        ([job["id"] for job in jobs],),
    )
    claimed = {row["id"]: row["attempts"] for row in cur.fetchall()}
    return [
        {**job, "attempts": claimed.get(job["id"], job["attempts"])} for job in jobs
    ]


def _fail_claimed(job_id: int, detail: str, results: dict) -> None:
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        _fail_job(cur, job_id, detail, results)
        conn.commit()
    except Exception:
        conn.rollback()
        log.exception("Could not mark notification job %s as failed", job_id)
    finally:
        conn.close()


def _process_job(job: dict, sender, results: dict) -> None:
    """Deliver one claimed job in its own transaction."""
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        _attempt_job(cur, job, sender, results)
        conn.commit()
    except Exception as exc:
        # One bad job must not abort the batch.
        log.exception("Notification job %s failed unexpectedly: %s", job["id"], exc)
        try:
            conn.rollback()
            cur = conn.cursor(cursor_factory=RealDictCursor)
            _fail_job(
                cur,
                job["id"],
                f"unexpected_error: {type(exc).__name__}: {exc}",
                results,
            )
            conn.commit()
        except Exception:
            log.exception("Could not mark notification job %s as failed", job["id"])
            try:
                conn.rollback()
            except Exception:
                pass
    finally:
        conn.close()


def dispatch_pending(sender: TelegramSender | None = None, limit: int = 20) -> dict:
    """Deliver due jobs. ``sender`` overrides the per-channel sender (tests)."""
    ensure_hourly_notification_schema()
    results = {"sent": 0, "failed": 0, "retry_scheduled": 0, "exhausted": 0}

    conn = get_db()
    try:
        jobs = _claim_jobs(conn, limit)
        conn.commit()
    finally:
        conn.close()

    for job in jobs:
        job_sender = sender or create_sender(job.get("channel"))
        if job_sender is None:
            _fail_claimed(
                job["id"],
                f"unsupported channel: {job.get('channel')}",
                results,
            )
            continue
        _process_job(job, job_sender, results)

    return results


def _is_market_live(snapshot: dict) -> bool:
    """True when the global spot market is open for trading.

    The dashboard and the Telegram indicator both treat 'live' as 'a live quote
    during market hours'. A cached snapshot at a closed hour should not be
    called live, and open/close/weekly messages must not be sent when the market
    is actually closed.
    """
    return bool(snapshot.get("market_open"))
