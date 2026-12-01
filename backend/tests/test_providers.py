"""Live feed behaviour: caching, failure fallback, and quote validation.

These tests are DB-free and network-free: the HTTP client and the provider hook
are replaced with fakes so the failure path is deterministic.
"""

import logging
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from time import monotonic
from types import SimpleNamespace

import pytest
import requests

from app.providers import PROVIDERS, gold_api
from app.providers import fetch_mcx as chain_fetch
from app.services import market_data


class FakeResponse:
    def __init__(self, payload):
        self.payload = payload

    def raise_for_status(self):
        pass

    def json(self):
        return self.payload


def _fake_get(url, **kwargs):
    updated_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    if "/XAU/" in url:
        return FakeResponse(
            {
                "symbol": "XAU",
                "price": 350000.0,
                "exchangeRate": 92.5,
                "updatedAt": updated_at,
            }
        )
    return FakeResponse(
        {
            "symbol": "XAG",
            "price": 4000.0,
            "exchangeRate": 92.5,
            "updatedAt": updated_at,
        }
    )


def _quote(**overrides):
    """A provider quote in the shared shape: INR per 10 g / per kg."""
    quote = {
        "gold": {"price": 124700.0, "expiry": None},
        "silver": {"price": 152498.0, "expiry": None},
        "fx": 92.77,
        "spot": {"XAU": 3666.0, "XAG": 43.86},
        "provider": "gold_api",
        "fetched_at": datetime.now(timezone.utc),
        "cached": False,
    }
    quote.update(overrides)
    return quote


@pytest.fixture(autouse=True)
def reset_provider_cache(monkeypatch):
    monkeypatch.setattr(
        gold_api,
        "_cache",
        {"data": None, "data_at": None, "retry_at": None, "failures": 0},
    )


def test_a_quote_is_cached_between_calls(monkeypatch):
    calls = []

    def counting_get(url, **kwargs):
        calls.append(url)
        return _fake_get(url)

    monkeypatch.setattr(gold_api.requests, "get", counting_get)

    first = gold_api.fetch_mcx()
    second = gold_api.fetch_mcx()

    assert len(calls) == 2  # one XAU + one XAG request, then the cache
    assert first is second
    assert first["cached"] is False
    assert first["fx"] == 92.5
    assert first["gold"]["price"] == pytest.approx(350000.0 * 10 / 31.1035)
    assert first["silver"]["price"] == pytest.approx(4000.0 * 1000 / 31.1035)


def test_quote_uses_oldest_upstream_timestamp(monkeypatch):
    now = datetime.now(timezone.utc)
    gold_updated_at = now - timedelta(seconds=2)
    silver_updated_at = now - timedelta(seconds=1)
    responses = {
        "XAU": {
            "symbol": "XAU",
            "price": 350000.0,
            "exchangeRate": 92.5,
            "updatedAt": gold_updated_at.isoformat(),
        },
        "XAG": {
            "symbol": "XAG",
            "price": 4000.0,
            "exchangeRate": 92.5,
            "updatedAt": silver_updated_at.isoformat(),
        },
    }
    monkeypatch.setattr(
        gold_api.requests,
        "get",
        lambda url, **kwargs: FakeResponse(responses[url.split("/")[-2]]),
    )

    quote = gold_api._request_quote()

    assert quote["fetched_at"] == gold_updated_at


def test_stale_upstream_quote_is_rejected(monkeypatch):
    stale_at = datetime.now(timezone.utc) - timedelta(
        seconds=market_data.Config.FEED_STALE_SECONDS + 1
    )
    updated_at = stale_at.isoformat()
    monkeypatch.setattr(
        gold_api.requests,
        "get",
        lambda url, **kwargs: FakeResponse(
            {
                "symbol": url.split("/")[-2],
                "price": 350000.0,
                "exchangeRate": 92.5,
                "updatedAt": updated_at,
            }
        ),
    )

    with pytest.raises(ValueError, match="quote is stale"):
        gold_api._request_quote()


def test_a_failed_fetch_keeps_the_last_quote_without_claiming_a_new_reading(
    monkeypatch,
):
    monkeypatch.setattr(gold_api.requests, "get", _fake_get)
    first = gold_api.fetch_mcx()

    def failing_get(*args, **kwargs):
        raise requests.ConnectionError("network down")

    monkeypatch.setattr(gold_api.requests, "get", failing_get)
    # Let the fresh-quote window lapse so the next call really retries.
    gold_api._cache["data_at"] -= gold_api.CACHE_SECONDS + 1

    second = gold_api.fetch_mcx()

    assert second["cached"] is True
    assert second["fetched_at"] == first["fetched_at"]
    assert second["gold"] == first["gold"]
    assert second["fx"] == first["fx"]


def test_a_cached_quote_expires_at_the_feed_threshold(monkeypatch):
    monkeypatch.setattr(
        gold_api.requests,
        "get",
        lambda *a, **k: (_ for _ in ()).throw(requests.ConnectionError("down")),
    )
    gold_api._cache.update(
        {
            "data": _quote(),
            "data_at": monotonic() - market_data.Config.FEED_STALE_SECONDS - 1,
            "retry_at": monotonic() + 60,
            "failures": 2,
        }
    )

    assert gold_api.fetch_mcx() is None


def test_cached_quote_expires_when_its_source_timestamp_is_stale(monkeypatch):
    gold_api._cache.update(
        {
            "data": _quote(
                fetched_at=datetime.now(timezone.utc)
                - timedelta(seconds=market_data.Config.FEED_STALE_SECONDS + 1)
            ),
            "data_at": monotonic(),
            "retry_at": monotonic() + 60,
            "failures": 1,
        }
    )

    assert gold_api.fetch_mcx() is None


def test_provider_chain_names_the_source_that_failed(monkeypatch, caplog):
    fake_provider = SimpleNamespace(
        __name__="app.providers.broken_source",
        log=logging.getLogger("app.providers.broken_source"),
        fetch_mcx=lambda: None,
    )
    monkeypatch.setattr("app.providers.PROVIDERS", (fake_provider,))

    with caplog.at_level(logging.WARNING):
        assert chain_fetch() is None

    assert "broken_source: no quote" in caplog.text
    # The old message reported "last error: NoneType", hiding the real cause.
    assert "NoneType" not in caplog.text


def test_only_the_working_provider_is_registered():
    assert [module.__name__ for module in PROVIDERS] == ["app.providers.gold_api"]


def test_live_quote_rejects_a_quote_without_a_comex_reference(monkeypatch):
    # A quote that only carries INR rates used to reach Decimal division by a
    # zero spot price and raise DivisionByZero inside /api/prices/latest.
    monkeypatch.setattr(
        market_data,
        "fetch_mcx_provider",
        lambda: _quote(spot={"XAU": 0.0, "XAG": 0.0}),
    )

    assert market_data._live_quote() is None


def test_live_quote_rejects_an_implausible_usd_inr_rate(monkeypatch):
    monkeypatch.setattr(
        market_data, "fetch_mcx_provider", lambda: _quote(fx=10.0)
    )

    assert market_data._live_quote() is None


def test_live_quote_rejects_a_price_far_from_the_converted_spot(monkeypatch):
    # A provider that returns a rate in the wrong unit (or a corrupt payload)
    # must not be stored and displayed as a price.
    monkeypatch.setattr(
        market_data,
        "fetch_mcx_provider",
        lambda: _quote(spot={"XAU": 0.01, "XAG": 0.01}),
    )

    assert market_data._live_quote() is None


def test_live_quote_carries_the_real_reading_and_freshness(monkeypatch):
    quote = _quote()
    monkeypatch.setattr(market_data, "fetch_mcx_provider", lambda: quote)

    live = market_data._live_quote()

    assert live["fresh"] is True
    assert live["provider"] == "gold_api"
    assert live["fetched_at"] == quote["fetched_at"]
    assert live["metals"]["XAU"]["inr_per_gram"] == Decimal("12470.0")
    assert live["metals"]["XAG"]["inr_per_gram"] == Decimal("152.498")


def test_cached_quote_is_reported_as_not_fresh(monkeypatch):
    monkeypatch.setattr(
        market_data, "fetch_mcx_provider", lambda: _quote(cached=True)
    )

    assert market_data._live_quote()["fresh"] is False


def test_a_recent_broadcast_is_reused_without_refetching(monkeypatch):
    snapshot = _quote()
    monkeypatch.setattr(
        market_data,
        "_price_event",
        {"last": snapshot, "last_at": datetime.now(timezone.utc)},
    )
    monkeypatch.setattr(
        market_data,
        "get_latest_snapshot",
        lambda: pytest.fail("a recent snapshot must not be refetched"),
    )

    assert market_data.current_snapshot() is snapshot


def test_a_stale_broadcast_is_refetched(monkeypatch):
    monkeypatch.setattr(
        market_data,
        "_price_event",
        {
            "last": {"stale": True},
            "last_at": datetime.now(timezone.utc) - timedelta(minutes=5),
        },
    )
    fresh = {"fresh": True}
    monkeypatch.setattr(market_data, "get_latest_snapshot", lambda: fresh)

    assert market_data.current_snapshot() == fresh


def test_broadcast_snapshot_carries_feed_health(monkeypatch):
    # The socket payload is the only live view a dashboard gets, so it must
    # carry the same feed-health block the REST route publishes.
    live = {
        "metals": {
            "XAU": {"inr_per_gram": Decimal("12470.0"), "usd_per_oz": Decimal("3666")},
            "XAG": {"inr_per_gram": Decimal("152.498"), "usd_per_oz": Decimal("43.86")},
        },
        "fx": Decimal("92.77"),
        "provider": "gold_api",
        "fetched_at": datetime.now(timezone.utc),
        "fresh": True,
    }
    monkeypatch.setattr(market_data, "_live_quote", lambda: live)
    monkeypatch.setattr(market_data, "_today_open_per_10g", lambda: {})
    monkeypatch.setattr(market_data, "set_price_event", lambda *a, **k: None)

    snapshot = market_data.get_latest_snapshot()

    assert snapshot["feed"]["threshold_seconds"] == market_data.Config.FEED_STALE_SECONDS
    assert "stale" in snapshot["feed"]


def test_live_source_is_grouped_as_spot():
    assert market_data.source_family("gold_api - spot") == "spot"
    assert market_data.source_family("db") == "mcx"
