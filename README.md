# GoldSilver Dashboard

A Telegram-driven price dashboard for gold and silver (India). The backend
fetches live global gold/silver spot quotes in INR (with the USD/INR rate and
the COMEX reference), stores them in PostgreSQL, and pushes them to the
dashboard over Socket.IO. Telegram sends a 10-minute delivery of the same data
to the configured chat, and the dashboard shows live charts plus delivery logs.

---

## Stack

- **Backend:** Python 3.14, Flask-SocketIO, Flask-CORS, APScheduler,
  `psycopg2` with a threaded connection pool, `requests`.
- **Database:** PostgreSQL (`goldbot` schema) for snapshots, metal prices,
  FX rates, destinations and delivery logs. The app uses exactly one database,
  selected by `DATABASE_URL`; see "Data stores" below.
- **Frontend:** Vue 3 (Composition API), Socket.IO client, ECharts, Vite.
- **Deployment:** Render (Python + `requirements.txt`, `gunicorn`).

---

## Data stores and environments

There is **one database per environment**, not one shared database:

| Environment | `DATABASE_URL` source | What it contains |
| --- | --- | --- |
| Render (production) | Render Postgres `gold-silver-db`, injected from `backend/render.yaml` | The live dashboard and Telegram data |
| Local development | `backend/.env` (in this workspace: `localhost/goldbot`) | Local-only test data |

A reset or diagnostic run from this checkout affects the **local** database
unless `DATABASE_URL` is explicitly overridden with the production URL. Check
the target before any destructive SQL, and never assume a local script is
operating on Render's data. All live ingestion from gold-api.com is written to
the environment's single Postgres database: `price_snapshots`, `metal_prices`,
`fx_rates`, `destinations`, and `notification_jobs`.

The backend serves `frontend/dist`; `backend/static` is not mounted and was
removed along with unused legacy service modules.

---

## Requirements

- PostgreSQL (12+ recommended)
- `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` for Telegram delivery
- Frontend build output at `frontend/dist` (committed to the repo)

---

## Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `TELEGRAM_BOT_TOKEN` | Yes | Bot token used to send updates |
| `TELEGRAM_CHAT_ID` | Yes | Destination chat id for delivery |
| `SECRET_KEY` | No | Flask secret key (default `dev`) |
| `TROY_OUNCE_IN_GRAMS` | No | Default `31.1035` |
| `FEED_STALE_SECONDS` | No | Default `300`; seconds before the feed is flagged stale |
| `MIN_USD_INR` / `MAX_USD_INR` | No | Default `50` / `150`; a USD/INR quote outside this band is rejected, not stored |

---

## Run locally

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
export DATABASE_URL=postgresql://...
export TELEGRAM_BOT_TOKEN=...
export TELEGRAM_CHAT_ID=...
cd backend
python run.py
```

The app listens on `http://0.0.0.0:5000`. Request the dashboard at `/`, or
`/api/prices/latest`, `/api/prices/chart/7D`, `/api/logs`, `/api/health` etc.

---

## Run on Render

Render runs `python run.py` from the `backend/` directory. The `render.yaml`
build step is `pip install -r requirements.txt`; the `frontend/dist` static
directory is served directly by the backend's `/` route. Set the required
environment variables in the Render dashboard before deploying.

---

## Project layout

```text
backend/
  run.py                # Entry point: create_app + socketio.run
  app/
    __init__.py         # Flask factory, SocketIO, blueprints, connect handler
    config.py           # Settings loaded from environment
    extensions.py       # DB connection helper
    api/
      prices.py         # /latest, /chart/<range>, /delta/<metal>, /purity, /states
      health.py         # /api/health, /api/health/scheduler, /api/health/telegram
      logs.py           # /api/logs (delivery status)
    services/
      market_data.py    # Live quote source, broadcast, feed_health()
      notification_dispatcher.py  # dispatch_pending(), create_sender()
      message_formatter.py        # MarkdownV2 Telegram message builder
      rates.py          # Purity/state rate rows
    repositories/
      prices.py         # save_snapshot(), get_latest()
      history.py        # get_chart_history()
      destinations.py   # list_enabled(), ensure_telegram_destination()
    scheduler/
      manager.py        # start_scheduler(): 60-s price poll, 5-min chart, 10-min Telegram jobs
      jobs.py           # scheduled_periodic_update(), scheduled_capture()
    messaging/
      telegram.py       # TelegramSender
      base.py           # Sender ABC
    providers/
      gold_api.py       # the one live feeder: XAU/XAG in INR + USD/INR + COMEX spot
    static/             # Built frontend assets
    templates/          # (none used; SPA is served from dist)
frontend/
  src/                  # Vue 3 source
  dist/                 # Built SPA (committed to the repo)
  index.html
  vite.config.js
  package.json
  render.yaml
  README.md
```

---

## Technology notes

- **Live prices**: `backend/app/services/market_data.py` calls
  `gold_api.fetch_mcx()`; a quote is rejected unless the USD/INR rate is inside
  `MIN_USD_INR`-`MAX_USD_INR` and each INR price is within 0.5-3.0x of the
  converted COMEX reference. A valid snapshot goes through
  `set_price_event()`, which broadcasts `price_update` over Socket.IO and
  becomes the snapshot the REST reads reuse. `price_poll` refreshes it every 60
  seconds, so the stream does not depend on a browser being open.
- **Source identity**: the live feed is global spot converted to INR, not an MCX
  futures contract. Live rows are stamped `<provider> - spot`, which the chart
  groups as its own *spot* family so MCX-labelled legacy rows never mix in.
- **Chart snapshots**: `backend/app/scheduler/manager.py` also registers
  `CronTrigger(minute="*/5", second=0, timezone="Asia/Kolkata")` running
  `scheduled_capture("chart_update")`, which saves history every 5 minutes
  without sending notifications. The dashboard refetches the chart and feed
  health on the same cadence.
- **10-minute delivery**: `backend/app/scheduler/manager.py` registers an
  APScheduler job (`CronTrigger(minute="*/10", second=0, timezone="Asia/Kolkata")`)
  running `scheduled_periodic_update()` from `backend/app/scheduler/jobs.py`.
  That function ensures the notification schema, dispatches pending delivery
  jobs, and respects `FEED_STALE_SECONDS`, `TELEGRAM_BOT_TOKEN` and enabled
  destinations. The cadence lives in `Config.UPDATE_INTERVAL_MINUTES`, which the
  cron, the notification slot and the message's "Next update" all read.
- **Chart data**: served from the database via `get_chart_history()` in
  `backend/app/repositories/history.py`. The frontend requests
  `/api/prices/chart/<range>` (1D / 7D / 30D).
- **Delivery logs**: `backend/app/api/logs.py` reads
  `get_notification_status()` and the last 50 rows from `notification_jobs`.

---

## Known limitations

- **Render free tier sleeps after ~15 minutes without traffic.** APScheduler
  stops with the process, so 5-minute chart points are missed while asleep.
  `.github/workflows/keep-alive.yml` pings `/api/health` every 5 minutes
  with retries to keep the instance awake; GitHub's scheduled runs are
  best-effort, so occasional gaps are still possible. A paid always-on instance
  removes this limitation.
- The live price quote comes from a single source (gold-api.com). A brief
  failure (for example HTTP 429) keeps serving the last good quote, with its
  original reading time, for up to `FEED_STALE_SECONDS`; after that the
  dashboard falls back to the last saved snapshot and flags the feed stale.
  There is no second provider, so a longer outage stops live updates.
- Telegram delivery is not guaranteed-delivery: each job is retried up to
  `MAX_ATTEMPTS` times with backoff (or Telegram's `retry_after` when it asks
  for one), then marked `failed`. Delivery is at-least-once: a job whose
  process dies mid-send is reclaimed after a 5-minute lease and can be sent
  twice.
- Only `TELEGRAM_CHAT_ID` is enabled at startup; other Telegram destinations
  are disabled (not deleted, so their delivery history survives) and can be
  re-enabled for multi-chat delivery.
- The frontend `dist/` is committed. The backend serves it; without a build the
  SPA shows a placeholder page.

---

## Files to review / improve

- `backend/app/services/market_data.py` — live quote source, broadcast,
  feed validation and health.
- `backend/app/services/notification_dispatcher.py` — claim/lease dispatch;
  `SENDERS` is the channel registry (Telegram only today).
- `backend/app/services/message_formatter.py` — MarkdownV2 escaping is the
  reason Telegram renders correctly; keep it committed and validated.
- `backend/app/api/prices.py` — `GET /latest` reuses the current broadcast
  snapshot; live updates arrive over Socket.IO. Both include `open_per_10g` so
  the dashboard can show the day's move instead of a blank percentage.
- `backend/app/repositories/history.py` — chart series; verify the per-metal
  rounding and the `estimated`/`open_per_10g` handling matches the frontend
  range selections.
- `backend/app/api/health.py` — `/api/health/scheduler` reads the scheduler at
  request time; it must remain a module lookup, not a `from ... import`.
