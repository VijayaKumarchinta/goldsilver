import logging
from decimal import Decimal
from psycopg2.extras import RealDictCursor
from app.extensions import get_db
from app.services.market_data import _FAMILY_SQL, source_family

log = logging.getLogger(__name__)

# A reading this far from the range's own median is a unit bug in the stored
# row, not a price move (one such row otherwise flattens the whole axis).
OUTLIER_FACTOR = Decimal("5")

# Five-minute snapshots produce 288 points a day. Keep the payload bounded
# while still covering the whole selected range.
MAX_POINTS = {"1D": 288, "7D": 336, "30D": 360}


def _downsample(items: list[dict], max_points: int) -> list[dict]:
    """Keep evenly spaced points, always including the newest reading."""
    if len(items) <= max_points:
        return items
    step = len(items) / (max_points - 1)
    indexes = sorted(
        {int(index * step) for index in range(max_points - 1)} | {len(items) - 1}
    )
    return [items[index] for index in indexes]


def _drop_price_outliers(items: list[dict], symbol: str) -> list[dict]:
    """Blank a metal's value when it is implausible for this range.

    The band is relative to the range's median, so a consistently scaled series
    is never filtered: only a point that disagrees with all its neighbours is.
    """
    values = sorted(item[symbol] for item in items if item[symbol] is not None)
    if len(values) < 3:
        return items
    median = values[len(values) // 2]
    if median <= 0:
        return items
    low, high = median / OUTLIER_FACTOR, median * OUTLIER_FACTOR
    dropped = 0
    cleaned = []
    for item in items:
        value = item[symbol]
        if value is not None and not (low <= value <= high):
            dropped += 1
            item = {**item, symbol: None}
        cleaned.append(item)
    if dropped:
        log.warning(
            "Chart %s: dropped %s implausible reading(s) outside %s-%s",
            symbol,
            dropped,
            low.quantize(Decimal("0.01")),
            high.quantize(Decimal("0.01")),
        )
    return cleaned


def get_chart_history(range_val: str = "7D") -> dict:
    """Return chart time-series from the database.

    range_val: "1D", "7D", or "30D"
    Returns { labels: [...], gold: [...], silver: [...], live: bool }

    Gold is reported per 10 g (inr_per_gram * 10) and silver is
    reported per gram (inr_per_gram). Series are raw readings,
    one point per snapshot timestamp, only where that metal was
    actually recorded. Long ranges are downsampled to MAX_POINTS.

    ``get_latest_snapshot()`` now returns Decimal rates, so the series
    are rounded to two decimals here before they cross the JSON boundary.
    """
    conn = get_db()
    try:
        cur = conn.cursor(cursor_factory=RealDictCursor)

        if range_val == "1D":
            interval = "1 day"
        elif range_val == "7D":
            interval = "7 days"
        else:
            interval = "30 days"

        # Pick the same family the current view is built from so the
        # chart never mixes two different providers into one trace.
        cur.execute("""
            SELECT m.provider FROM goldbot.metal_prices m
            JOIN goldbot.price_snapshots s ON s.id = m.snapshot_id
            ORDER BY s.captured_at DESC LIMIT 1
            """)
        newest = cur.fetchone()
        family_sql = _FAMILY_SQL[source_family(newest["provider"] if newest else None)]
        cur.execute(
            f"""
            SELECT s.captured_at, m.symbol, m.inr_per_gram
            FROM goldbot.price_snapshots s
            JOIN goldbot.metal_prices m ON s.id = m.snapshot_id
            WHERE s.captured_at >= NOW() - (%s)::interval AND {family_sql}
            ORDER BY s.captured_at ASC
            """,
            (interval,),
        )

        rows = cur.fetchall()

        if not rows:
            return {"labels": [], "gold": [], "silver": [], "live": False}

        # Build one point per snapshot, with separate per-metal values.
        by_time: dict[str, dict] = {}
        for r in rows:
            t = r["captured_at"].isoformat().replace("T", " ")
            point = by_time.setdefault(
                t,
                {"time": t, "XAU": None, "XAG": None},
            )
            point[r["symbol"]] = Decimal(str(r["inr_per_gram"]))

        # Chronological order, then bounded evenly across the range.
        sorted_items = sorted(by_time.values(), key=lambda x: x["time"])
        for symbol in ("XAU", "XAG"):
            sorted_items = _drop_price_outliers(sorted_items, symbol)
        sorted_items = _downsample(
            sorted_items, MAX_POINTS.get(range_val, MAX_POINTS["7D"])
        )

        labels = []
        gold_series = []
        silver_series = []

        for item in sorted_items:
            labels.append(item["time"])
            # Flask serialises Decimal as a JSON *string*. The dashboard feeds
            # these series straight into a numeric axis, so convert at the API
            # boundary; a string series renders against a fallback range.
            gold_series.append(
                float((item["XAU"] * 10).quantize(Decimal("0.01")))
                if item["XAU"] is not None
                else None
            )
            silver_series.append(
                float(item["XAG"].quantize(Decimal("0.01")))
                if item["XAG"] is not None
                else None
            )

        return {
            "labels": labels,
            "gold": gold_series,
            "silver": silver_series,
            "live": bool(rows),
        }
    finally:
        conn.close()
