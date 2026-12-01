import logging
import time
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from app.config import Config
from app.services.market_data import get_latest_snapshot
from app.repositories.destinations import list_enabled
from app.repositories.prices import save_snapshot
from app.services.notification_dispatcher import (
    create_jobs,
    create_sender,
    dispatch_pending,
    ensure_hourly_notification_schema,
    get_notification_status,
    has_scheduled_slot,
)
from app.services.message_formatter import message_safe_snapshot
from app.extensions import get_db

log = logging.getLogger(__name__)


NOTIFY_EVENTS = {"market_open", "market_close", "weekly_close"}

# Arbitrary but stable: every process must derive the same advisory-lock key.
_UPDATE_LOCK_KEY = 728419003


def _acquire_update_lock():
    """Hold a session lock so only one worker runs the periodic tick.

    APScheduler's max_instances only serialises jobs inside one process. A
    second gunicorn worker or a manual ``run_hourly.py`` invocation would
    otherwise race the same slot; the database is the shared clock.
    """
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute("SELECT pg_try_advisory_lock(%s)", (_UPDATE_LOCK_KEY,))
        if cur.fetchone()[0]:
            return conn
    except Exception:
        conn.close()
        raise
    conn.close()
    return None


def _release_update_lock(conn):
    try:
        cur = conn.cursor()
        cur.execute("SELECT pg_advisory_unlock(%s)", (_UPDATE_LOCK_KEY,))
        conn.commit()
    except Exception:
        log.exception("Could not release the periodic update lock")
    finally:
        conn.close()


def _all_live(snap: dict) -> bool:
    return all(snap.get("metals", {}).get(s, {}).get("live") for s in ("XAU", "XAG"))


def _wait_for_live_prices(
    event_type: str, attempts: int = 3, delay_seconds: float = 2.0
):
    """Retry the live quote briefly before a scheduled send is skipped."""
    for attempt in range(attempts):
        snapshot = get_latest_snapshot()
        if _all_live(snapshot):
            return snapshot
        if attempt < attempts - 1:
            time.sleep(delay_seconds)
    log.warning(
        "%s: live prices still unavailable after %s attempts", event_type, attempts
    )
    return None


def scheduled_capture(event_type: str):
    if event_type == "hourly_update":
        return scheduled_periodic_update()

    log.info("Scheduler fired: %s", event_type)
    try:
        snap = get_latest_snapshot()
        if not _all_live(snap):
            snap = (
                _wait_for_live_prices(event_type)
                if event_type in NOTIFY_EVENTS
                else None
            )
            if snap is None:
                log.warning(
                    "%s skipped: live prices are unavailable, so nothing was saved or sent",
                    event_type,
                )
                return
        snapshot_id = save_snapshot(snap, event_type=event_type)
        if event_type in {"market_open", "market_close", "weekly_close"}:
            # These event messages are meant to mark real market boundaries.
            # Publish them only while the spot market is open, using a snapshot the
            # formatter can build; a closed-market snapshot (still cached, still
            # complete) is acceptable, but a wholly missing market is not.
            if not _is_market_live(snap):
                log.info(
                    "%s skipped: market is closed right now (no boundary to mark)",
                    event_type,
                )
                return
            created = create_jobs(snapshot_id, event_type)
            log.info(
                "Snapshot %s saved, %s notification jobs queued", snapshot_id, created
            )
            result = dispatch_pending()
            log.info("Dispatch result: %s", result)
        else:
            log.info("Snapshot %s saved for history only (%s)", snapshot_id, event_type)
    except Exception as e:
        log.exception("Scheduled job failed for %s: %s", event_type, e)
        raise


def scheduled_periodic_update():
    log.info("Checking whether the Telegram update is due")
    lock_conn = _acquire_update_lock()
    if lock_conn is None:
        return {"due": False, "reason": "update_in_progress"}
    try:
        return _run_periodic_update()
    finally:
        _release_update_lock(lock_conn)


def _run_periodic_update():
    try:
        ensure_hourly_notification_schema()
        dispatch_pending(sender=create_sender())
        status = get_notification_status()
        if status["last_periodic_status"] in {"pending", "sending"}:
            return {
                "due": False,
                "reason": "notification_pending",
                "next_send_at": status["next_send_at"],
            }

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
        if baseline is not None and now < baseline + timedelta(
            minutes=Config.UPDATE_INTERVAL_MINUTES
        ):
            return {
                "due": False,
                "next_send_at": baseline
                + timedelta(minutes=Config.UPDATE_INTERVAL_MINUTES),
            }

        if not Config.TELEGRAM_BOT_TOKEN:
            log.warning("Telegram update skipped: TELEGRAM_BOT_TOKEN is not configured")
            return {"due": False, "reason": "missing_bot_token"}
        if not list_enabled():
            log.warning(
                "Telegram update skipped: no enabled destinations are configured"
            )
            return {"due": False, "reason": "no_destinations"}

        # One slot per interval, on the IST boundary the cron fires on. The
        # unique slot index treats the same instant as already delivered, so a
        # manual run in the same 10-minute window cannot send twice.
        ist_now = now.astimezone(ZoneInfo("Asia/Kolkata")).replace(
            second=0, microsecond=0
        )
        scheduled_for = (
            ist_now
            - timedelta(minutes=ist_now.minute % Config.UPDATE_INTERVAL_MINUTES)
        ).astimezone(timezone.utc)
        if has_scheduled_slot(scheduled_for):
            return {"due": False, "reason": "interval_already_processed"}

        snapshot = get_latest_snapshot()
        if not all(
            snapshot.get("metals", {}).get(symbol, {}).get("live")
            for symbol in ("XAU", "XAG")
        ):
            log.warning("Telegram update skipped: live market data is unavailable")
            return {"due": False, "reason": "live_market_data_unavailable"}
        if not message_safe_snapshot(snapshot):
            # Belt and suspenders: never persist a snapshot the formatter would
            # reject, so the automation cannot queue an unsendable message.
            log.warning(
                "Telegram update skipped: live snapshot is missing a metal or USD/INR rate"
            )
            return {"due": False, "reason": "snapshot_incomplete"}
        snapshot_id = save_snapshot(snapshot, event_type="periodic_update")
        created = create_jobs(
            snapshot_id, "periodic_update", scheduled_for=scheduled_for
        )
        if not created:
            if has_scheduled_slot(scheduled_for):
                return {"due": False, "reason": "interval_already_processed"}
            raise RuntimeError(
                "Periodic Telegram update did not create any notification jobs"
            )

        result = dispatch_pending()
        log.info(
            "Periodic snapshot %s queued %s notification jobs; dispatch result: %s",
            snapshot_id,
            created,
            result,
        )
        return {
            "due": True,
            "snapshot_id": snapshot_id,
            "created": created,
            "dispatch": result,
        }
    except Exception:
        log.exception("Periodic Telegram update failed")
        raise
