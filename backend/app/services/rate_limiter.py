"""Token bucket rate limiter for Telegram sending.

Telegram's limits:
- ~1 message/sec in a single chat
- ~20 messages/min in a group
- ~30 messages/sec for bulk notifications

This limiter provides a global bucket that stays under these limits.
"""

import logging
import threading
import time
from collections import deque
from datetime import datetime, timezone

log = logging.getLogger(__name__)


class TokenBucket:
    """A simple token bucket rate limiter.

    Tokens are added at a fixed rate. Each send consumes one token.
    If no token is available, the caller blocks until one is ready.
    """

    def __init__(self, rate_per_sec: float = 25.0):
        self.rate = rate_per_sec
        self._tokens = rate_per_sec  # Start with a full bucket
        self._last_update = time.monotonic()
        self._lock = threading.Lock()

    def acquire(self, timeout: float | None = None) -> bool:
        """Wait for a token and consume it.

        Returns True when a token was acquired.
        If timeout is set and no token becomes available in that time,
        returns False.
        """
        deadline = None
        if timeout is not None:
            deadline = time.monotonic() + timeout

        while True:
            with self._lock:
                now = time.monotonic()
                elapsed = now - self._last_update
                self._tokens = min(self.rate, self._tokens + elapsed * self.rate)
                self._last_update = now

                if self._tokens >= 1.0:
                    self._tokens -= 1.0
                    return True

                # No token available; estimate wait time
                wait = (1.0 - self._tokens) / self.rate

            if deadline is not None and time.monotonic() > deadline:
                return False

            time.sleep(min(wait, 0.1))

    def available(self) -> float:
        """Return approximate tokens available (for monitoring)."""
        with self._lock:
            now = time.monotonic()
            elapsed = now - self._last_update
            self._tokens = min(self.rate, self._tokens + elapsed * self.rate)
            self._last_update = now
            return self._tokens


class GlobalRateLimiter:
    """Global rate limiter shared across all sends.

    Default: 25 tokens/sec, which stays under Telegram's 30 msg/sec bulk limit
    and leaves headroom.
    """

    _instance = None
    _lock = threading.Lock()

    def __new__(cls, rate_per_sec: float = 25.0):
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = super().__new__(cls)
                    cls._instance._bucket = TokenBucket(rate_per_sec)
                    cls._instance._rate = rate_per_sec
        return cls._instance

    def acquire(self, timeout: float | None = None) -> bool:
        """Acquire a token from the global bucket."""
        return self._bucket.acquire(timeout)

    @property
    def rate(self) -> float:
        return self._rate

    @property
    def available_tokens(self) -> float:
        return self._bucket.available()

    def reset(self, rate_per_sec: float | None = None) -> None:
        """Reset the limiter (for tests)."""
        with self._lock:
            if rate_per_sec is not None:
                self._bucket = TokenBucket(rate_per_sec)
                self._rate = rate_per_sec
            else:
                self._bucket = TokenBucket(self._rate)


# Module-level limiter instance
_limiter = None


def get_limiter() -> GlobalRateLimiter:
    """Get or create the global rate limiter."""
    global _limiter
    if _limiter is None:
        from app.config import Config

        rate = float(getattr(Config, "SEND_RATE_PER_SEC", "25"))
        _limiter = GlobalRateLimiter(rate)
    return _limiter


def wait_for_slot(timeout: float = 5.0) -> bool:
    """Wait for a rate-limited slot. Returns True if acquired."""
    return get_limiter().acquire(timeout=timeout)
