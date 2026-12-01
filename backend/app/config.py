import os
from dotenv import load_dotenv

load_dotenv()


class Config:
    DATABASE_URL = os.getenv("DATABASE_URL")
    SECRET_KEY = os.getenv("SECRET_KEY")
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

    # AI automation layer. When enabled, notification text is generated through
    # the generator contract instead of only the price formatter. Today the
    # default generator still formats the price snapshot, but the contract is
    # now the place a real model/provider would be wired.
    AI_MESSAGE_ENABLED = os.getenv("AI_MESSAGE_ENABLED", "0").strip().lower() in ("1", "true", "yes")

    # Multi-user Telegram bot. The webhook endpoint verifies the secret Telegram
    # sends in the configured header; ADMIN_TOKEN protects operational endpoints
    # that expose chat ids and delivery status.
    TELEGRAM_WEBHOOK_SECRET = os.getenv("TELEGRAM_WEBHOOK_SECRET")

    WEBHOOK_PATH_SECRET = os.getenv("WEBHOOK_PATH_SECRET")

    WEBHOOK_SECRET_HEADER_KEY = os.getenv(
        "WEBHOOK_SECRET_HEADER_KEY", "X-Telegram-Bot-Api-Secret-Token"
    )

    ADMIN_TOKEN = os.getenv("ADMIN_TOKEN")

    # Rate limiting for Telegram sends
    SEND_RATE_PER_SEC = float(os.getenv("SEND_RATE_PER_SEC", "25"))

    # Auto-register webhook on startup
    AUTO_SET_WEBHOOK = os.getenv("AUTO_SET_WEBHOOK", "0").strip().lower() in ("1", "true", "yes")

    PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL")

    @classmethod
    def validate(cls):
        """Fail at startup with a named variable instead of inside a request."""
        missing = [
            name for name in ("DATABASE_URL", "SECRET_KEY", "TELEGRAM_BOT_TOKEN") if not getattr(cls, name, None)
        ]
        if missing:
            raise RuntimeError(
                "Missing required environment variables: " + ", ".join(missing)
            )
