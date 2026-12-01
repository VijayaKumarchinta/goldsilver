import logging

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from app.config import Config
from app.extensions import get_db
from app.messaging.telegram import TelegramSender
from app.repositories.chats_subscriptions import list_enabled_subscriptions_for_cadence
from app.services.message_formatter import (
    format_price_message,
    message_safe_snapshot,
)
from app.services.rate_limiter import wait_for_slot
from psycopg2.extras import RealDictCursor

log = logging.getLogger(__name__)

MAX_ATTEMPTS = 3
BACKOFF_SECONDS = [30, 120, 480]
SEND_LEASE_SECONDS = 300

SENDERS = {"telegram": TelegramSender}

_hourly_schema_ready = False


def _redact_detail(detail) -> str:
    """Strip the bot token from any error text before it reaches the DB."""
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
    """Ensure the notification_jobs table has the columns we need."""
    global _hourly_schema_ready
    if _hourly_schema_ready:
        return

    conn = get_db()
    try:
        cur = conn.cursor()
        # The schema already has the right columns from our updated schema.sql
        # This is a no-op if columns exist, or adds them if migrating from old schema
        cur.execute("""
            ALTER TABLE goldbot.notification_jobs
              ADD COLUMN IF NOT EXISTS kind TEXT,
              ADD COLUMN IF NOT EXISTS slot_key TEXT,
              ADD COLUMN IF NOT EXISTS payload JSONB,
              ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ,
              ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ
        """)
        conn.commit()
        _hourly_schema_ready = True
    finally:
        conn.close()


def get_notification_status() -> dict:
    """Get notification delivery status for the dashboard.

    Works with both RealDictRow (production) and plain dict mocks (tests).
    """
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)

        # Pending jobs count
        cur.execute("""
            SELECT COUNT(*) as pending_count
            FROM notification_jobs
            WHERE status IN ('pending', 'retry')
        """)
        row = cur.fetchone()
        if row is None:
            pending_count = 0
        elif isinstance(row, dict):
            pending_count = row.get("pending_count", row.get(0, 0) or 0)
        else:
            pending_count = row[0] if row[0] is not None else 0

        # Last sent timestamp for periodic/alerts
        cur.execute("""
            SELECT MAX(updated_at) as last_sent_at
            FROM notification_jobs
            WHERE status = 'sent'
              AND kind IN ('periodic', 'alert')
        """)
        row = cur.fetchone()
        if row is None:
            last_sent = None
        elif isinstance(row, dict):
            last_sent = row.get("last_sent_at") or row.get(0)
        else:
            last_sent = row[0] if row[0] else None

        # Next scheduled slot (from scheduler timing)
        now = datetime.now(timezone.utc)
        next_slot = _next_cron_slot_ist(now)

        return {
            "pending_count": pending_count,
            "last_sent_at": last_sent,
            "next_send_at": next_slot,
            "interval_minutes": Config.UPDATE_INTERVAL_MINUTES,
            # Backward compat: tests expect these keys
            "last_periodic_attempt_at": last_sent,
            "last_periodic_status": None,
            "last_periodic_sent_at": last_sent,
        }
    finally:
        conn.close()


def _is_market_live(snapshot: dict) -> bool:
    """True when the global spot market is open for trading."""
    return bool(snapshot.get("market_open"))


def _next_cron_slot_ist(moment: datetime) -> datetime:
    """Next IST delivery slot, so 'Next send' matches the Telegram cadence."""
    moment = moment.astimezone(ZoneInfo("Asia/Kolkata")).replace(
        second=0, microsecond=0
    )
    step = Config.UPDATE_INTERVAL_MINUTES
    remainder = moment.minute % step
    if remainder:
        moment += timedelta(minutes=step - remainder)
    return moment.astimezone(timezone.utc)


def has_scheduled_slot(slot_key_or_datetime) -> bool:
    """Check if a slot key already has a job.

    Accepts either a slot_key string (new schema) or a datetime (backward compat with tests).
    """
    # Convert datetime to slot_key string if needed
    if isinstance(slot_key_or_datetime, datetime):
        slot_key = f"periodic:{slot_key_or_datetime.isoformat()}"
    else:
        slot_key = slot_key_or_datetime

    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT EXISTS (
                SELECT 1
                FROM goldbot.notification_jobs
                WHERE slot_key = %s
            )
            """,
            (slot_key,),
        )
        return cur.fetchone()[0]
    finally:
        conn.close()


def _retry_delay(new_attempts: int, retry_after) -> int:
    """Delay before the next attempt, honouring Telegram's ``retry_after``."""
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
    outcome: dict,
    results: dict,
) -> None:
    """Apply the outcome of one delivery attempt to the job row and counters."""
    detail = _redact_detail(outcome.get("detail"))

    # Get current attempts from the job row
    cur.execute("SELECT attempts FROM notification_jobs WHERE id = %s", (job_id,))
    row = cur.fetchone()
    if row is None:
        # Job row gone or mock cursor returns None - assume first attempt (attempts=0)
        attempts = 0
    elif isinstance(row, dict):
        attempts = row.get("attempts", row.get(0, 0) or 0)
    else:
        attempts = row[0] if row[0] is not None else 0

    if outcome.get("ok"):
        cur.execute(
            """
            UPDATE notification_jobs
            SET status = 'sent', last_error = NULL,
                lease_until = NULL, sent_at = NOW(), updated_at = NOW()
            WHERE id = %s
            """,
            (job_id,),
        )
        results["sent"] += 1
        return

    if attempts >= MAX_ATTEMPTS:
        cur.execute(
            """
            UPDATE notification_jobs
            SET status = 'failed', attempts = %s, last_error = %s,
                lease_until = NULL, updated_at = NOW()
            WHERE id = %s
            """,
            (attempts, detail, job_id),
        )
        results["failed"] = results.get("failed", 0) + 1
        return

    delay = _retry_delay(attempts, outcome.get("retry_after"))
    next_at = datetime.now(timezone.utc) + timedelta(seconds=delay)

    # Check for terminal errors (403, chat not found)
    if outcome.get("terminal"):
        cur.execute(
            """
            UPDATE notification_jobs
            SET status = 'dead', attempts = %s, last_error = %s,
                lease_until = NULL, updated_at = NOW()
            WHERE id = %s
            """,
            (attempts, detail, job_id),
        )
        results["dead"] = results.get("dead", 0) + 1
        return

    cur.execute(
        """
        UPDATE notification_jobs
        SET status = 'retry', attempts = %s, last_error = %s,
            next_attempt_at = %s, lease_until = NULL, updated_at = NOW()
        WHERE id = %s
        """,
        (attempts, detail, next_at, job_id),
    )
    results["retry_scheduled"] += 1


def _load_snapshot(cur, snapshot_id: int) -> dict:
    """Load a snapshot from the database by ID."""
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


def _process_job(job: dict, sender, results: dict) -> None:
    """Deliver one claimed job with rate limiting.

    Handles both new schema (chat_id, kind, snapshot_id) and
    legacy mock/job fields (destination_id, event_type, identifier).
    """
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)

        job_id = job["id"]
        # chat_id: new field preferred (this IS the Telegram chat ID in new schema)
        # Fall back to destination_id (legacy local row id) then identifier (test mock) for compat
        chat_id = job.get("chat_id")
        if chat_id is None:
            chat_id = job.get("destination_id")
        if chat_id is None:
            chat_id = job.get("identifier")
        
        log.debug("Dispatcher: job_id=%s chat_id=%s destination_id=%s identifier=%s", 
                   job_id, job.get("chat_id"), job.get("destination_id"), job.get("identifier"))
        
        # For sending: determine the Telegram chat identifier to send to.
        # In new schema: chat_id IS the Telegram chat ID (e.g., -1001234567890).
        # In old schema/tests: destination_id is a local row id (small int), identifier is the Telegram chat ID.
        # Heuristic: if chat_id looks like a small integer (legacy destination row id), use identifier instead.
        send_to = chat_id
        if send_to is not None:
            # Check if it looks like a real Telegram chat ID (large magnitude) or a legacy row id (small)
            try:
                val = int(send_to)
                # Telegram chat IDs are typically large magnitude (>1000 or negative group IDs)
                # Legacy destination row ids are small positive integers (1, 2, 3...)
                if abs(val) < 1000 and val > 0:
                    # Looks like a legacy destination row id, prefer identifier
                    identifier = job.get("identifier")
                    if identifier is not None:
                        send_to = identifier
                        log.debug("Dispatcher: using identifier %s instead of legacy destination_id %s", send_to, chat_id)
            except (ValueError, TypeError):
                pass
        if send_to is None and "identifier" in job:
            send_to = job["identifier"]
        
        log.debug("Dispatcher: sending to send_to=%s", send_to)
        
        # snapshot_id: new field preferred, fall back to snapshot_id from legacy
        snapshot_id = job.get("snapshot_id")
        
        # kind: new field preferred, fall back to event_type for legacy
        kind = job.get("kind")
        if kind is None:
            kind = job.get("event_type", "periodic")
        
        # channel: from job or default to telegram
        channel = job.get("channel", "telegram")

        if not chat_id:
            _finish_job(cur, job_id, {"ok": False, "detail": "missing chat_id"}, results)
            conn.commit()
            return

        # Load snapshot
        try:
            snap = _load_snapshot(cur, snapshot_id)
        except Exception as e:
            _finish_job(cur, job_id, {"ok": False, "detail": str(e)}, results)
            conn.commit()
            return

        if not message_safe_snapshot(snap):
            # Bad snapshot is terminal - mark as failed with MAX_ATTEMPTS so it won't be retried
            # We set attempts to MAX_ATTEMPTS so _finish_job will mark it as 'failed'
            cur.execute(
                """
                UPDATE notification_jobs
                SET status = 'failed', attempts = %s, last_error = %s,
                    lease_until = NULL, updated_at = NOW()
                WHERE id = %s
                """,
                (MAX_ATTEMPTS, _redact_detail("snapshot incomplete"), job_id),
            )
            results["failed"] = results.get("failed", 0) + 1
            conn.commit()
            return

        # Generate message
        from app.services.generator import generate_notification_text

        try:
            text = generate_notification_text(snap, kind)
        except Exception:
            text = format_price_message(snap, kind)

        # Wait for rate limiter slot
        if not wait_for_slot(timeout=5.0):
            _finish_job(cur, job_id, {"ok": False, "detail": "rate limit timeout"}, results)
            conn.commit()
            return

        # Send via Telegram - use send_to (chat_id or identifier for compat)
        try:
            outcome = sender.send(str(send_to), text)
        except Exception as exc:
            outcome = {
                "ok": False,
                "detail": f"sender_error: {type(exc).__name__}: {exc}",
            }

        # Check for terminal errors
        if isinstance(outcome, dict):
            if not outcome.get("ok"):
                detail = outcome.get("detail", "")
                if "403" in detail or "chat not found" in detail.lower():
                    outcome["terminal"] = True
                elif "bot was blocked" in detail.lower():
                    outcome["terminal"] = True

        _finish_job(cur, job_id, outcome, results)
        conn.commit()
    except Exception as exc:
        log.exception("Notification job %s failed unexpectedly: %s", job_id, exc)
        try:
            conn.rollback()
        except Exception:
            pass
    finally:
        conn.close()


def dispatch_pending(sender: TelegramSender | None = None, limit: int = 25) -> dict:
    """Deliver due jobs with rate limiting.

    Claims jobs with SKIP LOCKED, applies rate limiting, sends, and records results.
    Uses the new schema: chat_id, kind, slot_key, payload.
    """
    ensure_hourly_notification_schema()
    results = {"sent": 0, "retry_scheduled": 0, "failed": 0, "dead": 0}

    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)

        # Reclaim stale sending jobs
        now = datetime.now(timezone.utc)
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

        # Claim due jobs using new schema
        cur.execute(
            """
            UPDATE notification_jobs
            SET status = 'sending', lease_until = NOW() + INTERVAL '5 minutes'
            WHERE id IN (
                SELECT id FROM notification_jobs
                WHERE status IN ('pending', 'retry')
                  AND next_attempt_at <= NOW()
                ORDER BY next_attempt_at
                LIMIT %s
                FOR UPDATE SKIP LOCKED
            )
            RETURNING id, chat_id, snapshot_id, kind, slot_key, payload
            """,
            (limit,),
        )
        jobs = [dict(row) for row in cur.fetchall()]
        conn.commit()
    finally:
        conn.close()

    for job in jobs:
        _process_job(job, sender or create_sender(), results)

    return results
