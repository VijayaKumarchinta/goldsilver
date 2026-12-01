import re
from flask import Blueprint, jsonify
from psycopg2.extras import RealDictCursor
from app.config import Config
from app.extensions import get_db
from app.services.notification_dispatcher import get_notification_status

logs_bp = Blueprint("logs", __name__)


def _require_admin():
    """Reject requests that do not present a matching admin token.

    The logs and admin endpoints expose chat identifiers and delivery status,
    so they are not public in a multi-user deployment.
    """
    from flask import request, jsonify, abort

    provided = request.headers.get("X-Admin-Token")
    if not provided or provided != Config.ADMIN_TOKEN:
        abort(403)


def _iso(value):
    return value.isoformat() if value else None


def _safe_error(value):
    if not value:
        return None
    message = str(value)
    if Config.TELEGRAM_BOT_TOKEN:
        message = message.replace(Config.TELEGRAM_BOT_TOKEN, "[redacted]")
    message = re.sub(r"https?://api\.telegram\.org/bot[^\s/]+", "Telegram API", message)
    return message[:240]


@logs_bp.route("", methods=["GET"])
def list_logs():
    _require_admin()
    delivery = get_notification_status()
    delivery = {
        key: _iso(value) if key.endswith("_at") else value
        for key, value in delivery.items()
    }
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)
        cur.execute("""
            SELECT j.id, j.kind, j.status, j.attempts, j.last_error,
                   j.created_at, j.updated_at, j.sent_at,
                   tc.chat_type, tc.username,
                   s.metals, s.cadence, s.enabled
            FROM notification_jobs j
            JOIN telegram_chats tc ON tc.chat_id = j.chat_id
            LEFT JOIN subscriptions s ON s.chat_id = j.chat_id
            ORDER BY j.id DESC
            LIMIT 50
            """)
        rows = cur.fetchall()

        if not rows:
            return jsonify({"logs": [], "source": "db", **delivery}), 200

        logs = []
        for r in rows:
            note = ""
            if r["status"] == "failed" and r["attempts"] >= 3:
                note = f"Delivery failed after {r['attempts']} attempts"
            elif r["attempts"] > 1:
                note = f"{r['attempts'] - 1} retry"
            logs.append(
                {
                    "id": r["id"],
                    "kind": r["kind"],
                    "chat_type": r["chat_type"],
                    "username": r["username"],
                    "metals": r["metals"],
                    "cadence": r["cadence"],
                    "sub_enabled": r["enabled"],
                    "status": r["status"],
                    "attempts": r["attempts"],
                    "created_at": _iso(r["created_at"]),
                    "updated_at": _iso(r["updated_at"]),
                    "sent_at": _iso(r["sent_at"]) if r["status"] == "sent" else None,
                    "note": note,
                    "last_error": _safe_error(r["last_error"]),
                }
            )
        return jsonify({"logs": logs, "source": "db", **delivery}), 200
    finally:
        conn.close()
