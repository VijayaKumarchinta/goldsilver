"""Tests for chats_subscriptions repository.

Tests upsert, get, list, and status operations for the multi-user bot.
"""

import pytest
from datetime import datetime, timezone


def _make_chat(chat_id=-1001234567890, username="testuser", chat_type="private", status="active"):
    from psycopg2.extras import RealDictRow
    return RealDictRow([
        ("chat_id", chat_id),
        ("username", username),
        ("chat_type", chat_type),
        ("status", status),
        ("language", "en"),
        ("last_seen_at", datetime.now(timezone.utc)),
        ("created_at", datetime.now(timezone.utc)),
    ])


def _make_subscription(chat_id=-1001234567890, metals=None, cadence="hourly", enabled=True, alert_z=None):
    from psycopg2.extras import RealDictRow
    return RealDictRow([
        ("chat_id", chat_id),
        ("metals", metals or ["gold", "silver"]),
        ("cadence", cadence),
        ("enabled", enabled),
        ("alert_z", alert_z),
    ])


class _Cursor:
    def __init__(self, rows=None):
        self.rows = list(rows) if rows else []
        self.executions = []

    def execute(self, query, *args, **kwargs):
        self.executions.append((query, args))

    def fetchone(self):
        return self.rows[0] if self.rows else None

    def fetchall(self):
        return list(self.rows)

    @property
    def rowcount(self):
        return len(self.rows)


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


@pytest.fixture
def cursor():
    return _Cursor()


@pytest.fixture
def conn(cursor):
    return _Conn(cursor)


@pytest.fixture
def chat_row():
    return _make_chat()


@pytest.fixture
def subscription_row():
    return _make_subscription()


class TestUpsertChat:
    def test_inserts_new_chat(self, monkeypatch, conn, cursor):
        monkeypatch.setattr("app.repositories.chats_subscriptions.get_db", lambda: conn)
        cursor.rows = [_make_chat(-1001234567890, "testuser", "private", "active")]

        from app.repositories.chats_subscriptions import upsert_chat

        result = upsert_chat(-1001234567890, "private", "testuser", "en")

        assert result["chat_id"] == -1001234567890
        assert result["username"] == "testuser"
        assert result["status"] == "active"
        assert conn.committed

    def test_updates_existing_chat(self, monkeypatch, conn, cursor, chat_row):
        cursor.rows = [chat_row]
        monkeypatch.setattr("app.repositories.chats_subscriptions.get_db", lambda: conn)

        from app.repositories.chats_subscriptions import upsert_chat

        result = upsert_chat(-1001234567890, "private", "newuser", "en")

        assert result["username"] == "newuser"
        assert conn.committed

    def test_marks_chat_as_left(self, monkeypatch, conn, cursor, chat_row):
        cursor.rows = [chat_row]
        monkeypatch.setattr("app.repositories.chats_subscriptions.get_db", lambda: conn)

        from app.repositories.chats_subscriptions import set_chat_status

        set_chat_status(-1001234567890, "left")

        assert cursor.executions[-1][0].startswith("UPDATE telegram_chats")
        assert "left" in cursor.executions[-1][0]


class TestUpsertSubscription:
    def test_inserts_new_subscription(self, monkeypatch, conn, cursor):
        monkeypatch.setattr("app.repositories.chats_subscriptions.get_db", lambda: conn)
        cursor.rows = [_make_subscription(-1001234567890, ["gold"], "hourly")]

        from app.repositories.chats_subscriptions import upsert_subscription

        result = upsert_subscription(-1001234567890, ["gold"], "hourly")

        assert result["metals"] == ["gold"]
        assert result["cadence"] == "hourly"
        assert result["enabled"] is True
        assert conn.committed

    def test_updates_existing_subscription(self, monkeypatch, conn, cursor, subscription_row):
        cursor.rows = [subscription_row]
        monkeypatch.setattr("app.repositories.chats_subscriptions.get_db", lambda: conn)

        from app.repositories.chats_subscriptions import upsert_subscription

        result = upsert_subscription(-1001234567890, ["silver"], "10m")

        assert result["metals"] == ["silver"]
        assert result["cadence"] == "10m"
        assert conn.committed

    def test_toggles_enabled(self, monkeypatch, conn, cursor, subscription_row):
        cursor.rows = [subscription_row]
        monkeypatch.setattr("app.repositories.chats_subscriptions.get_db", lambda: conn)

        from app.repositories.chats_subscriptions import upsert_subscription

        result = upsert_subscription(-1001234567890, ["gold"], "hourly", enabled=False)

        assert result["enabled"] is False


class TestGetSubscription:
    def test_returns_none_for_missing_subscription(self, monkeypatch, conn, cursor):
        cursor.rows = []
        monkeypatch.setattr("app.repositories.chats_subscriptions.get_db", lambda: conn)

        from app.repositories.chats_subscriptions import get_subscription

        result = get_subscription(-1001234567890)

        assert result is None

    def test_returns_subscription_for_existing(self, monkeypatch, conn, cursor, subscription_row):
        cursor.rows = [subscription_row]
        monkeypatch.setattr("app.repositories.chats_subscriptions.get_db", lambda: conn)

        from app.repositories.chats_subscriptions import get_subscription

        result = get_subscription(-1001234567890)

        assert result["chat_id"] == -1001234567890
        assert result["metals"] == ["gold", "silver"]
        assert result["cadence"] == "hourly"


class TestListEnabledSubscriptionsForCadence:
    def test_returns_only_enabled_for_cadence(self, monkeypatch, conn, cursor):
        rows = [
            _make_subscription(chat_id=-1001, cadence="hourly", enabled=True),
            _make_subscription(chat_id=-1002, cadence="hourly", enabled=True),
            _make_subscription(chat_id=-1003, cadence="10m", enabled=True),
            _make_subscription(chat_id=-1004, cadence="hourly", enabled=False),
        ]
        cursor.rows = rows
        monkeypatch.setattr("app.repositories.chats_subscriptions.get_db", lambda: conn)

        from app.repositories.chats_subscriptions import list_enabled_subscriptions_for_cadence

        result = list_enabled_subscriptions_for_cadence("hourly")

        assert len(result) == 2
        assert all(r["cadence"] == "hourly" for r in result)
        assert all(r["enabled"] is True for r in result)

    def test_returns_empty_list_when_no_matches(self, monkeypatch, conn, cursor):
        cursor.rows = []
        monkeypatch.setattr("app.repositories.chats_subscriptions.get_db", lambda: conn)

        from app.repositories.chats_subscriptions import list_enabled_subscriptions_for_cadence

        result = list_enabled_subscriptions_for_cadence("alert_only")

        assert result == []


class TestCountSubscriptionsByCadence:
    def test_counts_by_cadence(self, monkeypatch, conn, cursor):
        rows = [
            _make_subscription(chat_id=-1001, cadence="hourly", enabled=True),
            _make_subscription(chat_id=-1002, cadence="hourly", enabled=True),
            _make_subscription(chat_id=-1003, cadence="10m", enabled=True),
        ]
        cursor.rows = rows
        monkeypatch.setattr("app.repositories.chats_subscriptions.get_db", lambda: conn)

        from app.repositories.chats_subscriptions import count_subscriptions_by_cadence

        result = count_subscriptions_by_cadence()

        assert result["hourly"] == 2
        assert result["10m"] == 1
