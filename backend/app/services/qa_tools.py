"""Read-only Q&A tools for /ask command.

The AI model uses these tools to answer questions about stored prices.
The model does NOT write SQL; it chooses from these parameterised tools.
"""

from datetime import datetime, timezone
from decimal import Decimal
from typing import cast

from app.extensions import get_db


def get_price_at(metal: str, timestamp: datetime) -> dict:
    """Get the nearest stored price for a metal at or before a timestamp.

    Args:
        metal: 'gold' or 'silver' (mapped to XAU/XAG)
        timestamp: The time to look up

    Returns:
        {price_per_gram, price_per_10g, usd_per_oz, reading_time, provider}
    """
    symbol = "XAU" if metal.lower() == "gold" else "XAG"

    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT m.inr_per_gram, m.usd_per_oz, m.provider_updated_at, m.provider
            FROM goldbot.metal_prices m
            JOIN goldbot.price_snapshots s ON s.id = m.snapshot_id
            WHERE m.symbol = %s AND s.captured_at <= %s
            ORDER BY s.captured_at DESC
            LIMIT 1
            """,
            (symbol, timestamp),
        )
        row = cur.fetchone()
        if not row:
            return {"error": f"No price found for {metal} at or before {timestamp.isoformat()}"}

        inr_per_gram = float(row[0])
        usd_per_oz = float(row[1]) if row[1] else None
        reading_time = row[2].isoformat() if row[2] else None
        provider = row[3]

        return {
            "metal": metal,
            "price_per_gram": inr_per_gram,
            "price_per_10g": inr_per_gram * 10,
            "usd_per_oz": usd_per_oz,
            "reading_time": reading_time,
            "provider": provider,
        }
    finally:
        conn.close()


def get_day_summary(metal: str, date: datetime) -> dict:
    """Get open, high, low, close for a metal on a specific date.

    Args:
        metal: 'gold' or 'silver'
        date: The date (will be normalized to midnight)

    Returns:
        {open, high, low, close, date, metal}
    """
    symbol = "XAU" if metal.lower() == "gold" else "XAG"
    date_start = date.date()
    date_end = date_start + __import__("datetime").timedelta(days=1)

    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT m.inr_per_gram, s.captured_at
            FROM goldbot.metal_prices m
            JOIN goldbot.price_snapshots s ON s.id = m.snapshot_id
            WHERE m.symbol = %s
              AND s.captured_at >= %s
              AND s.captured_at < %s
            ORDER BY s.captured_at ASC
            """,
            (symbol, date_start.isoformat(), date_end.isoformat()),
        )

        rows = cur.fetchall()
        if not rows:
            return {"error": f"No data found for {metal} on {date_start.isoformat()}"}

        prices = [(float(r[0]), r[1]) for r in rows]
        opens = prices[0]
        closes = prices[-1]

        highs = max(p[0] for p in prices)
        lows = min(p[0] for p in prices)

        return {
            "metal": metal,
            "date": date_start.isoformat(),
            "open": opens[0],
            "high": highs,
            "low": lows,
            "close": closes[0],
            "open_time": opens[1].isoformat() if opens[1] else None,
            "close_time": closes[1].isoformat() if closes[1] else None,
        }
    finally:
        conn.close()


def get_range_change(metal: str, from_time: datetime, to_time: datetime) -> dict:
    """Get absolute and percentage change for a metal between two times.

    Args:
        metal: 'gold' or 'silver'
        from_time: Start of range
        to_time: End of range

    Returns:
        {metal, from_price, to_price, change, change_percent, from_time, to_time}
    """
    symbol = "XAU" if metal.lower() == "gold" else "XAG"

    conn = get_db()
    try:
        cur = conn.cursor()

        # Get price at from_time
        cur.execute(
            """
            SELECT m.inr_per_gram
            FROM goldbot.metal_prices m
            JOIN goldbot.price_snapshots s ON s.id = m.snapshot_id
            WHERE m.symbol = %s AND s.captured_at <= %s
            ORDER BY s.captured_at DESC
            LIMIT 1
            """,
            (symbol, from_time),
        )
        from_row = cur.fetchone()
        if not from_row:
            return {"error": f"No price found for {metal} at or before {from_time.isoformat()}"}
        from_price = float(from_row[0])

        # Get price at to_time
        cur.execute(
            """
            SELECT m.inr_per_gram
            FROM goldbot.metal_prices m
            JOIN goldbot.price_snapshots s ON s.id = m.snapshot_id
            WHERE m.symbol = %s AND s.captured_at <= %s
            ORDER BY s.captured_at DESC
            LIMIT 1
            """,
            (symbol, to_time),
        )
        to_row = cur.fetchone()
        if not to_row:
            return {"error": f"No price found for {metal} at or before {to_time.isoformat()}"}
        to_price = float(to_row[0])

        change = to_price - from_price
        change_percent = (change / from_price) * 100 if from_price > 0 else 0

        return {
            "metal": metal,
            "from_price": from_price,
            "to_price": to_price,
            "change": change,
            "change_percent": change_percent,
            "from_time": from_time.isoformat(),
            "to_time": to_time.isoformat(),
        }
    finally:
        conn.close()


def get_latest_price(metal: str) -> dict:
    """Get the most recent stored price for a metal.

    Args:
        metal: 'gold' or 'silver'

    Returns:
        {price_per_gram, price_per_10g, usd_per_oz, reading_time, provider}
    """
    symbol = "XAU" if metal.lower() == "gold" else "XAG"

    conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            SELECT m.inr_per_gram, m.usd_per_oz, m.provider_updated_at, m.provider
            FROM goldbot.metal_prices m
            JOIN goldbot.price_snapshots s ON s.id = m.snapshot_id
            WHERE m.symbol = %s
            ORDER BY s.captured_at DESC
            LIMIT 1
            """,
            (symbol,),
        )
        row = cur.fetchone()
        if not row:
            return {"error": f"No price found for {metal}"}

        inr_per_gram = float(row[0])
        usd_per_oz = float(row[1]) if row[1] else None
        reading_time = row[2].isoformat() if row[2] else None
        provider = row[3]

        return {
            "metal": metal,
            "price_per_gram": inr_per_gram,
            "price_per_10g": inr_per_gram * 10,
            "usd_per_oz": usd_per_oz,
            "reading_time": reading_time,
            "provider": provider,
        }
    finally:
        conn.close()
