# GoldSilver Bot

A multi-user Telegram bot that delivers live gold and silver prices for India (INR) to anyone who subscribes, with an AI layer for grounded market commentary, anomaly alerts and natural-language questions. It runs as a production service on Render, backed by PostgreSQL, with a read-only live dashboard.

Anyone can open the bot, tap **Start**, pick what they want to receive, and stop at any time. Groups and channels are supported the same way.

> **Status legend:** ✅ implemented today · 🛠️ designed in this document and being built

---

## Contents

1. [What users get](#1-what-users-get)
2. [System design](#2-system-design)
3. [Data model](#3-data-model)
4. [Delivery pipeline](#4-delivery-pipeline)
5. [AI layer](#5-ai-layer)
6. [Telegram integration](#6-telegram-integration)
7. [API](#7-api)
8. [Configuration](#8-configuration)
9. [Deploy to Render](#9-deploy-to-render)
10. [Run locally](#10-run-locally)
11. [Operations and runbook](#11-operations-and-runbook)
12. [Security and privacy](#12-security-and-privacy)
13. [Capacity and limits](#13-capacity-and-limits)
14. [Project layout](#14-project-layout)
15. [Known limitations](#15-known-limitations)
16. [Roadmap](#16-roadmap)

---

## 1. What users get

| Command | What it does | Status |
| --- | --- | --- |
| `/start` | Welcome message and one-tap setup | 🛠️ |
| `/subscribe` | Choose metals (gold, silver, both) and cadence | 🛠️ |
| `/price` | Instant current price per gram and per 10 g, with day change | 🛠️ |
| `/settings` | Change metals, cadence, alert sensitivity, quiet hours | 🛠️ |
| `/ask <question>` | Ask about stored prices, e.g. "silver at yesterday's close?" | 🛠️ |
| `/stop` | Unsubscribe and delete the subscription record | 🛠️ |
| `/help` | Command list | 🛠️ |

**Cadences a user can choose:**

- `10m`, a price update every 10 minutes
- `hourly`, a price update every hour
- `open_close`, one message at Day Open and one at Day Close
- `alerts_only`, a message only when the AI layer detects an unusual move

All prices are INR, shown per gram and per 10 g, with the upstream reading time. The feed is global spot converted to INR, not an MCX futures contract, and messages say so.

---

## 2. System design

### 2.1 Architecture

```text
                        ┌────────────────────────────── Render ──────────────────────────────┐
                        │                                                                    │
 gold-api.com ──poll──► │  Ingestion ─► validate ─► price_snapshots ─┐                       │
   (every 20 s)         │                                            │                       │
                        │  Scheduler ──(slot due)──► Fan-out ──► notification_jobs (queue)   │
                        │  (leader-locked)                              │                    │
                        │                                               ▼                    │
 Telegram users ◄───────┼── Sender ◄── Rate limiter ◄── Dispatcher (claim, lease, retry)     │
        │               │                                                                    │
        │  commands     │  Webhook endpoint ─► Command router ─► users / subscriptions       │
        └──webhook────► │                                   └──► AI layer (commentary, Q&A)  │
                        │                                                                    │
 Browser ◄──Socket.IO───┼── Dashboard API (read-only)                                        │
                        │                                                                    │
                        │  PostgreSQL (single source of truth for state and queue)           │
                        └────────────────────────────────────────────────────────────────────┘
```

### 2.2 Components

| Component | Responsibility |
| --- | --- |
| **Ingestion** (`market_data.py`, `providers/gold_api.py`) | Polls gold-api.com every 20 s, validates the quote (USD/INR band, positive prices, fresh timezone-aware `updatedAt`), stores a snapshot, broadcasts it to the dashboard |
| **Scheduler** (`scheduler/`) | APScheduler jobs that decide when a slot is due. Runs only on the instance holding the leader lock |
| **Fan-out** | For a due slot, finds all enabled subscriptions for that cadence and inserts one job per chat |
| **Dispatcher** (`notification_dispatcher.py`) | Claims jobs with `FOR UPDATE SKIP LOCKED`, applies a lease, sends, records the result, retries with backoff |
| **Rate limiter** | Token buckets that keep sending under Telegram's limits (see §13) |
| **Webhook endpoint** | Receives Telegram updates, verifies the secret header, routes commands |
| **Generator** (`generator.py`) | Builds the message text: AI commentary when enabled and verified, formatted template otherwise |
| **Dashboard API** | Read-only prices, charts and health for the web UI |

### 2.3 Key design decisions

| Decision | Reason |
| --- | --- |
| **Webhook, not long polling** | Telegram pushes updates to the service, so a production web service needs no extra polling loop. Never run webhook and `getUpdates` together |
| **PostgreSQL as the queue** | One datastore to operate. `SKIP LOCKED` gives safe concurrent claiming without Redis |
| **One job per chat per slot, with a unique key** | A slot cannot be enqueued twice for the same chat, so scheduler restarts and overlapping deploys do not create duplicates at the queue level |
| **Leader lock on the scheduler** | Render deploys briefly overlap two instances. A Postgres advisory lock ensures only one runs the 20 s poll and slot jobs |
| **Generate once per slot, send many** | The AI commentary and formatted text are built once per `(slot, metals)` group and reused for every subscriber. Cost and latency do not grow with user count |
| **Rate limiting inside the sender** | Staying under Telegram's limits is cheaper than recovering from 429s |
| **Prices in, never trusted out** | The model receives verified figures and its output is checked against them (see §5) |
| **Fallback always available** | If AI, the feed or a verifier check fails, subscribers still get the safe formatted update |

### 2.4 Message flow for one slot (10-minute cadence)

1. APScheduler fires at `:00, :10, :20 …` (Asia/Kolkata). The instance holding the leader lock continues; others exit.
2. The latest valid snapshot is read. If the feed is stale (`FEED_STALE_SECONDS`), the slot sends a clearly labelled stale notice or is skipped, per configuration.
3. The generator builds one text per distinct `(metals, language)` group.
4. Fan-out inserts jobs: `INSERT … ON CONFLICT (chat_id, kind, slot_key) DO NOTHING`.
5. The dispatcher claims batches, waits on the rate limiter, calls `sendMessage`, and marks each job `sent`, `retry` or `failed`.
6. A `403 Forbidden` (user blocked the bot) or `chat not found` marks the subscription inactive so it is not retried.

---

## 3. Data model

Schema: `goldbot`. Existing price tables are unchanged (✅). Subscriber tables are new (🛠️).

```sql
-- Existing (✅)
price_snapshots   -- one row per validated quote, with source reading time
metal_prices      -- per-metal values per snapshot
fx_rates          -- USD/INR used for each snapshot

-- Subscribers (🛠️)
CREATE TABLE telegram_chats (
  chat_id        BIGINT PRIMARY KEY,
  chat_type      TEXT NOT NULL CHECK (chat_type IN ('private','group','supergroup','channel')),
  username       TEXT,
  language       TEXT NOT NULL DEFAULT 'en',
  status         TEXT NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active','blocked','left')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at   TIMESTAMPTZ
);

CREATE TABLE subscriptions (
  chat_id          BIGINT PRIMARY KEY REFERENCES telegram_chats(chat_id) ON DELETE CASCADE,
  metals           TEXT[] NOT NULL DEFAULT ARRAY['gold','silver'],
  cadence          TEXT NOT NULL DEFAULT 'hourly'
                   CHECK (cadence IN ('10m','hourly','open_close','alerts_only')),
  alert_z          REAL,                 -- per-user sensitivity, NULL = global default
  quiet_start      TIME,                 -- local quiet hours, optional
  quiet_end        TIME,
  enabled          BOOLEAN NOT NULL DEFAULT true,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Queue and delivery log (✅ today for one chat, 🛠️ generalised to many)
CREATE TABLE notification_jobs (
  id             BIGSERIAL PRIMARY KEY,
  chat_id        BIGINT NOT NULL REFERENCES telegram_chats(chat_id),
  kind           TEXT NOT NULL,          -- 'periodic' | 'open' | 'close' | 'alert' | 'reply'
  slot_key       TEXT NOT NULL,          -- e.g. '10m:2026-12-01T10:20+05:30'
  payload        JSONB NOT NULL,         -- text, parse_mode, snapshot_id
  status         TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','sending','sent','retry','failed','dead')),
  attempts       INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_until    TIMESTAMPTZ,
  last_error     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at        TIMESTAMPTZ,
  UNIQUE (chat_id, kind, slot_key)
);
CREATE INDEX ON notification_jobs (status, next_attempt_at);

-- AI audit (🛠️)
CREATE TABLE ai_generations (
  id          BIGSERIAL PRIMARY KEY,
  slot_key    TEXT NOT NULL,
  purpose     TEXT NOT NULL,             -- 'commentary' | 'qa' | 'alert'
  outcome     TEXT NOT NULL,             -- 'ai_sent' | 'ai_fallback'
  reason      TEXT,                      -- verifier failure, timeout, disabled
  latency_ms  INT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

**Retention:** keep `notification_jobs` for 14 days and `ai_generations` for 30 days, trimmed by a daily job. Price history is kept for chart ranges.

---

## 4. Delivery pipeline

### 4.1 Job lifecycle

```text
pending ──claim──► sending ──ok──► sent
                      │
                      ├─ 429 / 5xx / network ──► retry (backoff or Telegram retry_after)
                      │                              └─ attempts ≥ MAX_ATTEMPTS ──► failed
                      └─ 403 / chat not found ──► dead  (subscription disabled)
```

### 4.2 Claiming

```sql
UPDATE notification_jobs
SET status = 'sending', lease_until = now() + interval '5 minutes', attempts = attempts + 1
WHERE id IN (
  SELECT id FROM notification_jobs
  WHERE status IN ('pending','retry') AND next_attempt_at <= now()
  ORDER BY next_attempt_at
  LIMIT 25
  FOR UPDATE SKIP LOCKED
)
RETURNING *;
```

Jobs stuck in `sending` past `lease_until` are reclaimed.

### 4.3 Delivery guarantees

- **At-least-once.** A process that dies mid-send is reclaimed after the lease and the message can arrive twice. Telegram has no server-side deduplication.
- **No duplicate enqueue.** The `(chat_id, kind, slot_key)` unique key blocks it.
- **Ordering** is best effort per chat. Price messages are timestamped so a late one is recognisable.

### 4.4 Sender behaviour

- MarkdownV2 escaping lives in `message_formatter.py` and must stay covered by tests.
- Messages stay well under Telegram's 4096-character limit.
- On `429`, wait for the `retry_after` Telegram returns, and slow the global bucket briefly.

---

## 5. AI layer

All AI features are optional and sit behind `AI_MESSAGE_ENABLED`. Disabled, or on any failure, the bot sends the formatted update. 🛠️

### 5.1 Grounded commentary (once per slot)

1. Build a JSON payload of verified figures: current price per 10 g, day open, change %, USD/INR, reading time.
2. Ask the model for 1 to 2 sentences of plain commentary using only that payload.
3. Run the **verifier**: extract every number in the text and confirm each matches the payload within display rounding.
4. Pass: append the commentary to the price block. Fail, timeout or error: discard and use the formatted update. Log `ai_sent` or `ai_fallback` in `ai_generations`.

The same text is reused for every subscriber in that group, so cost is per slot, not per user.

### 5.2 Anomaly alerts

After each valid snapshot, compare the price move against a rolling window of stored history. A z-score above the threshold (`ANOMALY_Z_THRESHOLD`, or the user's `alert_z`) enqueues an `alert` job for matching subscribers, with a cooldown so one event does not produce repeated alerts. This is statistical detection on existing data and needs no model call. The optional commentary on the alert follows the same verifier.

### 5.3 `/ask` Q&A

The model does **not** write SQL. It chooses from a small set of read-only, parameterised tools:

| Tool | Returns |
| --- | --- |
| `get_price_at(metal, timestamp)` | Nearest stored price and its reading time |
| `get_day_summary(metal, date)` | Open, high, low, close |
| `get_range_change(metal, from, to)` | Absolute and percentage change |

The answer is composed from tool results and passes the same number verifier. Limits: a per-user daily question cap and a short timeout, so one user cannot run up cost. Out-of-scope questions get a polite refusal. Replies carry the "informational, not investment advice" line.

---

## 6. Telegram integration

### 6.1 Create the bot

1. In Telegram, open **@BotFather**, send `/newbot`, and follow the prompts.
2. Copy the token and store it **only** in Render's environment settings (never in the repo or in chat).
3. Optionally set the command list with `/setcommands` in BotFather.

### 6.2 Register the webhook

Once the service is live on Render, register the webhook with a secret token. Run this from your own terminal and replace the placeholders:

```bash
curl -sS "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -d "url=https://<your-service>.onrender.com/telegram/webhook/<WEBHOOK_PATH_SECRET>" \
  -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>" \
  -d "allowed_updates=[\"message\",\"callback_query\",\"my_chat_member\"]"
```

Telegram then sends the secret in the `X-Telegram-Bot-Api-Secret-Token` header on every update. The endpoint rejects any request where it is missing or wrong. 🛠️ (the service can also call `setWebhook` itself on startup when `AUTO_SET_WEBHOOK=1`).

### 6.3 Chat types

- **Private chats:** the user controls their own subscription.
- **Groups and supergroups:** only group admins may change settings (checked with `getChatMember`). Groups are limited to about 20 messages per minute, so group subscriptions are restricted to `hourly`, `open_close` and `alerts_only`.
- **`my_chat_member` updates:** when a user blocks the bot or the bot is removed, the chat is marked `blocked` or `left` and its subscription disabled.

---

## 7. API

| Endpoint | Auth | Purpose | Status |
| --- | --- | --- | --- |
| `POST /telegram/webhook/<path_secret>` | Secret header | Telegram updates | 🛠️ |
| `GET /api/prices/latest` | Public | Current snapshot, `open_per_10g`, feed state | ✅ |
| `GET /api/prices/chart/<1D\|7D\|30D>` | Public | Chart series | ✅ |
| `GET /api/health/live` | Public | Process is up (Render health check) | 🛠️ |
| `GET /api/health/ready` | Public | Database reachable and feed not stale | 🛠️ |
| `GET /api/health` | Public | Feed health summary | ✅ |
| `GET /api/logs` | **Admin token** | Delivery status and recent jobs | ✅ (🛠️ add auth) |
| `GET /api/admin/stats` | **Admin token** | Subscribers, queue depth, fallback rate | 🛠️ |

Socket.IO event `price_update` pushes each valid snapshot to dashboards. `/api/logs` contains chat ids, so it must not be public in a multi-user deployment.

---

## 8. Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `SECRET_KEY` | Yes | Flask secret key |
| `TELEGRAM_BOT_TOKEN` | Yes | Bot token |
| `TELEGRAM_WEBHOOK_SECRET` | Yes 🛠️ | Value Telegram echoes in the secret header |
| `WEBHOOK_PATH_SECRET` | Yes 🛠️ | Unguessable path segment for the webhook URL |
| `ADMIN_TOKEN` | Yes 🛠️ | Protects `/api/logs` and `/api/admin/*` |
| `TELEGRAM_CHAT_ID` | No | Optional default or admin chat for operational alerts |
| `AUTO_SET_WEBHOOK` | No | `1` to register the webhook on startup |
| `PUBLIC_BASE_URL` | With `AUTO_SET_WEBHOOK` | Your Render URL |
| `UPDATE_INTERVAL_MINUTES` | No | Base cadence for `10m`, default `10` |
| `FEED_STALE_SECONDS` | No | Default `300` |
| `MIN_USD_INR` / `MAX_USD_INR` | No | Default `50` / `150`; quotes outside are rejected |
| `TROY_OUNCE_IN_GRAMS` | No | Default `31.1035` |
| `MAX_ATTEMPTS` | No | Delivery retries before `failed` |
| `SEND_RATE_PER_SEC` | No 🛠️ | Global send rate, default `25` |
| `AI_MESSAGE_ENABLED` | No | `1`/`true`/`yes` enables AI features |
| `LLM_PROVIDER`, `LLM_MODEL` | With AI 🛠️ | Model provider and model |
| `LLM_API_KEY` | With AI 🛠️ | Provider key, set in Render, never committed |
| `ANOMALY_Z_THRESHOLD` | No 🛠️ | Default sensitivity for alerts |
| `ASK_DAILY_LIMIT` | No 🛠️ | `/ask` questions per user per day |

Set secrets in the Render dashboard (mark them `sync: false` in the Blueprint). Do not paste tokens or keys into chats, issues or commits.

---

## 9. Deploy to Render

### 9.1 Choose a plan that fits "live for anyone"

This service must stay awake: it receives webhooks, polls every 20 s, and sends on a schedule. Render's own documentation says Free web services spin down after 15 minutes without inbound traffic, take about a minute to wake, may restart at any time, and have an ephemeral filesystem. Free Postgres expires 30 days after creation and has no backups. For a public bot:

- Use a **paid always-on web service** (the smallest paid instance is enough to start).
- Use a **paid Render Postgres** instance so the database does not expire and backups are available.
- A free instance is fine for a private demo or testing only. Check current plans and prices on Render's pricing page before you choose.

### 9.2 Blueprint (`render.yaml`)

```yaml
databases:
  - name: gold-silver-db
    plan: basic-256mb          # paid tier: no 30-day expiry
    databaseName: goldbot

services:
  - type: web
    name: goldsilver-bot
    runtime: python
    plan: starter              # always-on
    rootDir: backend
    buildCommand: pip install -r requirements.txt
    startCommand: gunicorn -w 1 --threads 100 -b 0.0.0.0:$PORT wsgi:app
    healthCheckPath: /api/health/live
    autoDeploy: true
    envVars:
      - key: DATABASE_URL
        fromDatabase:
          name: gold-silver-db
          property: connectionString
      - key: SECRET_KEY
        generateValue: true
      - key: TELEGRAM_BOT_TOKEN
        sync: false
      - key: TELEGRAM_WEBHOOK_SECRET
        generateValue: true
      - key: WEBHOOK_PATH_SECRET
        generateValue: true
      - key: ADMIN_TOKEN
        generateValue: true
      - key: PUBLIC_BASE_URL
        sync: false
      - key: AUTO_SET_WEBHOOK
        value: "1"
      - key: AI_MESSAGE_ENABLED
        value: "0"
```

Notes:

- **One gunicorn worker** (`-w 1`) with threads: Socket.IO needs all of a client's connections on the same worker, and the scheduler must run once. Install `simple-websocket` so WebSocket works under threads. To scale beyond one process later, add a Redis message queue for Socket.IO and move the scheduler and dispatcher into a separate Render background worker.
- `wsgi.py` exposes the Flask `app` and starts the scheduler after acquiring the leader lock. 🛠️
- Commit `frontend/dist` (built SPA) so the backend can serve it.

### 9.3 First deploy checklist

1. Push the repo and create a Blueprint on Render from `render.yaml`.
2. Set `TELEGRAM_BOT_TOKEN` and `PUBLIC_BASE_URL` in the dashboard.
3. Deploy. Confirm `GET /api/health/ready` returns OK.
4. Confirm the webhook is registered (`getWebhookInfo` shows your URL and no recent error).
5. Open the bot in Telegram, send `/start`, then `/price`.
6. Subscribe a second test account and confirm each gets exactly one message per slot.

---

## 10. Run locally

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
cp backend/.env.example backend/.env     # fill in values
cd backend
python run.py
```

Local runs use `localhost/goldbot` and **do not** touch Render's database unless you override `DATABASE_URL`. Telegram cannot reach `localhost`, so test webhooks with a tunnel (for example `cloudflared` or `ngrok`) and set `PUBLIC_BASE_URL` to the tunnel URL, or temporarily use a separate test bot with long polling. Never run webhook and long polling on the same bot.

---

## 11. Operations and runbook

### 11.1 What to watch

| Signal | Where | Healthy |
| --- | --- | --- |
| Feed freshness | `/api/health` → `feed.stale` | `false` |
| Queue depth | `/api/admin/stats` | Near 0 between slots, drains within a slot |
| Failed or dead jobs | `/api/admin/stats` | Dead jobs are mostly blocked users |
| AI fallback rate | `ai_generations` | Low and stable |
| Webhook errors | Telegram `getWebhookInfo` → `last_error_message` | Empty |
| Process restarts | Render logs and events | Rare |

### 11.2 Common problems

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Bot silent on commands | Webhook not set, wrong secret, or service asleep | Check `getWebhookInfo`; confirm an always-on plan; re-run `setWebhook` |
| No scheduled messages | Process down, or leader lock held by a dead instance | Check Render logs; locks release when the connection drops |
| Many `retry` jobs | Telegram 429 | Lower `SEND_RATE_PER_SEC`; check cadence mix |
| Dashboard shows "stale" | gold-api.com down or rate limited | Wait; the app serves the last good quote up to `FEED_STALE_SECONDS`, then the last saved snapshot |
| Duplicate message | Lease reclaim after a crash mid-send | Expected under at-least-once delivery |
| Message renders badly | MarkdownV2 escaping bug | Add a test case in `message_formatter` tests |

### 11.3 Deploy safety

Render may run old and new instances briefly in parallel during a deploy. The advisory lock keeps the scheduler single, and the queue's unique key and `SKIP LOCKED` keep the dispatcher safe.

---

## 12. Security and privacy

- **Webhook authenticity:** secret path plus `X-Telegram-Bot-Api-Secret-Token` check. Requests failing either get `403`.
- **Secrets:** bot token, webhook secrets, admin token and LLM key live only in Render's environment. Revoke a leaked bot token in @BotFather immediately.
- **Admin surface:** `/api/logs` and `/api/admin/*` require `ADMIN_TOKEN`. They expose chat ids and must never be public.
- **Data minimisation:** store `chat_id`, chat type, optional username, language and preferences. No phone numbers, message history or free-text user content beyond `/ask` questions, which are not stored beyond the audit row without the text.
- **`/stop` means delete:** removes the subscription and marks the chat `left`.
- **Abuse controls:** per-chat command throttle, `/ask` daily cap, group settings limited to admins.
- **Input handling:** all SQL is parameterised; the model never produces SQL; user text is escaped before being placed in MarkdownV2.
- **Disclaimer:** prices are indicative global spot converted to INR and AI commentary is descriptive. Neither is investment advice or a jeweller's rate.

---

## 13. Capacity and limits

Telegram's published guidance for bots: about 1 message per second in a single chat, no more than 20 messages per minute in a group, and about 30 messages per second for bulk notifications, after which you receive 429 errors. The sender stays under these limits (default 25 per second globally).

Time to deliver one slot at 25 messages per second:

| Subscribers on the slot | Time to finish |
| --- | --- |
| 500 | about 20 s |
| 2,000 | about 80 s |
| 10,000 | about 7 minutes |
| 50,000 | about 33 minutes |

Consequences for design:

- `10m` cadence does not scale to large audiences. Keep it as an opt-in for a small group and make `hourly` or `open_close` the default (as in the schema).
- Stagger large slots by chat id so a slot does not stampede the limiter, and send high-priority `alert` jobs ahead of routine ones.
- Telegram offers paid broadcasts for higher throughput, but only for bots with very large audiences. It is not a planning assumption for this project.
- A single small web instance and a basic Postgres comfortably cover thousands of subscribers; the limiting factor is Telegram's send rate, not compute.

---

## 14. Project layout

```text
backend/
  wsgi.py                          # 🛠️ exposes `app`, starts scheduler under leader lock
  run.py                           # local entry point
  app/
    __init__.py                    # Flask factory, SocketIO, blueprints
    config.py                      # environment settings, validate()
    extensions.py                  # DB pool
    api/
      prices.py                    # /latest, /chart/<range>
      health.py                    # /live, /ready, feed health
      logs.py                      # admin-protected delivery status
      admin.py                     # 🛠️ stats
      telegram_webhook.py          # 🛠️ webhook endpoint + secret check
    bot/                           # 🛠️
      router.py                    # command and callback routing
      handlers.py                  # /start /subscribe /price /settings /ask /stop
      keyboards.py                 # inline keyboards
    services/
      market_data.py               # live quotes, broadcast, feed_health()
      notification_dispatcher.py   # claim, lease, send, retry
      message_formatter.py         # MarkdownV2 builder (safe fallback)
      generator.py                 # text contract + AI path
      verifier.py                  # 🛠️ number verifier
      anomaly.py                   # 🛠️ z-score detection
      qa_tools.py                  # 🛠️ read-only tools for /ask
      rate_limiter.py              # 🛠️ token buckets
      rates.py                     # purity rate rows
    repositories/
      prices.py, history.py
      chats.py, subscriptions.py   # 🛠️
      jobs.py                      # queue operations
    scheduler/
      manager.py                   # poll + slot jobs, leader lock
      jobs.py                      # periodic update, capture, fan-out
    messaging/
      base.py                      # Sender ABC (channel registry)
      telegram.py                  # TelegramSender
    providers/
      gold_api.py                  # sole live feeder: XAU/XAG in INR + USD/INR
  tests/                           # formatter, verifier, fan-out, queue, webhook auth
frontend/
  src/                             # Vue 3 + ECharts dashboard (read-only)
  dist/                            # built SPA, committed
render.yaml
```

---

## 15. Known limitations

- **Single price source.** gold-api.com only. A brief failure (for example HTTP 429) serves the last good quote for up to `FEED_STALE_SECONDS`; after that the service falls back to the last saved snapshot and flags the feed stale. A longer outage stops live updates.
- **Not MCX.** Prices are global spot converted to INR. They can differ from MCX futures and from retail jeweller rates.
- **At-least-once delivery.** Rare duplicates are possible after a crash mid-send.
- **Single process.** Web, scheduler and dispatcher share one Render instance. If it is down, everything is down. Splitting into a worker and adding Redis is the scaling path.
- **Telegram throughput.** Large audiences cannot all receive frequent updates (see §13).
- **AI is advisory.** Commentary and alerts describe stored data and can be wrong in framing even when the numbers are verified.
- **Telegram only.** The `Sender` interface allows another channel later; none is implemented.

---

## 16. Roadmap

| Phase | Deliverable |
| --- | --- |
| 1. Multi-user core | `telegram_chats` and `subscriptions`, webhook endpoint with secret check, `/start /subscribe /price /stop`, fan-out with unique keys |
| 2. Production hardening | Rate limiter, 403 handling, leader lock, `/api/health/live` and `/ready`, admin auth on `/api/logs`, tests for queue and formatter |
| 3. Render production | Paid always-on service and database, Blueprint, webhook registration, backups on, monitoring of `/api/admin/stats` |
| 4. AI layer | LLM client behind `generator.py`, verifier, `ai_generations` audit, commentary once per slot |
| 5. Alerts and Q&A | z-score anomaly alerts with cooldown, `/ask` with read-only tools and daily cap |
| 6. Scale and resilience | Background worker split, Redis for Socket.IO, second price provider for failover |