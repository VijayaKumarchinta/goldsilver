"""Tests for Q&A tools.

Tests read-only price lookup tools used by /ask handler.
"""

import pytest
from datetime import datetime, timezone
from app.services.qa_tools import (
    get_price_at,
    get_day_summary,
    get_range_change,
    get_latest_price,
)


class TestGetLatestPrice:
    def test_returns_error_when_no_data(self, monkeypatch):
        # Mock at the module level by patching get_db in qa_tools
        import app.services.qa_tools as qa_tools
        
        class _Cursor:
            def execute(self, *args, **kwargs):
                pass
            def fetchone(self):
                return None

        class _Conn:
            def cursor(self, *args, **kwargs):
                return _Cursor()
            def close(self):
                pass
            
            def __enter__(self):
                return self
            def __exit__(self, *args):
                pass

        original_get_db = qa_tools.get_db
        qa_tools.get_db = lambda: _Conn()
        
        try:
            result = get_latest_price("gold")
        finally:
            qa_tools.get_db = original_get_db

        assert "error" in result
        assert "No price found" in result["error"]

    def test_returns_price_when_data_exists(self, monkeypatch):
        import app.services.qa_tools as qa_tools
        from datetime import datetime, timezone
        
        class _Cursor:
            def execute(self, *args, **kwargs):
                pass
            def fetchone(self):
                # Return proper types: floats and datetime objects
                return (12000.00, 834.50, datetime(2026, 12, 1, 9, 50, tzinfo=timezone.utc), "gold_api")

        class _Conn:
            def cursor(self, *args, **kwargs):
                return _Cursor()
            def close(self):
                pass
            
            def __enter__(self):
                return self
            def __exit__(self, *args):
                pass

        original_get_db = qa_tools.get_db
        qa_tools.get_db = lambda: _Conn()
        
        try:
            result = get_latest_price("gold")
        finally:
            qa_tools.get_db = original_get_db

        assert "error" not in result
        assert result["metal"] == "gold"
        assert result["price_per_gram"] == 12000.00
        assert result["price_per_10g"] == 120000.00
        assert result["usd_per_oz"] == 834.50
        assert result["reading_time"] == "2026-12-01T09:50:00+00:00"
        assert result["provider"] == "gold_api"


class TestGetPriceAt:
    def test_returns_nearest_price_before_timestamp(self, monkeypatch):
        from app.extensions import get_db

        class _Cursor:
            def execute(self, *args, **kwargs):
                pass
            def fetchone(self):
                return (11900.00, 832.00, "2026-12-01T09:00:00+00:00", "gold_api")

        class _Conn:
            def cursor(self, *args, **kwargs):
                return _Cursor()
            def close(self):
                pass

        monkeypatch.setattr("app.extensions.get_db", lambda: _Conn())

        target = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)
        result = get_price_at("gold", target)

        assert "error" not in result
        assert result["price_per_gram"] == 11900.00

    def test_returns_error_for_no_matching_price(self, monkeypatch):
        from app.extensions import get_db

        class _Cursor:
            def execute(self, *args, **kwargs):
                pass
            def fetchone(self):
                return None

        class _Conn:
            def cursor(self, *args, **kwargs):
                return _Cursor()
            def close(self):
                pass

        monkeypatch.setattr("app.extensions.get_db", lambda: _Conn())

        target = datetime(2020, 1, 1, tzinfo=timezone.utc)
        result = get_price_at("gold", target)

        assert "error" in result


class TestGetDaySummary:
    def test_returns_ohlc_for_date(self, monkeypatch):
        from app.extensions import get_db

        class _Cursor:
            def execute(self, *args, **kwargs):
                pass
            def fetchall(self):
                # Multiple readings for the day
                return [
                    (11900.00, "2026-12-01T09:00:00+00:00"),
                    (12000.00, "2026-12-01T12:00:00+00:00"),
                    (12100.00, "2026-12-01T15:00:00+00:00"),
                    (11800.00, "2026-12-01T18:00:00+00:00"),
                ]

        class _Conn:
            def cursor(self, *args, **kwargs):
                return _Cursor()
            def close(self):
                pass

        monkeypatch.setattr("app.extensions.get_db", lambda: _Conn())

        target_date = datetime(2026, 12, 1, tzinfo=timezone.utc)
        result = get_day_summary("gold", target_date)

        assert "error" not in result
        assert result["metal"] == "gold"
        assert result["open"] == 11900.00
        assert result["high"] == 12100.00
        assert result["low"] == 11800.00
        assert result["close"] == 11800.00

    def test_returns_error_for_no_data(self, monkeypatch):
        from app.extensions import get_db

        class _Cursor:
            def execute(self, *args, **kwargs):
                pass
            def fetchall(self):
                return []

        class _Conn:
            def cursor(self, *args, **kwargs):
                return _Cursor()
            def close(self):
                pass

        monkeypatch.setattr("app.extensions.get_db", lambda: _Conn())

        target_date = datetime(2020, 1, 1, tzinfo=timezone.utc)
        result = get_day_summary("gold", target_date)

        assert "error" in result


class TestGetRangeChange:
    def test_returns_change_between_two_times(self, monkeypatch):
        from app.extensions import get_db

        class _Cursor:
            def execute(self, *args, **kwargs):
                pass
            def fetchone(self):
                # First call: from_time price
                if self._call_count == 0:
                    self._call_count += 1
                    return (11900.00,)
                # Second call: to_time price
                return (12100.00,)

        class _Conn:
            def __init__(self):
                self._cursor = _Cursor()
                self._cursor._call_count = 0

            def cursor(self, *args, **kwargs):
                return self._cursor
            def close(self):
                pass

        monkeypatch.setattr("app.extensions.get_db", lambda: _Conn())

        from_time = datetime(2026, 11, 30, tzinfo=timezone.utc)
        to_time = datetime(2026, 12, 1, tzinfo=timezone.utc)
        result = get_range_change("gold", from_time, to_time)

        assert "error" not in result
        assert result["metal"] == "gold"
        assert result["from_price"] == 11900.00
        assert result["to_price"] == 12100.00
        assert result["change"] == 200.00
        assert abs(result["change_percent"] - 1.68) < 0.01  # 200/11900

    def test_returns_error_when_no_from_price(self, monkeypatch):
        from app.extensions import get_db

        class _Cursor:
            def execute(self, *args, **kwargs):
                pass
            def fetchone(self):
                return None

        class _Conn:
            def cursor(self, *args, **kwargs):
                return _Cursor()
            def close(self):
                pass

        monkeypatch.setattr("app.extensions.get_db", lambda: _Conn())

        from_time = datetime(2020, 1, 1, tzinfo=timezone.utc)
        to_time = datetime(2026, 12, 1, tzinfo=timezone.utc)
        result = get_range_change("gold", from_time, to_time)

        assert "error" in result
        assert "No price found" in result["error"]
