"""Live gold / silver + USD/INR in one request.

Source: https://api.gold-api.com/price/{symbol}/{currency}  (free, no key)

The live line is ``/price/{symbol}/{currency}``. The app asks for XAU and
XAG in INR, so the rupee-level fields are global spot converted to INR, not
MCX futures. gold-api.com keeps the timestamp of the reading it held itself
(``updatedAt``), which is the timestamp the dashboard shows rather than the
request time.

The provider returns one quote in the shape every other provider must match:

    {
        "gold": {"price": INR per 10 g, "expiry": None},
        "silver": {"price": INR per kg, "expiry": None},
        "fx": USD/INR,
        "spot": {"XAU": USD/oz, "XAG": USD/oz},
        "provider": "gold_api",
        "fetched_at": <oldest source updatedAt>,
        "cached": bool
    }

The rupee-level fields are derived from the troy-ounce spot price, so the
displayed gold and silver numbers are spot-INR prices. The USD/oz COMEX
reference is the INR spot divided by USD/INR, which is what the Telegram
message and the COMEX line on the dashboard display.
"""

import logging
import random
from datetime import datetime, timezone
from threading import Lock
from time import monotonic

import requests

from app.config import Config

log = logging.getLogger(__name__)

# Conservative ceiling for a free, keyless endpoint: one live read per
# minute keeps the dashboard fed and stays well clear of any shared-egress
# limits (the provider archives the reading it held, so a cached replay is
# still a real timestamp the dashboard can show).
CACHE_SECONDS = 60

# The live URL is rate-limited only by the same shared-egress envelope as
# every other request, so the retry budget is short and capped: a flaky
# connection drops back to the last good quote rather than stalling the feed.
RETRY_BASE_SECONDS = 10
RETRY_MAX_SECONDS = 60
RETRY_JITTER = 0.2

HEADERS = {
    "Accept": "application/json",
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    ),
}

LIVE_URL = "https://api.gold-api.com/price/{symbol}/{currency}"

# troy oz -> grams, from app config (default 31.1035 g)
_ounce = Config.TROY_OUNCE_IN_GRAMS

# perf_counter is monotonic and thread-safe, so two concurrent callers
# cannot read the same stale value; the lock serialises state updates.
_state_lock = Lock()

# Guards "one request in flight" so dashboard requests never queue behind
# another request's HTTP timeout.
_fetch_lock = Lock()

_cache = {"data": None, "data_at": None, "retry_at": None, "failures": 0}


def _into_quote(
    gold_per_10g: float,
    silver_per_kg: float,
    fx: float,
    gold_usd_per_oz: float,
    silver_usd_per_oz: float,
    fetched_at: datetime,
    cached: bool,
) -> dict:
    """Assemble the provider quote into the app's shared shape."""
    return {
        "gold": {"price": gold_per_10g, "expiry": None},
        "silver": {"price": silver_per_kg, "expiry": None},
        "fx": fx,
        "spot": {"XAU": gold_usd_per_oz, "XAG": silver_usd_per_oz},
        "fetched_at": fetched_at,
        "provider": "gold_api",
        "cached": cached,
    }


def _request_quote() -> dict:
    """One pair of gold-api calls. Raises on any failure so the caller owns backoff."""
    gold = _get_price("XAU", "INR")
    silver = _get_price("XAG", "INR")

    fetched_at = min(_source_updated_at(gold), _source_updated_at(silver))
    age_seconds = (datetime.now(timezone.utc) - fetched_at).total_seconds()
    if age_seconds > Config.FEED_STALE_SECONDS:
        raise ValueError(
            f"gold-api quote is stale ({age_seconds:.0f}s old; "
            f"limit {Config.FEED_STALE_SECONDS}s)"
        )

    # gold-api.com returns INR per troy ounce; convert to the app's display
    # units. Gold is shown per 10 g and silver per kg.
    gold_per_10g = gold["price"] * 10 / _ounce
    silver_per_kg = silver["price"] * 1000 / _ounce

    # USD/oz COMEX reference shown on the dashboard and in the Telegram
    # message = INR/oz spot / USD/INR.
    fx = gold["exchangeRate"]
    gold_usd = gold["price"] / fx
    silver_usd = silver["price"] / fx

    return _into_quote(
        gold_per_10g,
        silver_per_kg,
        fx,
        gold_usd,
        silver_usd,
        fetched_at,
        cached=False,
    )


def _source_updated_at(payload: dict) -> datetime:
    """Parse gold-api's UTC reading timestamp rather than the request time."""
    value = payload.get("updatedAt")
    if not isinstance(value, str):
        raise ValueError("gold-api returned no source update timestamp")
    try:
        updated_at = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("gold-api returned an invalid source update timestamp") from exc
    if updated_at.tzinfo is None:
        raise ValueError("gold-api source update timestamp is missing a timezone")
    return updated_at.astimezone(timezone.utc)


def _get_price(symbol: str, currency: str) -> dict:
    """One live read from the gold-api.com price endpoint.

    The live line is ``/price/{symbol}/{currency}``; the app asks for XAU and
    XAG in INR so the rupee-level fields are spot-INR, not MCX futures.
    """
    url = LIVE_URL.format(symbol=symbol, currency=currency)
    response = requests.get(url, headers=HEADERS, timeout=15)
    response.raise_for_status()
    payload = response.json()
    if not isinstance(payload, dict) or payload.get("symbol") != symbol:
        raise ValueError(f"gold-api returned an unusable payload: {payload!r}")
    if not isinstance(payload.get("price"), (int, float)):
        raise ValueError(f"gold-api returned a non-numeric price: {payload!r}")
    return payload


def _quote_is_fresh(data: dict) -> bool:
    fetched_at = data.get("fetched_at")
    if not isinstance(fetched_at, datetime) or fetched_at.tzinfo is None:
        return False
    age_seconds = (datetime.now(timezone.utc) - fetched_at).total_seconds()
    return age_seconds <= Config.FEED_STALE_SECONDS


def _cached_quote_locked(now: float) -> dict | None:
    """Last good quote, marked cached, while it is still worth serving.

    Caller must hold ``_state_lock``.
    """
    data = _cache["data"]
    data_at = _cache["data_at"]
    if data is None or data_at is None:
        return None
    if now - data_at > Config.FEED_STALE_SECONDS:
        return None
    if not _quote_is_fresh(data):
        return None
    return {**data, "cached": True}


def _retry_delay(failures: int) -> float:
    """Exponential backoff with jitter, capped so recovery is never slow."""
    delay = min(RETRY_BASE_SECONDS * 2 ** max(failures - 1, 0), RETRY_MAX_SECONDS)
    return delay * (1 + random.uniform(-RETRY_JITTER, RETRY_JITTER))


def fetch_mcx() -> dict | None:
    """Latest quote, a still-usable cached one, or ``None`` when none is usable.

    A ``cached`` quote keeps its original ``fetched_at`` so callers show the
    real reading time instead of the retry time.
    """
    with _state_lock:
        now = monotonic()
        if (
            _cache["data"] is not None
            and _cache["data_at"] is not None
            and now - _cache["data_at"] < CACHE_SECONDS
            and _quote_is_fresh(_cache["data"])
        ):
            return _cache["data"]
        if _cache["retry_at"] is not None and now < _cache["retry_at"]:
            return _cached_quote_locked(now)
        if not _fetch_lock.acquire(blocking=False):
            return _cached_quote_locked(now)

    try:
        quote = _request_quote()
    except Exception as exc:  # network, 429, malformed payload
        with _state_lock:
            _cache["failures"] += 1
            delay = _retry_delay(_cache["failures"])
            _cache["retry_at"] = monotonic() + delay
            log.warning(
                "gold-api quote failed (retrying in %.0fs): %s: %s",
                delay,
                type(exc).__name__,
                str(exc)[:200],
            )
            return _cached_quote_locked(monotonic())
    finally:
        _fetch_lock.release()

    with _state_lock:
        _cache["data"] = quote
        _cache["data_at"] = monotonic()
        _cache["retry_at"] = None
        _cache["failures"] = 0
    return quote


if __name__ == "__main__":
    quote = fetch_mcx()
    if not quote:
        raise SystemExit("Market data unavailable")
    print(f"GOLD  {quote['gold']['price']:,.2f} Rs per 10 g")
    print(f"SILVER {quote['silver']['price']:,.2f} Rs per kg")
    print(f"USD/INR {quote['fx']:.4f}")
    print(
        f"COMEX gold {quote['spot']['XAU']:,.2f} USD/oz, "
        f"silver {quote['spot']['XAG']:,.2f} USD/oz"
    )
