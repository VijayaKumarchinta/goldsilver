"""Tests for admin endpoint.

Tests /api/admin/stats endpoint with admin auth.
"""

import pytest
from app.api.admin import admin_bp, _require_admin
from app.config import Config
from flask import Flask, Response


class TestAdminAuth:
    def test_require_admin_rejects_missing_token(self, monkeypatch):
        monkeypatch.setattr("app.config.Config.ADMIN_TOKEN", "secret-token")

        class FakeRequest:
            headers = {}

        try:
            _require_admin.__globals__["request"] = FakeRequest()
            _require_admin()
        except Exception:
            pass
        else:
            pytest.fail("expected abort(403)")

    def test_require_admin_rejects_wrong_token(self, monkeypatch):
        monkeypatch.setattr("app.config.Config.ADMIN_TOKEN", "secret-token")

        class FakeRequest:
            headers = {"X-Admin-Token": "wrong-token"}

        try:
            _require_admin.__globals__["request"] = FakeRequest()
            _require_admin()
        except Exception:
            pass
        else:
            pytest.fail("expected abort(403)")

    def test_require_admin_accepts_correct_token(self, monkeypatch):
        monkeypatch.setattr("app.config.Config.ADMIN_TOKEN", "secret-token")

        class FakeRequest:
            headers = {"X-Admin-Token": "secret-token"}

        # Should not raise
        with app.test_request_context(headers={"X-Admin-Token": "secret-token"}):
            _require_admin()


class TestAdminStatsEndpoint:
    def test_stats_returns_403_without_admin_token(self):
        app = Flask(__name__)
        app.register_blueprint(admin_bp)

        # Override Config for test
        monkeypatch = pytest.MonkeyPatch()
        monkeypatch.setattr("app.config.Config.ADMIN_TOKEN", "secret-token")
        monkeypatch.setattr("app.api.admin.Config", Config)

        with app.test_client() as client:
            response = client.get("/stats")

        assert response.status_code == 403

    def test_stats_returns_data_with_admin_token(self, monkeypatch, conn, cursor):
        from app.extensions import get_db
        from app.repositories.chats_subscriptions import count_subscriptions_by_cadence
        from app.repositories.jobs import get_pending_count, get_recent_jobs
        from app.services.notification_dispatcher import get_notification_status

        class _Cursor:
            def __init__(self, rows=None):
                self.rows = rows or []
                self.calls = 0
            def execute(self, *args, **kwargs):
                pass
            def fetchone(self):
                self.calls += 1
                if self.calls == 1:
                    return {"count": 10}
                return self.rows[0] if self.rows else None
            def fetchall(self):
                return list(self.rows)

        class _Conn:
            def __init__(self, cursor):
                self._cursor = cursor
            def cursor(self, *args, **kwargs):
                return self._cursor
            def close(self):
                pass

        # Mock dependencies
        monkeypatch.setattr("app.api.admin.get_db", lambda: _Conn(_Cursor([{"count": 5}])))
        monkeypatch.setattr("app.api.admin.count_subscriptions_by_cadence", lambda: {"hourly": 5})
        monkeypatch.setattr("app.api.admin.get_pending_count", lambda: 3)
        monkeypatch.setattr("app.api.admin.get_notification_status", lambda: {
            "pending_count": 3,
            "last_sent_at": None,
            "next_send_at": "2026-12-01T09:50:00+00:00",
            "interval_minutes": 10,
            "last_periodic_sent_at": None,
            "last_periodic_attempt_at": None,
            "last_periodic_status": None,
        })
        monkeypatch.setattr("app.api.admin.get_recent_jobs", lambda limit: [])
        monkeypatch.setattr("app.api.admin.Config", Config)
        monkeypatch.setattr("app.api.admin.ADMIN_TOKEN", "secret-token")

        app = Flask(__name__)
        app.config["TESTING"] = True
        app.register_blueprint(admin_bp)

        with app.test_client() as client:
            response = client.get(
                "/stats",
                headers={"X-Admin-Token": "secret-token"},
            )

        assert response.status_code == 200
        data = response.get_json()
        assert "subscribers" in data
        assert "queue" in data
        assert data["subscribers"]["total"] == 5
        assert data["queue"]["pending"] == 3


# Fixtures
class _Cursor:
    def __init__(self, rows=None):
        self.rows = rows or []
    def execute(self, *args, **kwargs):
        pass
    def fetchone(self):
        return self.rows[0] if self.rows else None
    def fetchall(self):
        return list(self.rows)


class _Conn:
    def __init__(self, cursor):
        self._cursor = cursor
    def cursor(self, *args, **kwargs):
        return self._cursor
    def commit(self):
        pass
    def close(self):
        pass


@pytest.fixture
def cursor():
    return _Cursor()


@pytest.fixture
def conn(cursor):
    return _Conn(cursor)
