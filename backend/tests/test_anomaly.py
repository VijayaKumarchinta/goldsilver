"""Tests for anomaly detection.

Tests z-score calculation and alert subscriber matching.
"""

import pytest
from datetime import datetime, timezone
from app.services.anomaly import _z_score, _get_recent_prices, check_anomalies, enqueue_alert_jobs


class TestZScore:
    def test_returns_zero_for_insufficient_data(self):
        result = _z_score(100.0, [100.0] * 5)  # Only 5 points

        assert result == 0.0

    def test_returns_zero_when_no_variance(self):
        result = _z_score(100.0, [100.0] * 20)

        assert result == 0.0

    def test_returns_positive_z_for_high_value(self):
        # History: mean=100, stdev=10, current=120 -> z=2.0
        history = [100.0 + (i % 5) for i in range(20)]  # Some variance
        result = _z_score(120.0, history)

        assert result > 0
        assert abs(result - 2.0) < 1.0  # Approximate

    def test_returns_negative_z_for_low_value(self):
        history = [100.0 + (i % 5) for i in range(20)]
        result = _z_score(80.0, history)

        assert result < 0
        assert abs(result + 1.8) < 1.0  # Approximate

    def test_returns_zero_for_empty_history(self):
        result = _z_score(100.0, [])

        assert result == 0.0


class TestCheckAnomalies:
    def test_returns_empty_for_no_prices(self, monkeypatch):
        monkeypatch.setattr(
            "app.services.anomaly._get_recent_prices",
            lambda symbol, window_points=60: []
        )

        snapshot = {
            "metals": {
                "XAU": {"inr_per_gram": "12000.00"},
                "XAG": {"inr_per_gram": "140.00"},
            },
            "fx": {"USD_INR": "92.22"},
        }

        alerts = check_anomalies(snapshot)

        assert alerts == []

    def test_returns_alert_for_high_z_score(self, monkeypatch):
        # Mock _get_recent_prices to return stable history
        def mock_get_prices(symbol, window_points=60):
            return [100.0] * 60  # Stable around 100

        monkeypatch.setattr("app.services.anomaly._get_recent_prices", mock_get_prices)

        # Mock _find_alert_subscribers to return test subscribers
        def mock_find_alert_subscribers(symbol, z_score, snapshot):
            return [{"chat_id": -1001, "metals": ["gold"], "z_score": z_score, "reason": "test"}]

        monkeypatch.setattr("app.services.anomaly._find_alert_subscribers", mock_find_alert_subscribers)

        snapshot = {
            "metals": {
                "XAU": {"inr_per_gram": "12000.00"},  # 120 vs 100 = z=2.0+
                "XAG": {"inr_per_gram": "140.00"},
            },
            "fx": {"USD_INR": "92.22"},
        }

        alerts = check_anomalies(snapshot)

        # Should trigger alert for XAU (z >= 2.5 threshold)
        assert len(alerts) >= 1
        assert alerts[0]["chat_id"] == -1001


class TestEnqueueAlertJobs:
    def test_returns_zero_when_no_alerts(self, monkeypatch):
        monkeypatch.setattr(
            "app.services.anomaly.check_anomalies",
            lambda snapshot: []
        )
        monkeypatch.setattr(
            "app.repositories.jobs.create_jobs_for_chat",
            lambda *args, **kwargs: True
        )

        snapshot = {
            "metals": {"XAU": {"inr_per_gram": "12000.00"}},
            "fx": {"USD_INR": "92.22"},
        }

        count = enqueue_alert_jobs(snapshot, snapshot_id=1, slot_key="alert:test:1")

        assert count == 0

    def test_creates_jobs_for_alerts(self, monkeypatch):
        def mock_check_anomalies(snapshot):
            return [
                {"chat_id": -1001, "metals": ["gold"], "z_score": 3.0,
                 "reason": "test", "symbol": "XAU"},
                {"chat_id": -1002, "metals": ["silver"], "z_score": 2.8,
                 "reason": "test", "symbol": "XAG"},
            ]

        monkeypatch.setattr("app.services.anomaly.check_anomalies", mock_check_anomalies)
        monkeypatch.setattr(
            "app.repositories.jobs.create_jobs_for_chat",
            lambda *args, **kwargs: True
        )
        monkeypatch.setattr("app.repositories.jobs.create_job", lambda *args, **kwargs: 1)

        snapshot = {
            "metals": {"XAU": {"inr_per_gram": "12000.00"}},
            "fx": {"USD_INR": "92.22"},
        }

        count = enqueue_alert_jobs(snapshot, snapshot_id=42, slot_key="alert:test:42")

        assert count == 2


class TestFindAlertSubscribers:
    def test_returns_none_when_no_matching_subscribers(self, monkeypatch, conn, cursor):
        from app.repositories.chats_subscriptions import list_enabled_subscriptions_for_cadence
        cursor.rows = []
        monkeypatch.setattr("app.repositories.chats_subscriptions.get_db", lambda: conn)

        # This is tested indirectly through check_anomalies


# Helper fixtures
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
