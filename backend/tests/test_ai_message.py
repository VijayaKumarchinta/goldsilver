"""AI automation message path.

The bot now generates notification text through a generator contract, falls back
to the safe price formatter when generation fails, and persists both the message
and the AI outcome on ``notification_jobs``.
"""

from datetime import datetime, timezone

import pytest

from app.config import Config
from app.services import notification_dispatcher as dispatcher
from app.services.generator import NotificationGenerationError, generate_notification_text


def _snapshot(gold="11991.80", silver="140.16", usd_inr="92.22"):
    return {
        "captured_at": "2026-11-25T14:06:00+00:00",
        "metals": {
            "XAU": {"inr_per_gram": gold},
            "XAG": {"inr_per_gram": silver},
        },
        "fx": {"USD_INR": usd_inr},
    }


def test_generator_uses_formatter_by_default(monkeypatch):
    # Without AI enabled, the generator must still return a safe price message
    # so existing sends keep working while the contract exists.
    monkeypatch.setattr(Config, "AI_MESSAGE_ENABLED", False)
    text = generate_notification_text(_snapshot(), "periodic_update")
    assert "Gold 24K" in text
    assert "USD/INR" in text


def test_generator_raises_on_unsafe_snapshot():
    # If generation cannot produce a sendable message, the dispatcher must be
    # able to detect that and fall back instead of sending nothing.
    with pytest.raises(NotificationGenerationError):
        generate_notification_text(_snapshot(gold=None), "periodic_update")

    with pytest.raises(NotificationGenerationError):
        generate_notification_text(_snapshot(usd_inr=None), "periodic_update")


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


def _make_job(snapshot_id=10, destination_id=1, identifier="-100"):
    return {
        "id": 1,
        "event_type": "periodic_update",
        "attempts": 0,
        "snapshot_id": snapshot_id,
        "destination_id": destination_id,
        "channel": "telegram",
        "identifier": identifier,
    }


def test_generate_job_message_persists_ai_outcome_when_enabled(monkeypatch):
    monkeypatch.setattr(Config, "AI_MESSAGE_ENABLED", True)
    monkeypatch.setattr(Config, "TELEGRAM_BOT_TOKEN", "123:placeholder")

    conn = _Conn(_Cursor())
    job = _make_job()

    monkeypatch.setattr(dispatcher, "get_db", lambda: conn)

    text, outcome = dispatcher.generate_job_message(
        conn.cursor(), job["id"], _snapshot(), "periodic_update"
    )

    # Uses the real Ollama client; it is unavailable in this environment so
    # the dispatcher falls back to the safe formatter and records the outcome.
    assert "Gold 24K" in text
    assert not outcome or outcome.startswith("generation_failed:")

    rows = conn._cursor.executions
    update_rows = [r for r in rows if r[0].strip().startswith("UPDATE notification_jobs")]
    assert any("generated_message" in r[0] for r in update_rows)
    assert any("ai_outcome" in r[0] for r in update_rows)


def test_generate_job_message_marks_failure_outcome_on_generation_error(
    monkeypatch,
):
    # When the AI path is enabled but the generator raises on a message-safe
    # snapshot, the dispatcher falls back to the formatter and records the
    # generation failure.
    monkeypatch.setattr(Config, "AI_MESSAGE_ENABLED", True)
    monkeypatch.setattr(Config, "TELEGRAM_BOT_TOKEN", "123:placeholder")

    conn = _Conn(_Cursor())
    job = _make_job()

    monkeypatch.setattr(dispatcher, "get_db", lambda: conn)

    def failing_generator(snapshot, event_label):
        from app.services.message_formatter import message_safe_snapshot

        if not message_safe_snapshot(snapshot):
            raise AssertionError(
                "test input must be message-safe for this case"
            )
        raise RuntimeError("ai model unavailable")

    monkeypatch.setattr(
        "app.services.generator.generate_notification_text", failing_generator
    )

    text, outcome = dispatcher.generate_job_message(
        conn.cursor(), job["id"], _snapshot(), "periodic_update"
    )

    assert "Gold 24K" in text
    assert outcome == "generation_failed: unexpected_generation_error: RuntimeError"


def test_generate_job_message_is_unsendable_when_no_message_can_be_built(
    monkeypatch,
):
    # If generation fails and even the fallback formatter cannot build a
    # message, the dispatcher must not fake a text. The job is then treated as
    # unsendable by the calling layer.
    from app.services.generator import NotificationGenerationError

    monkeypatch.setattr(Config, "AI_MESSAGE_ENABLED", True)
    monkeypatch.setattr(Config, "TELEGRAM_BOT_TOKEN", "123:placeholder")

    conn = _Conn(_Cursor())
    job = _make_job()

    monkeypatch.setattr(dispatcher, "get_db", lambda: conn)

    with pytest.raises(NotificationGenerationError):
        dispatcher.generate_job_message(
            conn.cursor(), job["id"], _snapshot(gold=None), "periodic_update"
        )


def test_dispatch_still_sends_when_generator_fails(monkeypatch):
    # The send loop must survive a generation failure and still deliver the
    # fallback message, as long as the snapshot is message-safe.
    monkeypatch.setattr(Config, "AI_MESSAGE_ENABLED", True)
    monkeypatch.setattr(Config, "TELEGRAM_BOT_TOKEN", "123:placeholder")

    jobs = [_make_job()]
    conn = _Conn(_Cursor(jobs))
    snapshots = {10: _snapshot(silver="140.16")}

    monkeypatch.setattr(dispatcher, "get_db", lambda: conn)
    monkeypatch.setattr(dispatcher, "ensure_hourly_notification_schema", lambda: None)
    monkeypatch.setattr(dispatcher, "_load_snapshot", lambda cur, snapshot_id: snapshots[snapshot_id])

    class _Sender:
        def send(self, identifier, text):
            assert "Gold 24K" in text
            return {"ok": True, "detail": "sent"}

    result = dispatcher.dispatch_pending(sender=_Sender())

    assert result["sent"] == 1
    assert result["failed"] == 0
    assert conn.committed is True


def test_ai_outcome_is_redacted_like_other_error_text(monkeypatch):
    # AI outcome text may contain the token if a future generator leaks it, so
    # the same redaction path must cover it.
    monkeypatch.setattr(Config, "AI_MESSAGE_ENABLED", True)
    monkeypatch.setattr(Config, "TELEGRAM_BOT_TOKEN", "123:secret")

    conn = _Conn(_Cursor())
    job = _make_job()

    monkeypatch.setattr(dispatcher, "get_db", lambda: conn)

    text, outcome = dispatcher.generate_job_message(
        conn.cursor(), job["id"], _snapshot(), "periodic_update"
    )

    redacted = dispatcher._redact_detail(outcome)
    assert "123:secret" not in redacted
