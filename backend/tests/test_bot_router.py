"""Tests for bot router.

Tests command routing, callback handling, and message processing.
"""

import pytest
from app.bot.router import BotRouter


class TestBotRouter:
    def test_handle_start(self):
        router = BotRouter()
        result = router._handle_start(
            chat_id=-1001234567890,
            username="testuser",
            language="en",
            text="/start",
        )

        assert result["type"] == "message"
        assert result["chat_id"] == -1001234567890
        assert "Welcome" in result["text"]
        assert result["keyboard"] is not None

    def test_handle_subscribe_with_params(self):
        router = BotRouter()
        result = router._handle_subscribe(
            chat_id=-1001234567890,
            username="testuser",
            language="en",
            text="/subscribe gold hourly",
        )

        assert result["type"] == "message"
        assert result["chat_id"] == -1001234567890
        assert "Subscription updated" in result["text"]

    def test_handle_subscribe_defaults(self):
        router = BotRouter()
        result = router._handle_subscribe(
            chat_id=-1001234567890,
            username="testuser",
            language="en",
            text="/subscribe",
        )

        assert result["type"] == "message"
        assert result["chat_id"] == -1001234567890

    def test_handle_price(self):
        router = BotRouter()
        result = router._handle_price(
            chat_id=-1001234567890,
            username="testuser",
            language="en",
            text="/price",
        )

        assert result["type"] == "message"
        assert result["chat_id"] == -1001234567890

    def test_handle_stop(self):
        router = BotRouter()
        result = router._handle_stop(
            chat_id=-1001234567890,
            username="testuser",
            language="en",
            text="/stop",
        )

        assert result["type"] == "message"
        assert result["chat_id"] == -1001234567890
        assert "unsubscribed" in result["text"].lower()

    def test_handle_help(self):
        router = BotRouter()
        result = router._handle_help(
            chat_id=-1001234567890,
            username="testuser",
            language="en",
            text="/help",
        )

        assert result["type"] == "message"
        assert result["chat_id"] == -1001234567890
        assert "Commands" in result["text"]

    def test_handle_ask_current_prices(self, monkeypatch):
        # Mock get_latest_price to return test data
        def mock_get_latest_price(metal):
            return {
                "metal": metal,
                "price_per_gram": 12000.00 if metal == "gold" else 140.00,
                "price_per_10g": 120000.00 if metal == "gold" else 1400.00,
                "usd_per_oz": 834.50 if metal == "gold" else None,
                "reading_time": "2026-12-01T09:50:00+00:00",
                "provider": "test_provider",
            }

        monkeypatch.setattr("app.bot.router.get_latest_price", mock_get_latest_price)

        router = BotRouter()
        result = router._handle_ask(
            chat_id=-1001234567890,
            username="testuser",
            language="en",
            text="/ask current gold price",
        )

        assert result["type"] == "message"
        assert result["chat_id"] == -1001234567890
        assert "Current Prices" in result["text"]

    def test_handle_ask_yesterday(self, monkeypatch):
        # Mock get_day_summary to return test data
        def mock_get_day_summary(metal, date):
            return {
                "metal": metal,
                "date": date.strftime("%Y-%m-%d"),
                "open": 11900.00,
                "high": 12100.00,
                "low": 11800.00,
                "close": 11800.00,
                "open_time": None,
                "close_time": None,
            }

        monkeypatch.setattr("app.bot.router.get_day_summary", mock_get_day_summary)

        router = BotRouter()
        result = router._handle_ask(
            chat_id=-1001234567890,
            username="testuser",
            language="en",
            text="/ask yesterday's gold close",
        )

        assert result["type"] == "message"
        assert "Yesterday" in result["text"]

    def test_handle_ask_price_change(self, monkeypatch):
        # Mock get_range_change to return test data
        def mock_get_range_change(metal, from_time, to_time):
            return {
                "metal": metal,
                "from_price": 11900.00,
                "to_price": 12100.00,
                "change": 200.00,
                "change_percent": 1.68,
                "from_time": from_time.isoformat(),
                "to_time": to_time.isoformat(),
            }

        monkeypatch.setattr("app.bot.router.get_range_change", mock_get_range_change)

        router = BotRouter()
        result = router._handle_ask(
            chat_id=-1001234567890,
            username="testuser",
            language="en",
            text="/ask gold change today",
        )

        assert result["type"] == "message"
        assert "24-Hour Price Change" in result["text"]

    def test_handle_ask_fallback_help(self):
        router = BotRouter()
        result = router._handle_ask(
            chat_id=-1001234567890,
            username="testuser",
            language="en",
            text="/ask what is the meaning of life",
        )

        assert result["type"] == "message"
        assert "can help" in result["text"].lower()


class TestRouteUpdate:
    def test_routes_start_command(self):
        router = BotRouter()
        update = {
            "message": {
                "text": "/start",
                "chat": {"id": -1001234567890, "type": "private"},
                "from": {"username": "testuser", "language_code": "en"},
            }
        }

        responses = router.route_update(update)

        assert len(responses) == 1
        assert responses[0]["type"] == "message"
        assert responses[0]["chat_id"] == -1001234567890
        assert "Welcome" in responses[0]["text"]

    def test_routes_price_command(self):
        router = BotRouter()
        update = {
            "message": {
                "text": "/price",
                "chat": {"id": -1001234567890, "type": "private"},
                "from": {"username": "testuser", "language_code": "en"},
            }
        }

        responses = router.route_update(update)

        assert len(responses) == 1
        assert responses[0]["type"] == "message"
        assert responses[0]["chat_id"] == -1001234567890

    def test_routes_ask_command(self, monkeypatch):
        def mock_get_latest_price(metal):
            return {
                "metal": metal,
                "price_per_gram": 12000.00,
                "price_per_10g": 120000.00,
                "usd_per_oz": 834.50,
                "reading_time": "2026-12-01T09:50:00+00:00",
                "provider": "test",
            }

        monkeypatch.setattr("app.bot.router.get_latest_price", mock_get_latest_price)

        router = BotRouter()
        update = {
            "message": {
                "text": "/ask current price",
                "chat": {"id": -1001234567890, "type": "private"},
                "from": {"username": "testuser", "language_code": "en"},
            }
        }

        responses = router.route_update(update)

        assert len(responses) == 1
        assert responses[0]["type"] == "message"

    def test_returns_empty_for_non_command_message(self):
        router = BotRouter()
        update = {
            "message": {
                "text": "Hello bot!",
                "chat": {"id": -1001234567890, "type": "private"},
                "from": {"username": "testuser", "language_code": "en"},
            }
        }

        responses = router.route_update(update)

        assert responses == []

    def test_updates_chat_on_message(self, monkeypatch):
        called_with = {}

        def mock_upsert_chat(chat_id, chat_type, username, language):
            called_with["chat_id"] = chat_id
            called_with["chat_type"] = chat_type
            called_with["username"] = username
            called_with["language"] = language
            return {"chat_id": chat_id, "status": "active"}

        monkeypatch.setattr("app.bot.router.upsert_chat", mock_upsert_chat)

        router = BotRouter()
        update = {
            "message": {
                "text": "/start",
                "chat": {"id": -1001234567890, "type": "private"},
                "from": {"username": "testuser", "language_code": "en"},
            }
        }

        router.route_update(update)

        assert called_with["chat_id"] == -1001234567890
        assert called_with["chat_type"] == "private"
        assert called_with["username"] == "testuser"
        assert called_with["language"] == "en"

    def test_handles_callback_query(self, monkeypatch):
        router = BotRouter()
        update = {
            "callback_query": {
                "id": "cb123",
                "data": "price",
                "message": {
                    "chat": {"id": -1001234567890, "type": "private"},
                },
            }
        }

        responses = router.route_update(update)

        # Should have callback answer
        assert len(responses) >= 1
        assert any(r["type"] == "callback_answer" for r in responses)

    def test_handles_metal_callback(self, monkeypatch):
        def mock_get_subscription(chat_id):
            return {"chat_id": chat_id, "metals": ["gold"], "cadence": "hourly"}

        monkeypatch.setattr("app.bot.router.get_subscription", mock_get_subscription)

        def mock_upsert_subscription(chat_id, metals, cadence):
            pass

        monkeypatch.setattr("app.bot.router.upsert_subscription", mock_upsert_subscription)

        router = BotRouter()
        update = {
            "callback_query": {
                "id": "cb123",
                "data": "metal_silver",
                "message": {
                    "chat": {"id": -1001234567890, "type": "private"},
                },
            }
        }

        responses = router.route_update(update)

        # Should have callback answer + message
        assert len(responses) >= 1


class TestCallbackHandling:
    def test_subscribe_callback_with_done(self, monkeypatch):
        def mock_get_subscription(chat_id):
            return None  # No existing subscription

        monkeypatch.setattr("app.bot.router.get_subscription", mock_get_subscription)

        router = BotRouter()
        responses = router._handle_subscribe_callback(
            chat_id=-1001234567890,
            done=True,
        )

        assert len(responses) == 1
        assert responses[0]["type"] == "message"
        assert "Subscription updated" in responses[0]["text"]

    def test_settings_callback_toggles_metal(self, monkeypatch):
        def mock_get_subscription(chat_id):
            return {"chat_id": chat_id, "metals": ["gold"], "cadence": "hourly"}

        monkeypatch.setattr("app.bot.router.get_subscription", mock_get_subscription)

        def mock_upsert_subscription(chat_id, metals, cadence):
            pass

        monkeypatch.setattr("app.bot.router.upsert_subscription", mock_upsert_subscription)

        router = BotRouter()
        responses = router._handle_settings_callback(
            chat_id=-1001234567890,
            metal="silver",
        )

        assert len(responses) == 1
        assert "Settings updated" in responses[0]["text"]
