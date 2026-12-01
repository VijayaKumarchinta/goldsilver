import requests
from app.config import Config
from app.messaging.base import Sender


class TelegramSender(Sender):
    def send(self, identifier: str, text: str) -> dict:
        """Send one formatted Telegram message to the configured destination.

        This is the production Telegram channel: it does not depend on any local
        desktop service. If the market is closed, it still sends the latest saved
        snapshot, but the message now says that directly instead of implying the
        service is running on the laptop.
        """
        if not Config.TELEGRAM_BOT_TOKEN:
            return {"ok": False, "detail": "TELEGRAM_BOT_TOKEN not configured"}

        if not isinstance(text, str) or not text.strip():
            return {"ok": False, "detail": "message_text_empty"}

        url = f"https://api.telegram.org/bot{Config.TELEGRAM_BOT_TOKEN}/sendMessage"

        try:
            resp = requests.post(
                url,
                json={
                    "chat_id": identifier,
                    "text": text,
                    "parse_mode": "MarkdownV2",
                    "disable_web_page_preview": True,
                },
                timeout=15,
            )
            body = resp.json()
            if resp.ok and body.get("ok"):
                return {"ok": True, "detail": "sent"}
            payload = {
                "ok": False,
                "detail": f"telegram_http_{resp.status_code}: {body.get('description', 'no description')}",
            }
            retry_after = (body.get("parameters") or {}).get("retry_after")
            if retry_after is not None:
                payload["retry_after"] = retry_after
            return payload
        except requests.RequestException as e:
            detail = str(e).replace(url, "Telegram API endpoint")
            detail = detail.replace(Config.TELEGRAM_BOT_TOKEN, "[redacted]")
            return {
                "ok": False,
                "detail": f"telegram_request_error: {type(e).__name__}: {detail}",
            }
