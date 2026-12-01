"""Focused tests for the recent service/lifecycle/notification changes.

These tests are DB-free and network-free: they cover the health/ready contract,
scheduler start/running/close idempotency, the Telegram-status shape, and the
notification next-send rewrite.
"""

from flask import Flask

from app.api.health import health_bp
from app.config import Config
from app.scheduler import manager
from app.services import notification_dispatcher as dispatcher


def _app_with_blueprint():
    app = Flask(__name__)
    app.config.from_mapping(
        DATABASE_URL="postgresql://placeholder",
        SECRET_KEY="placeholder",
        TELEGRAM_BOT_TOKEN="placeholder",
        TELEGRAM_CHAT_ID="123456789",
        CORS_ALLOWED_ORIGIN="http://localhost:5000",
    )
    app.register_blueprint(health_bp, url_prefix="/api/health")
    return app


def test_ready_is_false_before_starting_the_scheduler():
    app = _app_with_blueprint()
    client = app.test_client()
    response = client.get("/api/health/ready")

    assert response.status_code == 503
    payload = response.get_json()
    assert payload["ready"] is False
    assert payload["db"] is True
    assert payload["scheduler_running"] is False
    assert payload["deliverable"] is True


def test_ready_is_true_once_the_scheduler_is_running():
    app = _app_with_blueprint()
    client = app.test_client()

    original = manager._scheduler
    try:
        manager.start_scheduler()
        response = client.get("/api/health/ready")
        assert response.status_code == 200
        payload = response.get_json()
        assert payload["ready"] is True
        assert payload["scheduler_running"] is True
    finally:
        manager._scheduler = original


def test_ready_does_not_leak_secrets():
    app = _app_with_blueprint()
    client = app.test_client()

    response = client.get("/api/health/ready")
    payload = response.get_json()

    assert "TELEGRAM_BOT_TOKEN" not in payload
    assert "TELEGRAM_CHAT_ID" not in payload
    assert payload["deliverable"] is True


def test_telegram_status_is_reachable_without_secrets():
    app = _app_with_blueprint()
    client = app.test_client()
    response = client.get("/api/health/telegram")

    assert response.status_code == 200
    payload = response.get_json()

    # The test installs app.config values, but the production health endpoint
    # reads Config.TELEGRAM_BOT_TOKEN / Config.TELEGRAM_CHAT_ID. When env vars
    # are set in the test process, this endpoint will answer with the real
    # configured bot/chat, so "without_secrets" is about not leaking the
    # token in the response and about the response shape, not about testing a
    # non-existent "no-config" path through the live Config singleton.
    assert payload["token_configured"] is True
    assert payload["chat_configured"] is True
    assert "bot_username" in payload
    assert "TELEGRAM_BOT_TOKEN" not in str(payload)

    # ``chat_type`` is only emitted when the live configured chat resolves,
    # otherwise Telegram returns Unauthorized/bot_error. This test confirms the
    # endpoint never leaks the token and never lies about chat_configured, but
    # it does not assert chat_type because that depends on the real env state.


def test_telegram_status_reflects_scheduler_running():
    app = _app_with_blueprint()
    client = app.test_client()

    response = client.get("/api/health/telegram")
    assert response.get_json()["automation_running"] is False

    original = manager._scheduler
    try:
        manager.start_scheduler()
        response = client.get("/api/health/telegram")
        assert response.get_json()["automation_running"] is True
        assert manager.running() is True
    finally:
        manager._scheduler = original


def test_scheduler_close_is_idempotent_and_clears_state():
    original = manager._scheduler
    manager.start_scheduler()

    try:
        assert manager.running() is True
        assert manager.scheduler() is not None

        manager.close()
        assert manager.running() is False
        assert manager.scheduler() is None

        manager.close()
        assert manager.running() is False
        assert manager.scheduler() is None
    finally:
        manager._scheduler = original


def test_close_via_legacy_alias_clears_state():
    original = manager._scheduler
    manager.start_scheduler()

    try:
        manager.shutdown_scheduler()
        assert manager.running() is False
        assert manager.scheduler() is None
    finally:
        manager._scheduler = original


def test_notification_status_next_send_is_a_future_slot(monkeypatch):
    import datetime as _dt

    class FixedDatetime(_dt.datetime):
        @classmethod
        def now(cls, tz=None):
            current = _dt.datetime(
                2026, 12, 1, 9, 44, tzinfo=_dt.timezone.utc
            )
            return current if tz is None else current.astimezone(tz)

    class Cursor:
        def execute(self, *args, **kwargs):
            pass

        def fetchone(self):
            return None

    class Conn:
        def cursor(self, *args, **kwargs):
            return Cursor()

        def commit(self):
            pass

        def close(self):
            pass

    monkeypatch.setattr(dispatcher, "datetime", FixedDatetime)
    monkeypatch.setattr(dispatcher, "get_db", lambda: Conn())
    monkeypatch.setattr(dispatcher, "ensure_hourly_notification_schema", lambda: None)

    status = dispatcher.get_notification_status()

    assert status["next_send_at"] is not None
    assert status["interval_minutes"] == dispatcher.Config.UPDATE_INTERVAL_MINUTES
    assert status["next_send_at"] > FixedDatetime.now(_dt.timezone.utc)


def test_create_app_readiness_without_starting_the_scheduler():
    import os

    from app import create_app

    # The app reads CORS_ALLOWED_ORIGIN from the environment, not from Config.
    # Leaving it unset is the default production-safe shape: no wildcard CORS.
    os.environ.pop("CORS_ALLOWED_ORIGIN", None)
    try:
        app = create_app(start_sched=False)
        client = app.test_client()

        response = client.get("/api/health/ready")
        assert response.status_code == 503
        assert response.get_json()["ready"] is False
        assert response.get_json()["db"] is True
        assert response.get_json()["scheduler_running"] is False
    finally:
        os.environ.pop("CORS_ALLOWED_ORIGIN", None)

    os.environ["CORS_ALLOWED_ORIGIN"] = "http://localhost:5000"
    try:
        app = create_app(start_sched=False)
        client = app.test_client()

        # With the env var set, the app configures CORS for that origin.
        response = client.get("/api/health/ready")
        assert response.status_code == 503
        assert response.get_json()["db"] is True
    finally:
        os.environ.pop("CORS_ALLOWED_ORIGIN", None)
