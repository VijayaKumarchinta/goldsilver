"""Z-score anomaly detection for price alerts.

After each valid snapshot, compares the price move against a rolling window
of stored history. A z-score above the threshold enqueues an alert job.
"""

import logging
from datetime import datetime, timezone
from math import sqrt
from statistics import mean, stdev
from typing import cast

from app.config import Config
from app.extensions import get_db
from app.repositories.jobs import create_job, create_jobs_for_chat

log = logging.getLogger(__name__)

_ANOMALY_Z_DEFAULT = 2.5


def _get_recent_prices(symbol: str, window_points: int = 60) -> list[float]:
    """Get recent per-gram prices for a symbol from the database.

    Returns a list of INR per gram values, newest last.
    """
    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT m.inr_per_gram
            FROM goldbot.metal_prices m
            JOIN goldbot.price_snapshots s ON s.id = m.snapshot_id
            WHERE m.symbol = %s
              AND s.captured_at >= NOW() - INTERVAL '24 hours'
            ORDER BY s.captured_at ASC
            LIMIT %s
            """,
            (symbol, window_points),
        )
        return [float(row[0]) for row in cur.fetchall()]
    finally:
        conn.close()


def _z_score(current: float, history: list[float]) -> float:
    """Calculate z-score of current value relative to history.

    z = (current - mean) / stddev
    Returns 0 if not enough data or no variance.
    """
    if len(history) < 10:
        return 0.0

    avg = mean(history)
    if avg == 0:
        return 0.0

    try:
        sd = stdev(history)
        if sd == 0:
            return 0.0
        return (current - avg) / sd
    except Exception:
        return 0.0


def check_anomalies(snapshot: dict) -> list[dict]:
    """Check if current prices are anomalous.

    Returns a list of alert specs for chats that should receive an alert.
    Each spec: {chat_id, metals, z_score, reason}
    """
    alerts = []
    metals = snapshot.get("metals") or {}

    for symbol, metal in metals.items():
        current_price = metal.get("inr_per_gram")
        if current_price is None:
            continue

        try:
            current = float(current_price)
        except (TypeError, ValueError):
            continue

        history = _get_recent_prices(symbol)
        if not history:
            continue

        z = _z_score(current, history)
        if abs(z) >= _ANOMALY_Z_DEFAULT:
            # Find subscribers who want alerts for this metal
            alert_specs = _find_alert_subscribers(symbol, z, snapshot)
            alerts.extend(alert_specs)

    return alerts


def _find_alert_subscribers(symbol: str, z_score: float, snapshot: dict) -> list[dict]:
    """Find enabled alert-only subscribers who should receive this alert."""
    conn = get_db()
    try:
        cur = conn.cursor()
        # Map symbol to human-readable metal name
        metal_name = "gold" if symbol == "XAU" else "silver"

        cur.execute(
            """
            SELECT s.chat_id, s.metals, s.cadence, s.alert_z, c.status
            FROM subscriptions s
            JOIN telegram_chats c ON c.chat_id = s.chat_id
            WHERE s.enabled = TRUE
              AND s.cadence = 'alerts_only'
              AND c.status = 'active'
              AND %s = ANY(s.metals)
            """,
            (metal_name,),
        )

        alerts = []
        for row in cur.fetchall():
            chat_id = row[0]
            metals = row[1]
            user_z = row[3]

            # User's threshold overrides default if set
            threshold = user_z if user_z is not None else _ANOMALY_Z_DEFAULT
            if abs(z_score) >= threshold:
                alerts.append({
                    "chat_id": chat_id,
                    "metals": metals,
                    "z_score": z_score,
                    "reason": f"Price move detected: {metal_name} shifted {abs(z_score):.1f} standard deviations",
                    "symbol": symbol,
                })

        return alerts
    finally:
        conn.close()


def enqueue_alert_jobs(snapshot: dict, snapshot_id: int, slot_key: str) -> int:
    """Check for anomalies and enqueue alert jobs.

    Returns count of alert jobs created.
    """
    alerts = check_anomalies(snapshot)
    if not alerts:
        return 0

    created = 0
    for alert in alerts:
        payload = {
            "type": "alert",
            "z_score": alert["z_score"],
            "reason": alert["reason"],
            "symbol": alert["symbol"],
            "snapshot_id": snapshot_id,
        }
        if create_jobs_for_chat(
            alert["chat_id"],
            snapshot_id,
            "alert",
            slot_key,
            payload,
        ):
            created += 1

    if created:
        log.info("Enqueued %d alert jobs for z-score %.2f", created, alerts[0]["z_score"])

    return created
