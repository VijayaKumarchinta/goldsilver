"""Focused tests for the dashboard's intended contracts.

These tests are deliberately DB-free: they cover deterministic calculations and
the scheduler health contract that regressed when the blueprint imported
``_scheduler`` by value.
"""

from datetime import datetime, timezone
from decimal import Decimal
from zoneinfo import ZoneInfo

from flask import Flask

from app.api import prices as prices_api
from app.api.health import health_bp
from app.repositories.history import MAX_POINTS, _downsample, _drop_price_outliers
from app.services.market_data import _FAMILY_SQL, _market_open_now
from app.scheduler import manager
from app.services import notification_dispatcher as dispatcher
from app.services.notification_dispatcher import _next_cron_slot_ist
from app.services.message_formatter import _next_ist_load, format_price_message
from app.services.rates import KARAT_FACTORS, STATE_DATA, purity_rows, state_rows


def test_downsample_keeps_newest_and_respects_cap():
    items = [{"time": str(i)} for i in range(1000)]
    sampled = _downsample(items, MAX_POINTS["1D"])
    assert len(sampled) <= MAX_POINTS["1D"]
    assert sampled[-1] == items[-1]


def test_family_filter_stays_grouped_after_and():
    # Callers append the family clause after an AND. A bare clause made SQL
    # bind that AND to the first OR term only, so the live '%MCX GOLD%' rows
    # ignored the 1D/7D/30D time window and every range returned all history.
    for family, clause in _FAMILY_SQL.items():
        assert clause.startswith("(") and clause.endswith(")"), family


def test_chart_blanks_a_single_implausible_reading():
    # One row stored 100x too low used to stretch the axis so far that a day
    # of real prices rendered as a flat line.
    values = ["110000", "110500", "1093", "110200", "110800"]
    items = [
        {"time": str(index), "XAU": Decimal(value), "XAG": Decimal("150")}
        for index, value in enumerate(values)
    ]

    cleaned = _drop_price_outliers(items, "XAU")

    assert cleaned[2]["XAU"] is None
    assert all(item["XAU"] is not None for index, item in enumerate(cleaned) if index != 2)
    # A consistently scaled series is left alone.
    consistent = [{"XAU": Decimal(v), "XAG": None} for v in ("110000", "110500")]
    assert _drop_price_outliers(consistent, "XAU") == consistent


def test_downsample_is_identity_below_cap():
    items = [{"time": str(i)} for i in range(10)]
    assert _downsample(items, 288) == items


def test_purity_rows_match_karat_factors():
    rows = purity_rows(Decimal("120000"), Decimal("1400"))
    by_label = {row["label"]: row for row in rows}

    assert by_label["Gold 24K"]["per_lot"] == "120000.00"
    assert by_label["Gold 24K"]["per_gram"] == "12000.00"
    expected_22k = (Decimal("120000") * KARAT_FACTORS["22K"]).quantize(Decimal("0.01"))
    assert by_label["Gold 22K"]["per_lot"] == str(expected_22k)
    assert by_label["Silver 999"]["per_lot"] == "1400.00"
    assert by_label["Silver 999"]["per_gram"] == "140.00"


def test_state_rows_cover_every_configured_state():
    rows = state_rows(Decimal("120000"), Decimal("1400"))
    assert len(rows) == len(STATE_DATA)
    assert {row["state"] for row in rows} == {state for state, _ in STATE_DATA}
    # diff_pct is the 24K-vs-22K spread: (1 - 0.916) / 1 * 100 = 8.40%.
    assert all(row["diff_pct"] == "8.40" for row in rows)


def test_next_send_is_aligned_to_the_telegram_interval():
    # 'Next send' uses the same IST slots as the cron (every
    # Config.UPDATE_INTERVAL_MINUTES, 10 by default). A moment on a slot lands
    # as itself; anything after it rolls forward to the next slot.
    assert _next_cron_slot_ist(
        datetime(2026, 11, 25, 14, 6, tzinfo=timezone.utc)
    ) == datetime(2026, 11, 25, 14, 10, tzinfo=timezone.utc)
    assert _next_cron_slot_ist(
        datetime(2026, 11, 25, 14, 36, tzinfo=timezone.utc)
    ) == datetime(2026, 11, 25, 14, 40, tzinfo=timezone.utc)
    assert _next_cron_slot_ist(
        datetime(2026, 11, 25, 14, 30, tzinfo=timezone.utc)
    ) == datetime(2026, 11, 25, 14, 30, tzinfo=timezone.utc)


def test_next_send_never_rolls_back_a_slot_the_utc_clock_is_inside():
    # 19:30:59 UTC is 01:00:59 IST: the 01:00 slot is still current, so the
    # next slate is 01:10 IST (19:40 UTC), never the slot behind it.
    assert _next_cron_slot_ist(
        datetime(2026, 11, 25, 19, 30, 59, tzinfo=timezone.utc)
    ) == datetime(2026, 11, 25, 19, 30, tzinfo=timezone.utc)
    # 14:21 UTC is 19:51 IST, mid-slot: the next slate is 20:00 IST (14:30 UTC).
    assert _next_cron_slot_ist(
        datetime(2026, 11, 25, 14, 21, tzinfo=timezone.utc)
    ) == datetime(2026, 11, 25, 14, 30, tzinfo=timezone.utc)

def test_latest_does_not_label_a_saved_fallback_as_live(monkeypatch):
    fallback = {
        "captured_at": "2026-11-25T08:00:00+00:00",
        "market_open": True,
        "metals": {
            "XAU": {
                "inr_per_gram": 11991.8,
                "usd_per_oz": 3481.6,
                "open_per_10g": 120000.0,
                "updated_at": "2026-11-25T08:00:00+00:00",
                "source": "MCX GOLD",
                "live": False,
            },
            "XAG": {
                "inr_per_gram": 140.16,
                "usd_per_oz": 39.24,
                "open_per_10g": 1400.0,
                "updated_at": "2026-11-25T08:00:00+00:00",
                "source": "MCX SILVER",
                "live": False,
            },
        },
        "fx": {"USD_INR": 92.22},
    }
    monkeypatch.setattr(prices_api, "current_snapshot", lambda: fallback)

    app = Flask(__name__)
    app.register_blueprint(prices_api.prices_bp, url_prefix="/api/prices")
    payload = app.test_client().get("/api/prices/latest").get_json()

    assert payload["gold"]["live"] is False
    assert payload["silver"]["live"] is False


def test_purity_and_states_survive_the_decimal_rate_snapshot(monkeypatch):
    # Every path through get_latest_snapshot() now returns Decimal rates:
    # the live provider returns Decimal and the saved-price fallback stores
    # exactly what PostgreSQL handed back. The rate helpers do Decimal
    # arithmetic, so callers never need to coerce.
    fallback = {
        "captured_at": "2026-11-26T06:25:00+00:00",
        "market_open": True,
        "metals": {
            "XAU": {
                "inr_per_gram": Decimal("11991.8"),
                "usd_per_oz": Decimal("3481.6"),
                "live": False,
            },
            "XAG": {
                "inr_per_gram": Decimal("140.16"),
                "usd_per_oz": Decimal("39.24"),
                "live": False,
            },
        },
        "fx": {"USD_INR": Decimal("92.22")},
    }
    monkeypatch.setattr(prices_api, "current_snapshot", lambda: fallback)

    app = Flask(__name__)
    app.register_blueprint(prices_api.prices_bp, url_prefix="/api/prices")
    client = app.test_client()

    purity = client.get("/api/prices/purity")
    assert purity.status_code == 200
    payload = purity.get_json()
    assert payload["gold_24k_per_10g"] == "119918.00"
    by_label = {row["label"]: row for row in payload["purity"]}
    assert by_label["Gold 24K"]["per_gram"] == "11991.80"
    assert by_label["Silver 999"]["per_gram"] == "140.16"

    states = client.get("/api/prices/states")
    assert states.status_code == 200
    assert states.get_json()["gold_24k_per_10g"] == "119918.00"


def test_purity_rows_accepts_integer_inputs():
    # A JSON/DB boundary may hand us plain ints (Flask serialises Decimal as
    # str and PostgreSQL integer columns come back as int). The purity rows
    # must not raise AttributeError: 'int' object has no attribute 'quantize'.
    rows = purity_rows(120000, 1400)
    assert rows[0]["per_gram"] == "12000.00"
    assert rows[3]["per_gram"] == "140.00"


def test_next_update_is_never_a_time_that_already_passed():
    ist = ZoneInfo("Asia/Kolkata")
    # 10:07 must advertise 10:10, not the slot boundary that already passed.
    assert _next_ist_load(datetime(2026, 11, 25, 10, 7, 30, tzinfo=ist)).endswith(
        "10:10 AM IST"
    )
    # A :58 reading must roll over the hour instead of repeating 10:55.
    assert _next_ist_load(datetime(2026, 11, 25, 10, 58, tzinfo=ist)).endswith(
        "11:00 AM IST"
    )
    assert _next_ist_load(datetime(2026, 12, 1, 15, 13, 30, tzinfo=ist)).endswith(
        "03:20 PM IST"
    )
    assert _next_ist_load(datetime(2026, 12, 1, 15, 20, tzinfo=ist)).endswith(
        "03:30 PM IST"
    )


def test_market_hours_follow_the_spot_week_not_mcx_hours():
    utc = timezone.utc
    # Monday 03:00 UTC is 08:30 IST: spot is open, MCX hours said closed.
    assert _market_open_now(datetime(2026, 11, 23, 3, 0, tzinfo=utc)) is True
    # Daily settlement break.
    assert _market_open_now(datetime(2026, 11, 23, 21, 30, tzinfo=utc)) is False
    assert _market_open_now(datetime(2026, 11, 23, 22, 30, tzinfo=utc)) is True
    # Friday close and the weekend.
    assert _market_open_now(datetime(2026, 11, 27, 21, 30, tzinfo=utc)) is False
    assert _market_open_now(datetime(2026, 11, 28, 12, 0, tzinfo=utc)) is False
    # Sunday evening reopen.
    assert _market_open_now(datetime(2026, 11, 29, 21, 0, tzinfo=utc)) is False
    assert _market_open_now(datetime(2026, 11, 29, 22, 0, tzinfo=utc)) is True


def test_price_message_is_short_and_keeps_the_key_numbers():
    snapshot = {
        "captured_at": "2026-11-25T14:06:00+00:00",
        "metals": {
            "XAU": {
                "inr_per_gram": "11991.80",
                "usd_per_oz": 3506.1,
                "source": "MCX GOLD",
            },
            "XAG": {
                "inr_per_gram": "140.16",
                "usd_per_oz": 39.78,
                "source": "MCX SILVER",
            },
        },
        "fx": {"USD_INR": "92.22"},
    }
    message = format_price_message(snapshot, "periodic_update")

    plain = message.replace("\\", "")
    assert plain.startswith("Gold & Silver Update")
    assert "Gold 24K" in plain and "11,991.80" in plain
    assert "Silver 999" in plain and "140.16" in plain
    assert "USD/INR" in plain and "92.22" in plain
    assert "Next update at" in plain
    assert "Updated" not in plain
    assert "COMEX" not in plain
    assert "GST" not in plain
    assert "Source" not in plain


def test_dispatch_sends_to_chat_identifier_not_local_row_id(monkeypatch):
    chat_id = "-1001234565769"

    class FakeCursor:
        def execute(self, *args, **kwargs):
            pass

        def fetchall(self):
            return [
                {
                    "id": 39,
                    "event_type": "periodic_update",
                    "attempts": 0,
                    "snapshot_id": 7,
                    "destination_id": 1,
                    "channel": "telegram",
                    "identifier": chat_id,
                }
            ]

        def fetchone(self):
            return None

    class FakeConn:
        autocommit = False

        def cursor(self, *args, **kwargs):
            return FakeCursor()

        def commit(self):
            pass

        def close(self):
            pass

    class FakeSender:
        def __init__(self):
            self.sent_to = []

        def send(self, identifier, text):
            self.sent_to.append(identifier)
            return {"ok": True, "detail": "sent"}

    valid_snapshot = {
        "captured_at": "2026-11-25T14:06:00+00:00",
        "metals": {
            "XAU": {"inr_per_gram": "11991.80"},
            "XAG": {"inr_per_gram": "140.16"},
        },
        "fx": {"USD_INR": "92.22"},
    }

    monkeypatch.setattr(dispatcher, "get_db", lambda: FakeConn())
    monkeypatch.setattr(dispatcher, "ensure_hourly_notification_schema", lambda: None)
    monkeypatch.setattr(
        dispatcher, "_load_snapshot", lambda cur, snapshot_id: valid_snapshot
    )
    monkeypatch.setattr(dispatcher, "format_price_message", lambda snap, event: "x")

    sender = FakeSender()
    result = dispatcher.dispatch_pending(sender=sender)

    assert result["sent"] == 1
    assert sender.sent_to == [chat_id]


def test_scheduler_health_reports_the_running_scheduler():
    class FakeJob:
        id = "chart_snapshot"
        next_run_time = "2026-11-25 13:25:00+00:00"
        trigger = "cron[minute='*/5']"

    class FakeScheduler:
        running = True

        def get_jobs(self):
            return [FakeJob()]

    app = Flask(__name__)
    app.register_blueprint(health_bp, url_prefix="/api/health")
    client = app.test_client()

    original = manager._scheduler
    manager._scheduler = FakeScheduler()
    try:
        response = client.get("/api/health/scheduler")
        assert response.status_code == 200
        payload = response.get_json()
        assert payload["running"] is True
        assert payload["jobs"][0]["id"] == "chart_snapshot"
    finally:
        manager._scheduler = original
