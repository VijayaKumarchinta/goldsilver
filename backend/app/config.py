import os
from dotenv import load_dotenv

load_dotenv()


class Config:
    DATABASE_URL = os.getenv("DATABASE_URL")
    SECRET_KEY = os.getenv("SECRET_KEY", "dev")
    TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN")
    TELEGRAM_CHAT_ID = os.getenv("TELEGRAM_CHAT_ID")

    TROY_OUNCE_IN_GRAMS = float(os.getenv("TROY_OUNCE_IN_GRAMS", "31.1035"))
    # How long a live quote may be missing before the dashboard flags the feed.
    FEED_STALE_SECONDS = int(os.getenv("FEED_STALE_SECONDS", "300"))

    # A USD/INR reading outside this band is a broken payload, not a market
    # move, so the live quote is rejected instead of stored.
    MIN_USD_INR = float(os.getenv("MIN_USD_INR", "50"))
    MAX_USD_INR = float(os.getenv("MAX_USD_INR", "150"))

    # Telegram delivery cadence. The scheduler cron, the notification slot
    # identity, the due check and the message's "Next update" all read this one
    # value, so changing the interval here cannot leave them disagreeing.
    UPDATE_INTERVAL_MINUTES = 10

    @classmethod
    def validate(cls):
        """Fail at startup with a named variable instead of inside a request."""
        missing = [
            name for name in ("DATABASE_URL",) if not getattr(cls, name, None)
        ]
        if missing:
            raise RuntimeError(
                "Missing required environment variables: " + ", ".join(missing)
            )
