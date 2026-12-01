"""Admin stats endpoint for the multi-user bot."""

from flask import Blueprint, jsonify

from app.config import Config
from app.extensions import get_db
from app.repositories.chats_subscriptions import (
    count_subscriptions_by_cadence,
    list_all_subscriptions,
)
from app.repositories.jobs import get_pending_count, get_recent_jobs
from app.services.notification_dispatcher import get_notification_status

admin_bp = Blueprint("admin", __name__)


def _require_admin():
    """Reject requests that do not present a matching admin token."""
    from flask import request, abort

    provided = request.headers.get("X-Admin-Token")
    if not provided or provided != Config.ADMIN_TOKEN:
        abort(403)


@admin_bp.route("/stats", methods=["GET"])
def stats():
    """Admin stats: subscribers, queue depth, fallback rate, recent jobs."""
    _require_admin()

    conn = get_db()
    try:
        cur = conn.cursor()

        # Subscriber counts
        subs_by_cadence = count_subscriptions_by_cadence()
        total_subs = sum(subs_by_cadence.values())

        # Queue stats
        pending = get_pending_count()

        # Notification status
        notif_status = get_notification_status()

        # Active chats
        cur.execute("SELECT COUNT(*) FROM telegram_chats WHERE status = 'active'")
        active_chats = cur.fetchone()[0]

        # Recent jobs for debugging
        recent_jobs = get_recent_jobs(10)

        return jsonify({
            "subscribers": {
                "total": total_subs,
                "by_cadence": subs_by_cadence,
                "active_chats": active_chats,
            },
            "queue": {
                "pending": pending,
                "last_sent_at": notif_status.get("last_sent_at"),
                "last_periodic_sent_at": notif_status.get("last_periodic_sent_at"),
                "next_send_at": notif_status.get("next_send_at"),
                "interval_minutes": notif_status.get("interval_minutes"),
            },
            "recent_jobs": [
                {
                    "id": j["id"],
                    "kind": j["kind"],
                    "status": j["status"],
                    "attempts": j["attempts"],
                    "username": j.get("username"),
                    "created_at": j["created_at"].isoformat() if j["created_at"] else None,
                }
                for j in recent_jobs
            ],
        }), 200
    finally:
        conn.close()
