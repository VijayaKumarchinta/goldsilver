"""Telegram bot command handlers.

Routes incoming commands to appropriate handlers.
"""

import logging
from datetime import datetime, timezone
from typing import cast

from app.config import Config
from app.repositories.chats_subscriptions import (
    get_chat,
    get_subscription,
    set_chat_status,
    upsert_chat,
    upsert_subscription,
)
from app.repositories.jobs import create_job
from app.repositories.prices import get_latest
from app.services.message_formatter import format_price_message, message_safe_snapshot

log = logging.getLogger(__name__)


def handle_start(chat_id: int, chat_type: str, username: str | None, language: str) -> dict:
    """Handle /start command.

    Creates/updates the chat and subscription, returns a welcome message spec.
    """
    chat = upsert_chat(chat_id, chat_type, username, language)

    # Create a default subscription if none exists
    sub = get_subscription(chat_id)
    if not sub:
        upsert_subscription(chat_id, ["gold", "silver"], "hourly")
        sub = get_subscription(chat_id)

    log.info("User %s started the bot (chat_id=%s, type=%s)", username or chat_id, chat_id, chat_type)

    return {
        "type": "message",
        "chat_id": chat_id,
        "text": _welcome_text(language),
        "keyboard": _main_keyboard(),
    }


def handle_subscribe(chat_id: int, metals: list[str] | None = None, cadence: str | None = None) -> dict:
    """Handle /subscribe command.

    Creates or updates the user's subscription.
    """
    sub = get_subscription(chat_id)
    if sub:
        metals = metals or sub["metals"]
        cadence = cadence or sub["cadence"]
    else:
        metals = metals or ["gold", "silver"]
        cadence = cadence or "hourly"

    upsert_subscription(chat_id, metals, cadence)

    log.info("User %s subscribed to %s (%s)", chat_id, metals, cadence)

    return {
        "type": "message",
        "chat_id": chat_id,
        "text": _subscription_text(metals, cadence),
        "keyboard": _subscription_keyboard(),
    }


def handle_price(chat_id: int, metals: list[str] | None = None) -> dict:
    """Handle /price command - show current prices."""
    metals = metals or ["gold", "silver"]

    try:
        latest = get_latest()
        if not latest:
            return {
                "type": "message",
                "chat_id": chat_id,
                "text": "No price data available right now. Please try again in a moment.",
            }

        # Build price message from latest snapshot
        text = format_price_message(latest, "periodic_update")
        return {
            "type": "message",
            "chat_id": chat_id,
            "text": text,
        }
    except Exception as e:
        log.exception("Error getting price for /price command")
        return {
            "type": "message",
            "chat_id": chat_id,
            "text": f"Error getting prices: {e}",
        }


def handle_settings(chat_id: int, metals: list[str] | None = None,
                    cadence: str | None = None, alert_z: float | None = None) -> dict:
    """Handle /settings command - update user preferences."""
    sub = get_subscription(chat_id)

    if not sub:
        # Create a subscription if none exists
        metals = metals or ["gold", "silver"]
        cadence = cadence or "hourly"
        upsert_subscription(chat_id, metals, cadence, alert_z)
    else:
        metals = metals or sub["metals"]
        cadence = cadence or sub["cadence"]
        alert_z = alert_z if alert_z is not None else sub.get("alert_z")
        upsert_subscription(chat_id, metals, cadence, alert_z)

    sub = get_subscription(chat_id)
    return {
        "type": "message",
        "chat_id": chat_id,
        "text": _settings_text(sub),
        "keyboard": _settings_keyboard(),
    }


def handle_stop(chat_id: int) -> dict:
    """Handle /stop command - unsubscribe and mark chat as left."""
    set_chat_status(chat_id, "left")

    log.info("User %s stopped the bot", chat_id)

    return {
        "type": "message",
        "chat_id": chat_id,
        "text": "You have been unsubscribed. To rejoin, send /start anytime.",
    }


def handle_help(chat_id: int, language: str = "en") -> dict:
    """Handle /help command - show command list."""
    return {
        "type": "message",
        "chat_id": chat_id,
        "text": _help_text(language),
        "keyboard": _main_keyboard(),
    }


def handle_my_chat_member(chat_id: int, status: str) -> None:
    """Handle my_chat_member updates (bot added/removed from chat)."""
    if status == "left" or status == "kicked":
        set_chat_status(chat_id, "left")
        log.info("Bot removed from chat %s", chat_id)
    elif status == "member":
        upsert_chat(chat_id, "private", None, "en")  # Default type, will be updated
        log.info("Bot added to chat %s", chat_id)


# --- Text templates ---

def _welcome_text(language: str = "en") -> str:
    if language != "en":
        return "Welcome to GoldSilver Bot! Use /help to see available commands."

    return (
        "📊 *GoldSilver Bot*\n\n"
        "Welcome! I'll keep you updated with live gold and silver prices in India (INR).\n\n"
        "_Prices are global spot converted to INR, not MCX futures or retail jeweller rates._"
    )


def _subscription_text(metals: list[str], cadence: str) -> str:
    metal_list = "\n".join(f"• {m.capitalize()}" for m in metals)
    cadence_display = {
        "10m": "Every 10 minutes",
        "hourly": "Every hour",
        "open_close": "At market open and close",
        "alerts_only": "Only when significant moves detected",
    }.get(cadence, cadence)

    return (
        f"✅ *Subscription updated*\n\n"
        f"You'll receive:\n{metal_list}\n"
        f"Frequency: {cadence_display}\n\n"
        f"Use /settings to change your preferences, or /stop to unsubscribe."
    )


def _settings_text(sub: dict) -> str:
    metals = ", ".join(m.capitalize() for m in sub.get("metals", ["gold", "silver"]))
    cadence_display = {
        "10m": "Every 10 minutes",
        "hourly": "Every hour",
        "open_close": "At market open and close",
        "alerts_only": "Only on significant moves",
    }.get(sub.get("cadence", "hourly"), sub.get("cadence", "hourly"))

    alert_z = sub.get("alert_z")
    alert_text = f", Alert sensitivity: {alert_z}x" if alert_z else ", Alert sensitivity: default"

    return (
        f"🔧 *Your settings*\n\n"
        f"Metals: {metals}\n"
        f"Frequency: {cadence_display}{alert_text}\n\n"
        f"Use /settings with options to change, or /stop to unsubscribe."
    )


def _help_text(language: str = "en") -> str:
    if language != "en":
        return "Use /start to begin, /subscribe to set up, /price for current rates, /stop to unsubscribe."

    return (
        "📖 *Commands*\n\n"
        "/start - Start the bot and set up your subscription\n"
        "/subscribe - Choose metals and update frequency\n"
        "/price - Get current gold and silver prices\n"
        "/settings - Change your preferences\n"
        "/ask <question> - Ask about prices (e.g., 'silver at yesterday's close?')\n"
        "/stop - Unsubscribe and leave\n"
        "/help - Show this help\n\n"
        "_Prices are INR per gram and per 10g, from global spot markets._"
    )


# --- Keyboards ---

def _main_keyboard() -> dict:
    """Main menu keyboard."""
    return {
        "inline_keyboard": [
            [{"text": "📊 Current Price", "callback_data": "price"}],
            [{"text": "⚙️ Settings", "callback_data": "settings"}],
            [{"text": "📖 Help", "callback_data": "help"}],
        ]
    }


def _subscription_keyboard() -> dict:
    """Subscription options keyboard."""
    return {
        "inline_keyboard": [
            [
                {"text": "💰 Gold", "callback_data": "metal_gold"},
                {"text": "🥈 Silver", "callback_data": "metal_silver"},
            ],
            [
                {"text": "10 min", "callback_data": "cadence_10m"},
                {"text": "Hourly", "callback_data": "cadence_hourly"},
                {"text": "Open/Close", "callback_data": "cadence_open_close"},
            ],
            [{"text": "Done ✓", "callback_data": "done"}],
        ]
    }


def _settings_keyboard() -> dict:
    """Settings options keyboard."""
    return {
        "inline_keyboard": [
            [
                {"text": "💰 Gold", "callback_data": "toggle_gold"},
                {"text": "🥈 Silver", "callback_data": "toggle_silver"},
            ],
            [
                {"text": "10 min", "callback_data": "set_cadence_10m"},
                {"text": "Hourly", "callback_data": "set_cadence_hourly"},
                {"text": "Open/Close", "callback_data": "set_cadence_open_close"},
            ],
            [{"text": "Back 🔙", "callback_data": "back"}],
        ]
    }
