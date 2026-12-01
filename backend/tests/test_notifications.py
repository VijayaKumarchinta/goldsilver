"""Dispatcher/formatter hardening.

One malformed snapshot used to abort the whole dispatch batch, and an empty
notification_jobs table made the status read raise. These tests pin the
per-job isolation and the predictable formatting error.
"""

from datetime import datetime, timezone

import pytest

from app.scheduler import jobs
from app.services import notification_dispatcher as dispatcher
from app.services.message_formatter import (
    SnapshotNotFormattable,
    _market_state_text,
    format_price_message,
    message_safe_snapshot,
)


def _snapshot(gold="11991.80", silver="140.16", usd_inr="92.22"):
    return {
        "captured_at": "2026-11-25T14:06:00+00:00",
        "metals": {
            "XAU": {"inr_per_gram": gold},
            "XAG": {"inr_per_gram": silver},
        },
        "fx": {"USD_INR": usd_inr},
    }


class _Cursor:
    def __init__(self, jobs=None):
        self.jobs = jobs or []
        self.executions = []

    def execute(self, *args, **kwargs):
        self.executions.append(args)

    def fetchall(self):
        return self.jobs

    def fetchone(self):
        return None


class _Conn:
    def __init__(self, cursor):
        self._cursor = cursor
        self.committed = False

    def cursor(self, *args, **kwargs):
        return self._cursor

    def commit(self):
        self.committed = True

    def close(self):
        pass


class _Sender:
    def __init__(self, fail=False):
        self.fail = fail
        self.sent = []

    def send(self, identifier, text):
        if self.fail:
            raise RuntimeError("network down")
        self.sent.append(identifier)
        return {"ok": True, "detail": "sent"}


def test_price_message_rejects_a_missing_metal_rate():
    snapshot = _snapshot(gold=None)

    with pytest.raises(SnapshotNotFormattable):
        format_price_message(snapshot, "periodic_update")
    assert message_safe_snapshot(snapshot) is False


def test_price_message_rejects_a_missing_fx_rate():
    snapshot = _snapshot(usd_inr=None)

    with pytest.raises(SnapshotNotFormattable):
        format_price_message(snapshot, "periodic_update")
    assert message_safe_snapshot(snapshot) is False


def test_a_complete_snapshot_is_message_safe():
    assert message_safe_snapshot(_snapshot()) is True
    assert "Gold 24K" in format_price_message(_snapshot(), "periodic_update")


def test_redaction_helper_strips_the_configured_token(monkeypatch):
    monkeypatch.setattr(dispatcher.Config, "TELEGRAM_BOT_TOKEN", "123:secret")

    detail = dispatcher._redact_detail(
        "POST https://api.telegram.org/bot123:secret/sendMessage failed"
    )

    assert "123:secret" not in detail
    assert "[redacted]" in detail


def test_retry_delay_prefers_the_telegram_retry_after():
    # A 429 tells the bot exactly how long to wait; the fixed backoff must not
    # replace it (30s here) or wait an hour for a value the API already gave.
    assert dispatcher._retry_delay(1, 7) == 7
    assert dispatcher._retry_delay(1, "11") == 11
    # Absurd or unusable values fall back to the fixed schedule, clamped.
    assert dispatcher._retry_delay(1, 99999) == 3600
    assert dispatcher._retry_delay(1, None) == dispatcher.BACKOFF_SECONDS[0]
    assert dispatcher._retry_delay(2, None) == dispatcher.BACKOFF_SECONDS[1]


def test_notification_status_survives_an_empty_table(monkeypatch):
    monkeypatch.setattr(dispatcher, "get_db", lambda: _Conn(_Cursor()))
    monkeypatch.setattr(dispatcher, "ensure_hourly_notification_schema", lambda: None)

    status = dispatcher.get_notification_status()

    assert status["last_sent_at"] is None
    assert status["last_periodic_attempt_at"] is None
    assert status["last_periodic_status"] is None
    assert status["next_send_at"] is not None
    assert status["interval_minutes"] == dispatcher.Config.UPDATE_INTERVAL_MINUTES


def test_notification_status_uses_next_wall_clock_slot(monkeypatch):
    class FixedDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            current = datetime(2026, 12, 1, 9, 44, tzinfo=timezone.utc)
            return current if tz is None else current.astimezone(tz)

    class StatusCursor:
        def __init__(self):
            self.calls = 0

        def execute(self, *args, **kwargs):
            pass

        def fetchone(self):
            self.calls += 1
            if self.calls == 1:
                return {
                    "last_sent_at": datetime(
                        2026, 12, 1, 9, 43, tzinfo=timezone.utc
                    ),
                    "last_periodic_sent_at": datetime(
                        2026, 12, 1, 9, 43, tzinfo=timezone.utc
                    ),
                    "last_periodic_attempt_at": datetime(
                        2026, 12, 1, 9, 40, tzinfo=timezone.utc
                    ),
                }
            return {"status": "sent"}

    monkeypatch.setattr(dispatcher, "datetime", FixedDatetime)
    monkeypatch.setattr(dispatcher, "get_db", lambda: _Conn(StatusCursor()))
    monkeypatch.setattr(dispatcher, "ensure_hourly_notification_schema", lambda: None)

    status = dispatcher.get_notification_status()

    assert status["next_send_at"] == datetime(
        2026, 12, 1, 9, 50, tzinfo=timezone.utc
    )


def test_periodic_update_does_not_skip_next_cron_slot_after_mid_slot_send(
    monkeypatch,
):
    class FixedDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            current = datetime(2026, 12, 1, 9, 50, tzinfo=timezone.utc)
            return current if tz is None else current.astimezone(tz)

    previous_send = datetime(2026, 12, 1, 9, 43, tzinfo=timezone.utc)
    previous_slot = datetime(2026, 12, 1, 9, 40, tzinfo=timezone.utc)
    expected_slot = datetime(2026, 12, 1, 9, 50, tzinfo=timezone.utc)
    scheduled_slots = []
    created_slots = []

    monkeypatch.setattr(jobs, "datetime", FixedDatetime)
    monkeypatch.setattr(jobs, "ensure_hourly_notification_schema", lambda: None)
    monkeypatch.setattr(jobs, "dispatch_pending", lambda sender=None: {"sent": 0})
    monkeypatch.setattr(jobs, "create_sender", lambda: None)
    monkeypatch.setattr(
        jobs,
        "get_notification_status",
        lambda: {
            "last_sent_at": previous_send,
            "last_periodic_attempt_at": previous_slot,
            "last_periodic_status": "sent",
            "next_send_at": expected_slot,
        },
    )
    monkeypatch.setattr(jobs.Config, "TELEGRAM_BOT_TOKEN", "configured")
    monkeypatch.setattr(jobs, "list_enabled", lambda: [{"id": 1}])
    monkeypatch.setattr(
        jobs, "has_scheduled_slot", lambda slot: scheduled_slots.append(slot) or False
    )
    monkeypatch.setattr(
        jobs,
        "get_latest_snapshot",
        lambda: {
            "metals": {
                "XAU": {"live": True},
                "XAG": {"live": True},
            }
        },
    )
    monkeypatch.setattr(jobs, "message_safe_snapshot", lambda snapshot: True)
    monkeypatch.setattr(jobs, "save_snapshot", lambda snapshot, event_type: 42)
    monkeypatch.setattr(
        jobs,
        "create_jobs",
        lambda snapshot_id, event_type, scheduled_for=None: (
            created_slots.append(scheduled_for) or 1
        ),
    )

    result = jobs._run_periodic_update()

    assert result["due"] is True
    assert scheduled_slots == [expected_slot]
    assert created_slots == [expected_slot]


def test_notification_status_ignores_pending_jobs_for_disabled_destinations(
    monkeypatch,
):
    class StatusCursor:
        def __init__(self):
            self.query = ""
            self.calls = 0

        def execute(self, query, *args, **kwargs):
            self.query = query

        def fetchone(self):
            self.calls += 1
            if self.calls == 1:
                return {
                    "last_sent_at": None,
                    "last_periodic_sent_at": None,
                    "last_periodic_attempt_at": None,
                }
            if "d.enabled = TRUE" in self.query:
                return None
            return {"status": "pending"}

    conn = _Conn(StatusCursor())
    monkeypatch.setattr(dispatcher, "get_db", lambda: conn)
    monkeypatch.setattr(dispatcher, "ensure_hourly_notification_schema", lambda: None)

    status = dispatcher.get_notification_status()

    assert status["last_periodic_status"] is None


def test_dispatch_continues_after_a_bad_snapshot(monkeypatch):
    jobs = [
        {
            "id": 1,
            "event_type": "periodic_update",
            "attempts": 0,
            "snapshot_id": 10,
            "destination_id": 1,
            "channel": "telegram",
            "identifier": "-100",
        },
        {
            "id": 2,
            "event_type": "periodic_update",
            "attempts": 0,
            "snapshot_id": 11,
            "destination_id": 2,
            "channel": "telegram",
            "identifier": "-200",
        },
    ]
    conn = _Conn(_Cursor(jobs))
    snapshots = {10: _snapshot(silver=None), 11: _snapshot()}

    monkeypatch.setattr(dispatcher, "get_db", lambda: conn)
    monkeypatch.setattr(dispatcher, "ensure_hourly_notification_schema", lambda: None)
    monkeypatch.setattr(
        dispatcher, "_load_snapshot", lambda cur, snapshot_id: snapshots[snapshot_id]
    )
    sender = _Sender()

    result = dispatcher.dispatch_pending(sender=sender)

    assert sender.sent == ["-200"]
    assert result["sent"] == 1
    assert result["failed"] == 1
    assert conn.committed is True

def test_sender_exception_is_a_retry_not_a_crash(monkeypatch):
    jobs = [
        {
            "id": 3,
            "event_type": "periodic_update",
            "attempts": 0,
            "snapshot_id": 11,
            "destination_id": 1,
            "channel": "telegram",
            "identifier": "-100",
        }
    ]
    conn = _Conn(_Cursor(jobs))

    monkeypatch.setattr(dispatcher, "get_db", lambda: conn)
    monkeypatch.setattr(dispatcher, "ensure_hourly_notification_schema", lambda: None)
    monkeypatch.setattr(dispatcher, "_load_snapshot", lambda cur, snapshot_id: _snapshot())

    result = dispatcher.dispatch_pending(sender=_Sender(fail=True))

    assert result["retry_scheduled"] == 1
    assert result["sent"] == 0


def test_telegram_sender_rejects_empty_text_without_network_call(monkeypatch):
    monkeypatch.setattr(
        dispatcher.Config, "TELEGRAM_BOT_TOKEN", "123:placeholder"
    )

    from app.messaging.telegram import TelegramSender

    sender = TelegramSender()

    outcome = sender.send("-100", "")
    assert outcome == {"ok": False, "detail": "message_text_empty"}

    outcome = sender.send("-100", "   ")
    assert outcome == {"ok": False, "detail": "message_text_empty"}

    outcome = sender.send("-100", None)
    assert outcome == {"ok": False, "detail": "message_text_empty"}
