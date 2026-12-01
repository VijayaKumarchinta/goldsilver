"""Tests for rate limiter.

Tests the token bucket rate limiter used for Telegram sends.
"""

import time
import pytest
from app.services.rate_limiter import TokenBucket, GlobalRateLimiter, wait_for_slot


class TestTokenBucket:
    def test_acquires_token_when_available(self):
        bucket = TokenBucket(rate_per_sec=10.0)

        # Start with full bucket (10 tokens)
        assert bucket.acquire() is True
        assert bucket.acquire() is True
        assert bucket.available() >= 8.0

    def test_blocks_when_exhausted(self):
        bucket = TokenBucket(rate_per_sec=2.0)

        # Drain the bucket
        bucket.acquire()  # 1 token
        bucket.acquire()  # 1 token, bucket now empty

        # Next acquire should block briefly
        start = time.monotonic()
        result = bucket.acquire(timeout=0.1)
        elapsed = time.monotonic() - start

        # Should acquire a token after waiting for refill
        assert result is True
        assert elapsed >= 0.05  # At least 50ms to refill 1 token at 2/sec

    def test_returns_false_on_timeout(self):
        bucket = TokenBucket(rate_per_sec=0.1)  # Very slow rate

        # Drain and wait for timeout
        bucket.acquire()
        result = bucket.acquire(timeout=0.05)

        assert result is False

    def test_respects_rate_limit(self):
        bucket = TokenBucket(rate_per_sec=10.0)

        # Drain bucket
        for _ in range(10):
            bucket.acquire()

        # Time 10 acquires with timeout
        start = time.monotonic()
        acquired = 0
        for _ in range(10):
            if bucket.acquire(timeout=0.1):
                acquired += 1
        elapsed = time.monotonic() - start

        # Should take at least 1 second to refill 10 tokens at 10/sec
        assert acquired == 10
        assert elapsed >= 0.9  # ~1 second for 10 tokens at 10/sec


class TestGlobalRateLimiter:
    def test_singleton_returns_same_instance(self):
        limiter1 = GlobalRateLimiter()
        limiter2 = GlobalRateLimiter()

        assert limiter1 is limiter2

    def test_acquire_uses_bucket(self):
        limiter = GlobalRateLimiter(rate_per_sec=50.0)

        assert limiter.acquire() is True
        assert limiter.acquire() is True
        assert limiter.available_tokens >= 48.0

    def test_reset_changes_rate(self):
        limiter = GlobalRateLimiter(rate_per_sec=10.0)
        initial_available = limiter.available_tokens

        limiter.reset(rate_per_sec=100.0)

        assert limiter.rate == 100.0
        assert limiter.available_tokens >= 90.0

    def test_reset_without_rate_uses_current_rate(self):
        limiter = GlobalRateLimiter(rate_per_sec=50.0)
        rate = limiter.rate

        limiter.reset()

        assert limiter.rate == rate


class TestWaitForSlot:
    def test_returns_true_when_slot_available(self, monkeypatch):
        limiter = GlobalRateLimiter(rate_per_sec=100.0)
        monkeypatch.setattr("app.services.rate_limiter.get_limiter", lambda: limiter)

        result = wait_for_slot(timeout=1.0)

        assert result is True

    def test_returns_false_on_timeout(self, monkeypatch):
        limiter = GlobalRateLimiter(rate_per_sec=0.1)
        monkeypatch.setattr("app.services.rate_limiter.get_limiter", lambda: limiter)

        result = wait_for_slot(timeout=0.05)

        assert result is False
