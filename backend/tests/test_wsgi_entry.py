"""Tests for WSGI entry point.

Tests wsgi.py app creation and leader lock behavior.
"""

import pytest
from app import create_app


class TestCreateApp:
    def test_create_app_returns_flask_app(self):
        app = create_app(start_sched=False)

        assert app is not None
        assert hasattr(app, "test_client")

    def test_create_app_with_start_sched_false(self):
        app = create_app(start_sched=False)

        # Should not have scheduler running
        assert app is not None

    def test_app_has_registered_blueprints(self):
        app = create_app(start_sched=False)

        # Check that blueprints are registered
        rules = list(app.url_map.iter_rules())
        paths = [rule.rule for rule in rules]

        assert "/api/health/ready" in paths
        assert "/api/logs" in paths
        assert "/api/admin/stats" in paths
        assert "/webhook" in paths


class TestHealthEndpoint:
    def test_health_ready_returns_ok(self):
        app = create_app(start_sched=False)

        with app.test_client() as client:
            response = client.get("/api/health/ready")

        assert response.status_code == 200
        data = response.get_json()
        assert data["status"] == "ok"

    def test_health_ready_includes_version(self):
        app = create_app(start_sched=False)

        with app.test_client() as client:
            response = client.get("/api/health/ready")

        assert response.status_code == 200
        data = response.get_json()
        assert "version" in data


class TestLogsEndpoint:
    def test_logs_requires_admin_token(self):
        app = create_app(start_sched=False)

        with app.test_client() as client:
            response = client.get("/api/logs")

        assert response.status_code == 403

    def test_logs_accepts_admin_token(self, monkeypatch):
        monkeypatch.setattr("app.config.Config.ADMIN_TOKEN", "test-token")

        app = create_app(start_sched=False)

        with app.test_client() as client:
            response = client.get(
                "/api/logs",
                headers={"X-Admin-Token": "test-token"},
            )

        assert response.status_code == 200


class TestSocketIO:
    def test_socketio_is_initialized(self):
        from app import socketio

        assert socketio is not None
        assert hasattr(socketio, "on")
        assert hasattr(socketio, "emit")
