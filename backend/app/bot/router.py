"""Telegram bot command router.

Routes incoming updates to command handlers.
"""

import logging
from typing import Any

from app.bot.handlers import (
    handle_help,
    handle_my_chat_member,
    handle_price,
    handle_start,
    handle_stop,
    handle_subscribe,
    handle_settings,
)
from app.config import Config

log = logging.getLogger(__name__)


class BotRouter:
    """Routes Telegram updates to handlers."""

    def __init__(self):
        self._command_handlers = {
            "/start": self._handle_start,
            "/subscribe": self._handle_subscribe,
            "/price": self._handle_price,
            "/settings": self._handle_settings,
            "/ask": self._handle_ask,
            "/stop": self._handle_stop,
            "/help": self._handle_help,
        }

    def _handle_start(self, chat_id, username, language, text):
        return handle_start(chat_id, "private", username, language)

    def _handle_subscribe(self, chat_id, username, language, text):
        parts = text.split()[1:] if len(text.split()) > 1 else []
        metals = []
        cadence = None

        for part in parts:
            if part.lower() in ("gold", "silver", "both"):
                metals.append(part.lower())
            elif part.lower() in ("10m", "hourly", "open_close", "alerts_only"):
                cadence = part.lower()

        if not metals:
            metals = ["gold", "silver"]
        if not cadence:
            cadence = "hourly"

        return handle_subscribe(chat_id, metals, cadence)

    def _handle_price(self, chat_id, username, language, text):
        return handle_price(chat_id)

    def _handle_settings(self, chat_id, username, language, text):
        parts = text.split()[1:] if len(text.split()) > 1 else []
        metals = []
        cadence = None
        alert_z = None

        for part in parts:
            if part.lower() in ("gold", "silver"):
                metals.append(part.lower())
            elif part.lower() in ("10m", "hourly", "open_close", "alerts_only"):
                cadence = part.lower()
            elif part.replace(".", "").isdigit():
                alert_z = float(part)

        if not metals:
            from app.repositories.chats_subscriptions import get_subscription
            existing = get_subscription(chat_id)
            metals = metals or (existing["metals"] if existing else ["gold", "silver"])

        return handle_settings(chat_id, metals, cadence, alert_z)

    def _handle_ask(self, chat_id, username, language, text):
        from app.services.qa_tools import get_latest_price, get_day_summary, get_range_change

        question = text[5:].strip().lower()
        result_text = _answer_question(question)

        return {
            "type": "message",
            "chat_id": chat_id,
            "text": result_text,
        }

    def _handle_stop(self, chat_id, username, language, text):
        return handle_stop(chat_id)

    def _handle_help(self, chat_id, username, language, text):
        return handle_help(chat_id, language)

    def route_update(self, update: dict) -> list[dict]:
        """Route an update to the appropriate handler.

        Returns a list of response specs (messages to send).
        """
        responses = []

        # Handle my_chat_member updates
        if "my_chat_member" in update:
            chat = update["my_chat_member"].get("chat", {})
            chat_id = chat.get("id")
            status = update["my_chat_member"].get("new_chat_member", {}).get("status")
            if chat_id and status:
                try:
                    handle_my_chat_member(int(chat_id), status)
                except Exception:
                    log.exception("Error handling my_chat_member update")

        # Handle callback queries
        if "callback_query" in update:
            cb = update["callback_query"]
            chat_id = cb.get("message", {}).get("chat", {}).get("id")
            data = cb.get("data", "")

            if data.startswith("metal_"):
                metal = data.split("_")[1]
                return self._handle_subscribe_callback(chat_id, metal)
            elif data.startswith("cadence_"):
                cadence = data.split("_", 1)[1]
                return self._handle_subscribe_callback(chat_id, cadence=cadence)
            elif data == "done":
                return self._handle_subscribe_callback(chat_id, done=True)
            elif data.startswith("toggle_"):
                metal = data.split("_")[1]
                return self._handle_settings_callback(chat_id, metal)
            elif data.startswith("set_cadence_"):
                cadence = data.split("_", 2)[2]
                return self._handle_settings_callback(chat_id, cadence=cadence)
            elif data == "back":
                return [{
                    "type": "message",
                    "chat_id": chat_id,
                    "text": "Return to main menu.",
                    "keyboard": None,  # Will be replaced with main keyboard
                }]

            # Acknowledge callback
            responses.append({
                "type": "callback_answer",
                "callback_id": cb.get("id"),
                "text": "Got it!",
            })

        # Handle messages
        if "message" in update:
            msg = update["message"]
            text = (msg.get("text") or "").strip()
            chat_id = msg.get("chat", {}).get("id")
            chat_type = msg.get("chat", {}).get("type", "private")
            from_data = msg.get("from") or {}
            username = from_data.get("username")
            language = from_data.get("language_code") or "en"

            if not text or not chat_id:
                return responses

            # Handle /ask <question>
            if text.startswith("/ask "):
                question = text[5:].strip()
                if question:
                    resp = self._handle_ask(chat_id, question, username, language)
                    if isinstance(resp, dict):
                        responses.append(resp)
                    elif isinstance(resp, list):
                        responses.extend(resp)
                else:
                    responses.append({
                        "type": "message",
                        "chat_id": chat_id,
                        "text": "Please ask a question after /ask, e.g. /ask silver at yesterday's close?",
                    })
            else:
                # Handle other commands
                for cmd, handler in self._command_handlers.items():
                    if text == cmd or text.startswith(cmd + " "):
                        try:
                            resp = handler(chat_id, username, language, text)
                            if isinstance(resp, dict):
                                responses.append(resp)
                            elif isinstance(resp, list):
                                responses.extend(resp)
                        except Exception:
                            log.exception("Error handling %s command", cmd)
                            responses.append({
                                "type": "message",
                                "chat_id": chat_id,
                                "text": f"Error processing {cmd}. Please try again.",
                            })
                        break

        # Update last_seen_at for the chat
        if "message" in update:
            msg = update["message"]
            chat_id = msg.get("chat", {}).get("id")
            if chat_id:
                from app.repositories.chats_subscriptions import upsert_chat
                from app.repositories.jobs import get_db
                try:
                    chat = upsert_chat(
                        chat_id,
                        msg.get("chat", {}).get("type", "private"),
                        msg.get("from", {}).get("username"),
                        msg.get("from", {}).get("language_code", "en"),
                    )
                except Exception:
                    log.exception("Error updating chat last_seen_at")

        return responses

    def _handle_start(self, chat_id: int, username, language, text) -> dict:
        return handle_start(chat_id, "private", username, language)

    def _handle_subscribe(self, chat_id: int, username, language, text) -> dict:
        parts = text.split()[1:] if len(text.split()) > 1 else []
        metals = []
        cadence = None

        for part in parts:
            if part.lower() in ("gold", "silver", "both"):
                metals.append(part.lower())
            elif part.lower() in ("10m", "hourly", "open_close", "alerts_only"):
                cadence = part.lower()

        if not metals:
            metals = ["gold", "silver"]
        if not cadence:
            cadence = "hourly"

        return handle_subscribe(chat_id, metals, cadence)

    def _handle_price(self, chat_id: int, username, language, text) -> dict:
        return handle_price(chat_id)

    def _handle_settings(self, chat_id: int, username, language, text) -> dict:
        parts = text.split()[1:] if len(text.split()) > 1 else []
        metals = []
        cadence = None
        alert_z = None

        for part in parts:
            if part.lower() in ("gold", "silver"):
                metals.append(part.lower())
            elif part.lower() in ("10m", "hourly", "open_close", "alerts_only"):
                cadence = part.lower()
            elif part.replace(".", "").isdigit():
                alert_z = float(part)

        if not metals:
            sub = handle_subscribe.__wrapped__ if hasattr(handle_subscribe, '__wrapped__') else None
            from app.repositories.chats_subscriptions import get_subscription
            existing = get_subscription(chat_id)
            metals = metals or (existing["metals"] if existing else ["gold", "silver"])

        return handle_settings(chat_id, metals, cadence, alert_z)

def _answer_question(question: str) -> str:
    """Answer a natural language question using read-only tools.

    Uses keyword-based intent detection to select the appropriate tool.
    Falls back to helpful usage instructions when the question is unclear.
    """
    import re
    from datetime import datetime, timedelta, timezone
    from zoneinfo import ZoneInfo

    from app.services.qa_tools import (
        get_latest_price,
        get_day_summary,
        get_range_change,
        get_price_at,
    )

    # Normalize question
    q = question.lower().strip()

    # --- Intent: current/latest price ---
    if any(w in q for w in ["current", "latest", "now", "price today", "today's price",
                              "what's the price", "what is the price", "current price"]):
        return _format_current_prices()

    # --- Intent: yesterday's close or specific date ---
    if "yesterday" in q or "day before" in q:
        return _format_yesterday()

    # Parse specific date: e.g., "gold on dec 1" or "silver 2026-12-01"
    date_match = re.search(r'(?:on|for)\s+(\w+\s+\d{1,2})(?:\s*\?)?$', q)
    if date_match:
        date_str = date_match.group(1)
        try:
            parsed_date = _parse_date_string(date_str)
            if parsed_date:
                return _format_day_summary(q, parsed_date)
        except Exception:
            pass

    # --- Intent: price change ---
    if any(w in q for w in ["change", "moved", "gain", "loss", "up", "down",
                              "how much", "difference", "increased", "decreased"]):
        return _format_price_change(q)

    # --- Intent: specific time price ---
    # e.g., "gold at 10am", "silver this morning", "price at open"
    if any(w in q for w in ["at", "morning", "evening", "open", "close", "noon"]):
        return _format_price_at_time(q)

    # --- Intent: comparison between metals ---
    if "vs" in q or "compared" in q or "difference between" in q:
        return _format_metal_comparison()

    # --- Fallback: help ---
    return (
        "I can help with questions like:\n\n"
        "📊 *Current price:* '/ask current gold price'\n"
        "📅 *Specific date:* '/ask gold on december 1'\n"
        "📈 *Price change:* '/ask gold change today' or '/ask how much did silver move?'\n"
        "⏰ *Specific time:* '/ask gold at 10am' or '/ask silver this morning'\n"
        "🔄 *Comparison:* '/ask gold vs silver' or '/ask difference between gold and silver'\n\n"
        "_I use stored prices only. For real-time data, use /price._"
    )


def _format_current_prices() -> str:
    """Format current/latest prices for gold and silver."""
    gold = get_latest_price("gold")
    silver = get_latest_price("silver")

    if "error" in gold:
        return "I couldn't fetch current prices. Please try again in a moment."

    text = (
        "*📊 Current Prices (Global Spot, INR)*\n\n"
        f"🟡 *Gold 24K:* ₹{gold['price_per_gram']:,.2f}/g  |  ₹{gold['price_per_10g']:,.2f}/10g\n"
        f"⚪ *Silver 999:* ₹{silver['price_per_gram']:,.2f}/g  |  ₹{silver['price_per_10g']:,.2f}/10g\n\n"
        f"🕐 Reading time: {gold['reading_time'] or 'N/A'}\n"
        f"📡 Source: {gold['provider'] or 'N/A'}\n\n"
        "_These are indicative global spot prices converted to INR. "
        "Not MCX futures or retail jeweller rates._"
    )
    return text


def _format_yesterday() -> str:
    """Format yesterday's OHLC summary for gold and silver."""
    yesterday = datetime.now(timezone.utc).date() - timedelta(days=1)
    target = datetime(yesterday.year, yesterday.month, yesterday.day, tzinfo=timezone.utc)

    gold = get_day_summary("gold", target)
    silver = get_day_summary("silver", target)

    if "error" in gold:
        return "I couldn't fetch yesterday's data. Please try again."

    text = (
        f"*📊 Yesterday's Prices ({yesterday.strftime('%B %d, %Y')}, Global Spot, INR)*\n\n"
        f"🟡 *Gold 24K:*\n"
        f"   Open:  ₹{gold['open']:,.2f}/g\n"
        f"   High:  ₹{gold['high']:,.2f}/g\n"
        f"   Low:   ₹{gold['low']:,.2f}/g\n"
        f"   Close: ₹{gold['close']:,.2f}/g\n\n"
        f"⚪ *Silver 999:*\n"
        f"   Open:  ₹{silver['open']:,.2f}/g\n"
        f"   High:  ₹{silver['high']:,.2f}/g\n"
        f"   Low:   ₹{silver['low']:,.2f}/g\n"
        f"   Close: ₹{silver['close']:,.2f}/g\n\n"
        "_These are indicative global spot prices converted to INR._"
    )
    return text


def _format_day_summary(question: str, target_date: datetime) -> str:
    """Format OHLC for a specific date, focusing on the metal mentioned."""
    # Detect which metal the user asked about
    if "gold" in question:
        metal = "gold"
    elif "silver" in question:
        metal = "silver"
    else:
        # Default to both
        return _format_both_metals_for_date(target_date)

    data = get_day_summary(metal, target_date)
    if "error" in data:
        metal_name = "Gold" if metal == "gold" else "Silver"
        return f"I couldn't find {metal_name} data for that date. Please try a different date."

    metal_name = "Gold 24K" if metal == "gold" else "Silver 999"
    emoji = "🟡" if metal == "gold" else "⚪"
    date_str = target_date.strftime('%B %d, %Y')

    text = (
        f"*📊 {metal_name} ({date_str}, Global Spot, INR)*\n\n"
        f"{emoji} *Open:*  ₹{data['open']:,.2f}/g\n"
        f"{emoji} *High:*  ₹{data['high']:,.2f}/g\n"
        f"{emoji} *Low:*   ₹{data['low']:,.2f}/g\n"
        f"{emoji} *Close:* ₹{data['close']:,.2f}/g\n\n"
        f"🕐 Close time: {data.get('close_time') or 'N/A'}\n\n"
        "_These are indicative global spot prices converted to INR._"
    )
    return text


def _format_both_metals_for_date(target_date: datetime) -> str:
    """Format OHLC for both metals on a specific date."""
    gold = get_day_summary("gold", target_date)
    silver = get_day_summary("silver", target_date)

    if "error" in gold:
        return "I couldn't find price data for that date. Please try a different date."

    date_str = target_date.strftime('%B %d, %Y')
    text = (
        f"*📊 Prices ({date_str}, Global Spot, INR)*\n\n"
        f"🟡 *Gold 24K:*\n"
        f"   Open:  ₹{gold['open']:,.2f}/g\n"
        f"   High:  ₹{gold['high']:,.2f}/g\n"
        f"   Low:   ₹{gold['low']:,.2f}/g\n"
        f"   Close: ₹{gold['close']:,.2f}/g\n\n"
        f"⚪ *Silver 999:*\n"
        f"   Open:  ₹{silver['open']:,.2f}/g\n"
        f"   High:  ₹{silver['high']:,.2f}/g\n"
        f"   Low:   ₹{silver['low']:,.2f}/g\n"
        f"   Close: ₹{silver['close']:,.2f}/g\n\n"
        "_These are indicative global spot prices converted to INR._"
    )
    return text


def _format_price_change(question: str) -> str:
    """Format 24-hour price change, optionally focused on a specific metal."""
    now = datetime.now(timezone.utc)
    to_time = now
    from_time = to_time - timedelta(hours=24)

    # Detect which metal(s) the user asked about
    if "gold" in question and "silver" in question:
        metals = ["gold", "silver"]
    elif "gold" in question:
        metals = ["gold"]
    elif "silver" in question:
        metals = ["silver"]
    else:
        metals = ["gold", "silver"]

    changes = {}
    for metal in metals:
        change = get_range_change(metal, from_time, to_time)
        if "error" not in change:
            changes[metal] = change

    if not changes:
        return "I couldn't calculate the price change. Please try again."

    # Build response
    text = "*📈 24-Hour Price Change (Global Spot, INR)*\n\n"

    for metal, data in changes.items():
        pct = data.get("change_percent", 0)
        direction = "📈" if pct >= 0 else "📉"
        metal_name = "Gold 24K" if metal == "gold" else "Silver 999"
        emoji = "🟡" if metal == "gold" else "⚪"

        text += (
            f"{emoji} *{metal_name}:*\n"
            f"   {direction} ₹{data['from_price']:,.2f} → ₹{data['to_price']:,.2f}\n"
            f"   Change: {pct:+,.2f}%\n\n"
        )

    text += "_These are indicative global spot prices converted to INR._"
    return text


def _format_price_at_time(question: str) -> str:
    """Format price at a specific time reference."""
    now = datetime.now(timezone.utc)
    today = now.date()

    # Detect metal
    if "gold" in question:
        metal = "gold"
    elif "silver" in question:
        metal = "silver"
    else:
        metal = "gold"  # Default

    # Detect time reference
    time_ref = None
    if "morning" in question:
        # Morning: ~9:00 AM IST (market open)
        time_ref = datetime(today.year, today.month, today.day, 9, 0, tzinfo=ZoneInfo("Asia/Kolkata"))
    elif "evening" in question:
        # Evening: ~6:00 PM IST
        time_ref = datetime(today.year, today.month, today.day, 18, 0, tzinfo=ZoneInfo("Asia/Kolkata"))
    elif "noon" in question:
        time_ref = datetime(today.year, today.month, today.day, 12, 0, tzinfo=ZoneInfo("Asia/Kolkata"))
    elif "open" in question:
        time_ref = datetime(today.year, today.month, today.day, 9, 0, tzinfo=ZoneInfo("Asia/Kolkata"))
    elif "close" in question:
        time_ref = datetime(today.year, today.month, today.day, 18, 0, tzinfo=ZoneInfo("Asia/Kolkata"))
    else:
        # Try to parse specific time like "10am", "2pm", "14:00"
        time_match = re.search(r'(\d{1,2})(?:am|pm)?', question)
        if time_match:
            hour = int(time_match.group(1))
            is_pm = "pm" in question.lower()
            if hour == 12:
                hour = 0 if not is_pm else 12
            elif is_pm:
                hour += 12
            time_ref = datetime(today.year, today.month, today.day, hour, 0, tzinfo=ZoneInfo("Asia/Kolkata"))

    if not time_ref:
        return "I couldn't determine the time you're asking about. Try something like '/ask gold at 10am'."

    # Convert IST to UTC for query
    time_utc = time_ref.astimezone(timezone.utc)
    price_data = get_price_at(metal, time_utc)

    if "error" in price_data:
        metal_name = "Gold" if metal == "gold" else "Silver"
        return f"I couldn't find {metal_name} price data around that time. Please try a different time."

    metal_name = "Gold 24K" if metal == "gold" else "Silver 999"
    emoji = "🟡" if metal == "gold" else "⚪"

    text = (
        f"*📊 {metal_name} Price (Global Spot, INR)*\n\n"
        f"{emoji} *Price:* ₹{price_data['price_per_gram']:,.2f}/g  |  ₹{price_data['price_per_10g']:,.2f}/10g\n"
        f"🕐 Reading time: {price_data.get('reading_time') or 'N/A'}\n"
        f"📡 Source: {price_data.get('provider') or 'N/A'}\n\n"
        "_These are indicative global spot prices converted to INR._"
    )
    return text


def _format_metal_comparison() -> str:
    """Compare gold and silver prices."""
    gold = get_latest_price("gold")
    silver = get_latest_price("silver")

    if "error" in gold:
        return "I couldn't fetch current prices for comparison. Please try again."

    ratio = gold['price_per_gram'] / silver['price_per_gram'] if silver['price_per_gram'] > 0 else 0

    text = (
        "*🔄 Gold vs Silver Comparison (Global Spot, INR)*\n\n"
        f"🟡 *Gold 24K:* ₹{gold['price_per_gram']:,.2f}/g\n"
        f"⚪ *Silver 999:* ₹{silver['price_per_gram']:,.2f}/g\n\n"
        f"📊 *Gold/Silver Ratio:* {ratio:.1f}:1\n\n"
        f"_It takes {ratio:.1f} grams of silver to equal 1 gram of gold at current prices._\n\n"
        "_These are indicative global spot prices converted to INR._"
    )
    return text


def _parse_date_string(date_str: str) -> datetime | None:
    """Parse a natural language date string like 'december 1' or 'dec 15'."""
    from datetime import datetime
    from zoneinfo import ZoneInfo

    import calendar

    # Map month names to numbers
    month_map = {
        'jan': 1, 'january': 1,
        'feb': 2, 'february': 2,
        'mar': 3, 'march': 3,
        'apr': 4, 'april': 4,
        'may': 5,
        'jun': 6, 'june': 6,
        'jul': 7, 'july': 7,
        'aug': 8, 'august': 8,
        'sep': 9, 'september': 9,
        'oct': 10, 'october': 10,
        'nov': 11, 'november': 11,
        'dec': 12, 'december': 12,
    }

    parts = date_str.lower().split()
    if len(parts) < 2:
        return None

    month_name = parts[0]
    day_str = parts[1].rstrip(',')

    month_num = month_map.get(month_name)
    if not month_num:
        return None

    try:
        day = int(day_str)
    except ValueError:
        return None

    now = datetime.now(ZoneInfo("Asia/Kolkata"))
    # Default to current year, but adjust if date has passed
    year = now.year
    target = datetime(year, month_num, day, tzinfo=ZoneInfo("Asia/Kolkata"))

    # If the date has already passed this year, use next year
    if target < now.replace(tzinfo=None):
        target = datetime(year + 1, month_num, day, tzinfo=ZoneInfo("Asia/Kolkata"))

    return target.astimezone(timezone.utc)

    def _handle_stop(self, chat_id: int, username, language, text) -> dict:
        return handle_stop(chat_id)

    def _handle_help(self, chat_id: int, username, language, text) -> dict:
        return handle_help(chat_id, language)

    def _handle_subscribe_callback(self, chat_id: int, metal=None, cadence=None, done=False) -> list[dict]:
        from app.repositories.chats_subscriptions import get_subscription

        sub = get_subscription(chat_id)
        if not sub:
            metals = ["gold", "silver"]
            cadence = cadence or "hourly"
        else:
            metals = list(sub["metals"])
            cadence = cadence or sub["cadence"]

        if metal:
            if metal in metals:
                metals.remove(metal)
            else:
                metals.append(metal)

        if done:
            upsert_subscription(chat_id, metals, cadence)
            return [{
                "type": "message",
                "chat_id": chat_id,
                "text": f"✅ Subscription updated: {', '.join(m.capitalize() for m in metals)} @ {cadence}",
            }]
        else:
            return [{
                "type": "message",
                "chat_id": chat_id,
                "text": f"Selected: {', '.join(m.capitalize() for m in metals) if metals else 'None'} | Cadence: {cadence}",
                "keyboard": None,  # Will show subscription keyboard
            }]

    def _handle_settings_callback(self, chat_id: int, metal=None, cadence=None) -> list[dict]:
        from app.repositories.chats_subscriptions import get_subscription, upsert_subscription

        sub = get_subscription(chat_id)
        if not sub:
            metals = ["gold", "silver"]
            cadence = cadence or "hourly"
        else:
            metals = list(sub["metals"])
            cadence = cadence or sub["cadence"]

        if metal:
            if metal in metals:
                metals.remove(metal)
            else:
                metals.append(metal)
            upsert_subscription(chat_id, metals, cadence)

        if cadence:
            upsert_subscription(chat_id, metals, cadence)

        return [{
            "type": "message",
            "chat_id": chat_id,
            "text": f"Settings updated: {', '.join(m.capitalize() for m in metals)} @ {cadence}",
        }]
