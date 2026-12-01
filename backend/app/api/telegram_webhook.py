import logging

from flask import Blueprint, abort, jsonify, request

from app.bot.router import BotRouter
from app.config import Config

log = logging.getLogger(__name__)

webhook_bp = Blueprint("telegram_webhook", __name__)
router = BotRouter()


def _verify_webhook_secret() -> bool:
    """Check Telegram's secret header."""
    if not Config.WEBHOOK_PATH_SECRET:
        return False
    header = request.headers.get(Config.WEBHOOK_SECRET_HEADER_KEY)
    return bool(header and header == Config.WEBHOOK_PATH_SECRET)


@webhook_bp.post("/<path:path_secret>")
def telegram_update(path_secret: str):
    """Receive and route Telegram updates."""
    if not Config.WEBHOOK_PATH_SECRET:
        abort(503)
    if path_secret != Config.WEBHOOK_PATH_SECRET:
        abort(404)
    if not _verify_webhook_secret():
        abort(403)

    payload = request.get_json(silent=True) or {}
    update_id = payload.get("update_id")
    log.info("Telegram update received: %s", update_id)

    responses = router.route_update(payload)

    # Send responses via Telegram API
    for resp in responses:
        if resp.get("type") == "message":
            _send_message(resp)
        elif resp.get("type") == "callback_answer":
            _answer_callback(resp)

    handled_commands = []
    for msg in payload.get("message", {}).get("text", "").split():
        if msg.startswith("/"):
            handled_commands.append(msg.split()[0])
            break

    return jsonify({"ok": True, "handled_commands": handled_commands}), 200


def _send_message(resp: dict) -> None:
    """Send a message response via Telegram API."""
    import requests

    token = Config.TELEGRAM_BOT_TOKEN
    if not token:
        log.warning("Cannot send message: TELEGRAM_BOT_TOKEN not configured")
        return

    chat_id = resp.get("chat_id")
    text = resp.get("text")
    keyboard = resp.get("keyboard")

    if not chat_id or not text:
        return

    url = f"https://api.telegram.org/bot{token}/sendMessage"
    payload = {
        "chat_id": chat_id,
        "text": text,
        "parse_mode": "MarkdownV2",
    }

    if keyboard:
        payload["reply_markup"] = keyboard

    try:
        resp_data = requests.post(url, json=payload, timeout=10).json()
        if not resp_data.get("ok"):
            log.warning("Telegram send failed: %s", resp_data.get("description", "unknown"))
    except Exception as e:
        log.exception("Error sending Telegram message: %s", e)


def _answer_callback(resp: dict) -> None:
    """Answer a callback query."""
    import requests

    token = Config.TELEGRAM_BOT_TOKEN
    if not token:
        return

    callback_id = resp.get("callback_id")
    text = resp.get("text", "")

    if not callback_id:
        return

    url = f"https://api.telegram.org/bot{token}/answerCallbackQuery"
    payload = {
        "callback_query_id": callback_id,
        "text": text,
    }

    try:
        requests.post(url, json=payload, timeout=10).json()
    except Exception as e:
        log.exception("Error answering callback: %s", e)
