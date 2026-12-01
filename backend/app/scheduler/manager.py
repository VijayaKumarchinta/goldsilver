import logging

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

from app.config import Config
from app.scheduler.jobs import scheduled_capture, scheduled_periodic_update
from app.services.market_data import get_latest_snapshot

log = logging.getLogger(__name__)

_scheduler = None


def start_scheduler():
    global _scheduler
    if _scheduler:
        return _scheduler

    _scheduler = BackgroundScheduler(timezone="UTC")

    jobs = [
        (
            # Keep the broadcast (and the snapshot the REST reads reuse) current
            # without waiting for a browser to ask for it. The provider cache is
            # shorter than this interval, so every poll reads the source fresh
            # and the dashboard is never more than one poll behind it.
            "price_poll",
            IntervalTrigger(seconds=20),
            get_latest_snapshot,
            [],
        ),
        (
            "chart_snapshot",
            CronTrigger(minute="*/5", second=0, timezone="Asia/Kolkata"),
            scheduled_capture,
            ["chart_update"],
        ),
        (
            # Each of these fires on the spot week: Sunday 22:00 UTC reopen,
            # daily 21:00 UTC close, Friday 21:00 UTC weekly close. Times are IST
            # on the dashboard but the actual market boundary is the UTC hour above.
            "market_open",
            CronTrigger(
                minute="0",
                second=0,
                timezone="Asia/Kolkata",
            ),
            scheduled_capture,
            ["market_open"],
        ),
        (
            "market_close",
            CronTrigger(
                minute="0",
                second=0,
                timezone="Asia/Kolkata",
            ),
            scheduled_capture,
            ["market_close"],
        ),
        (
            "weekly_close",
            CronTrigger(
                minute="0",
                second=0,
                timezone="Asia/Kolkata",
            ),
            scheduled_capture,
            ["weekly_close"],
        ),
        (
            "periodic_update",
            CronTrigger(
                minute=f"*/{Config.UPDATE_INTERVAL_MINUTES}",
                second=0,
                timezone="Asia/Kolkata",
            ),
            scheduled_periodic_update,
            [],
        ),
    ]
    for name, trigger, callback, args in jobs:
        _scheduler.add_job(
            callback,
            trigger=trigger,
            args=args,
            id=name,
            replace_existing=True,
            misfire_grace_time=300,
            coalesce=True,
            max_instances=1,
        )
        log.info("Registered job: %s -> %s", name, trigger)
    _scheduler.start()

    if not Config.TELEGRAM_BOT_TOKEN:
        log.warning(
            "Telegram delivery disabled at startup: TELEGRAM_BOT_TOKEN is not configured"
        )
    elif not Config.TELEGRAM_CHAT_ID:
        log.warning(
            "Telegram delivery disabled at startup: TELEGRAM_CHAT_ID is not configured"
        )

    try:
        result = scheduled_periodic_update()
        log.info("Startup Telegram update: %s", result)
    except Exception:
        log.exception("Startup Telegram update failed")

    return _scheduler


def shutdown_scheduler():
    """Legacy alias for close(). Kept so existing shutdown paths still work."""
    return close()



def running() -> bool:
    return bool(_scheduler and _scheduler.running)


def scheduler():
    """Return the live scheduler object, or None once the service has shut down."""
    return _scheduler


def close():
    """Best-effort cleanup at shutdown. Safe to call more than once."""
    global _scheduler

    try:
        if _scheduler:
            _scheduler.shutdown(wait=False)
    except Exception:
        log.exception("Failed to stop the scheduler cleanly")
    finally:
        _scheduler = None
