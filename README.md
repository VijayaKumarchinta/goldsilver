# GoldSilver Bot

A multi-user Telegram bot that delivers live gold and silver prices for India (INR) to anyone who subscribes, with an AI layer for grounded market commentary, anomaly alerts and natural-language questions. It deploys as a single Cloudflare Worker with D1 and Pages: no external cron, no always-on machine, free tier.

> **One deployment.** [`worker/README.md`](worker/README.md) is the deployment guide. The `backend/` tree is the original Python service, kept as a reference implementation; it is not deployed, and the sections below describe that design.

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
9. [Deployment](#9-deployment)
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
| `/settings` | Change metals, cadence and alert sensitivity | 🛠️ |
| `/ask <question>` | Ask about stored prices, e.g. "silver at yesterday's close?" | 🛠️ |
| `/stop` | Unsubscribe (kept so `/start` can re-enable it) | 🛠️ |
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
                        ┌──────────────────── Python service (reference) ─────────────────────┐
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
| **Leader lock on the scheduler** | A deploy briefly overlaps two instances. A Postgres advisory lock ensures only one runs the 20 s poll and slot jobs |
| **Generate once per slot, send many** | The AI commentary and formatted text are built once per `(slot, metals)` group and reused for every subscriber. Cost and latency do not grow with user count |
| **Rate limiting inside the sender** | Staying under Telegram's limits is cheaper than recovering from 429s |
| **Prices in, never trusted out** | The model receives verified figures and its output is checked against them (see §5) |
| **Fallback always available** | If AI, the feed or a verifier check fails, subscribers still get the safe formatted update |

### 2.4 Message flow for one slot (10-minute cadence)

1. APScheduler fires at `:00, :10, :20 …` (Asia/Kolkata). The instance holding the leader lock continues; others exit.
2. The latest valid snapshot is read. If the feed is stale (`MARKET_DATA_STALE_SECONDS`), the slot sends a clearly labelled stale notice or is skipped, per configuration.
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
  enabled          BOOLEAN NOT NULL DEFAULT true,   -- /stop sets false, /start sets true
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
2. Copy the token and store it **only** as a deployment secret (never in the repo or in chat).
3. Optionally set the command list with `/setcommands` in BotFather.

### 6.2 Register the webhook

After deploying the Worker, register the webhook once:

```bash
cd worker
TELEGRAM_BOT_TOKEN=... \
WEBHOOK_URL=https://goldbot-api.<subdomain>.workers.dev \
TELEGRAM_WEBHOOK_SECRET=... \
  npm run webhook:set
```

Telegram then sends the secret in the `X-Telegram-Bot-Api-Secret-Token` header on every update. The endpoint rejects any request where it is missing or wrong.

### 6.3 Chat types

- **Private chats:** the user controls their own subscription.
- **Groups and supergroups:** the subscription belongs to the chat, so any member can change it with the buttons. The Worker does not call `getChatMember` and does not restrict cadence per chat type; the sweep spreads sends across ticks, which keeps a busy group inside Telegram's rate limit.
- **`my_chat_member` updates:** when a user blocks the bot or the bot is removed, the chat is marked `blocked` or `left` and its subscription disabled.

---

## 7. API

| Endpoint | Auth | Purpose | Status |
| --- | --- | --- | --- |
| `POST /telegram/webhook/<path_secret>` | Secret header | Telegram updates | 🛠️ |
| `GET /api/prices/latest` | Public | Current snapshot, `open_per_10g`, feed state | ✅ |
| `GET /api/prices/chart/<1D\|7D\|30D>` | Public | Chart series | ✅ |
| `GET /api/health/live` | Public | Process is up (platform health check) | 🛠️ |
| `GET /api/health/ready` | Public | Database reachable and feed not stale (503 otherwise) | ✅ |
| `GET /api/health` | Public | Feed health summary | ✅ |
| `GET /api/logs` | Public, redacted | Delivery status and recent jobs; usernames and chat ids only with `X-Admin-Token` | ✅ |
| `GET /api/admin/stats` | **Admin token** | Subscribers, queue depth, fallback rate | ✅ |
| `GET /api/telegram/health` | **Admin token** | Bot identity and secret status | ✅ |

The deployed Worker serves `/api/prices/latest`, `/api/prices/history`, `/api/prices/chart/<range>`, `/api/prices/purity`, `/api/logs`, `/api/admin/stats`, `/api/telegram/health`, `/api/telegram/webhook`, `/api/health/ready` and `/health`; the dashboard polls the latest-price route every 60 seconds. `/api/logs` is readable without a token because the dashboard is a public page, but it omits usernames and chat ids for unauthenticated callers.

---

## 8. Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `SECRET_KEY` | Yes | Flask secret key |
| `TELEGRAM_BOT_TOKEN` | Yes | Bot token |
| `TELEGRAM_WEBHOOK_SECRET` | Yes 🛠️ | Value Telegram echoes in the secret header |
| `WEBHOOK_PATH_SECRET` | Yes 🛠️ | Unguessable path segment for the webhook URL |
| `ADMIN_TOKEN` | Yes | Unlocks identity fields in `/api/logs` and protects `/api/admin/*` |
| `TELEGRAM_CHAT_ID` | No | Optional default or admin chat for operational alerts |
| `AUTO_SET_WEBHOOK` | No | `1` to register the webhook on startup |
| `PUBLIC_BASE_URL` | With `AUTO_SET_WEBHOOK` | Public base URL of the deployment |
| `UPDATE_INTERVAL_MINUTES` | No | Base cadence for `10m`, default `10` |
| `MARKET_DATA_STALE_SECONDS` | No | A quote is `LIVE` only while this fresh; default `180` |
| `FX_STALE_SECONDS` | No | USD/INR is unusable after this; default `300` |
| `MIN_PRICE_CHANGE_PERCENT` | No | Minimum move before a scheduled send; default `0` (any change) |
| `MARKET_HOLIDAYS` | No | Comma-separated New York dates replacing the built-in holiday list |
| `MIN_USD_INR` / `MAX_USD_INR` | No | Default `50` / `150`; quotes outside are rejected |
| `TROY_OUNCE_IN_GRAMS` | No | Default `31.1035` |
| `MAX_ATTEMPTS` | No | Delivery retries before `failed` |
| `SEND_RATE_PER_SEC` | No 🛠️ | Global send rate, default `25` |
| `AI_MESSAGE_ENABLED` | No | `1`/`true`/`yes` enables AI features |
| `LLM_PROVIDER`, `LLM_MODEL` | With AI 🛠️ | Model provider and model |
| `LLM_API_KEY` | With AI 🛠️ | Provider key, supplied as a secret, never committed |
| `ANOMALY_Z_THRESHOLD` | No 🛠️ | Default sensitivity for alerts |
| `ASK_DAILY_LIMIT` | No 🛠️ | `/ask` questions per user per day |

Secrets are never values in the repository: the Worker reads them from `wrangler secret put`, and the reference service reads them from its environment. Do not paste tokens or keys into chats, issues or commits.

---

## 9. Deployment

There is one deployment: a Cloudflare Worker with a D1 database and a Pages site.
It needs no always-on machine and no external cron. [`worker/README.md`](worker/README.md)
has the full sequence — create the database, apply migrations, deploy, set the
secrets, then register the webhook once.

| Piece | Where it runs |
| --- | --- |
| Bot, automation loop, API | Cloudflare Worker, `scheduled()` every minute |
| State and delivery queue | D1 |
| Dashboard | Cloudflare Pages |

The two cron triggers are `* * * * *` (tick, fan-out, send) and `0 0 * * *`
(retention). A slot key is claimed by inserting it into `slots`, so a repeated
tick cannot send twice.

---

## 10. Run locally

The Worker:

```bash
cd worker
npm install
npm run db:local        # apply migrations to the local D1
npm run dev             # http://127.0.0.1:8787
npm test
```

To fire a tick without waiting for the clock:

```bash
curl "http://127.0.0.1:8787/__scheduled?cron=*+*+*+*+*"
```

The reference Python service:

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
cp backend/.env.example backend/.env     # fill in values
cd backend
python run.py
```

Local runs use `localhost/goldbot` and **do not** touch a deployed database unless you override `DATABASE_URL`. Telegram cannot reach `localhost`, so test webhooks with a tunnel (for example `cloudflared` or `ngrok`) and set `PUBLIC_BASE_URL` to the tunnel URL, or temporarily use a separate test bot with long polling. Never run webhook and long polling on the same bot.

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
| Process restarts | Deployment logs | Rare |

### 11.2 Common problems

| Symptom | Likely cause | Action |
| --- | --- | --- |
| Bot silent on commands | Webhook not set, wrong secret, or service asleep | Check `getWebhookInfo`; confirm an always-on plan; re-run `setWebhook` |
| No scheduled messages | Process down, or leader lock held by a dead instance | Check the deployment logs; locks release when the connection drops |
| Many `retry` jobs | Telegram 429 | Lower `SEND_RATE_PER_SEC`; check cadence mix |
| Dashboard shows "stale" | gold-api.com down or rate limited | Wait; the app serves the last good quote up to `MARKET_DATA_STALE_SECONDS`, then the last saved snapshot |
| Duplicate message | Lease reclaim after a crash mid-send | Expected under at-least-once delivery |
| Message renders badly | MarkdownV2 escaping bug | Add a test case in `message_formatter` tests |

### 11.3 Deploy safety

A deploy may briefly run old and new instances in parallel. The advisory lock keeps the scheduler single, and the queue's unique key and `SKIP LOCKED` keep the dispatcher safe.

---

## 12. Security and privacy

- **Webhook authenticity:** secret path plus `X-Telegram-Bot-Api-Secret-Token` check. Requests failing either get `403`.
- **Secrets:** bot token, webhook secrets, admin token and LLM key live only in the deployment environment. Revoke a leaked bot token in @BotFather immediately.
- **Admin surface:** `/api/admin/*` and `/api/telegram/health` require `ADMIN_TOKEN`. `/api/logs` is public but redacted: identity fields are only returned to a caller holding the token.
- **Data minimisation:** store `chat_id`, chat type, optional username, language and preferences. No phone numbers, message history or free-text user content beyond `/ask` questions, which are not stored beyond the audit row without the text.
- **`/stop` disables delivery:** marks the chat `left` and sets `enabled = 0`; `/start` re-enables it.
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
worker/                            # the deployment: Cloudflare Worker + D1
  src/                             # routes, automation loop, queue, bot, AI
  migrations/0001_init.sql         # D1 schema
  test/                            # vitest
  README.md                        # deployment guide
```

---

## 15. Known limitations

- **Single price source.** gold-api.com only. A brief failure (for example HTTP 429) serves the last good quote for up to `MARKET_DATA_STALE_SECONDS`; after that the service falls back to the last saved snapshot and flags the feed stale. A longer outage stops live updates.
- **Not MCX.** Prices are global spot converted to INR. They can differ from MCX futures and from retail jeweller rates.
- **At-least-once delivery.** Rare duplicates are possible after a crash mid-send.
- **Single process.** Web, scheduler and dispatcher share one instance. If it is down, everything is down. Splitting into a worker and adding Redis is the scaling path.
- **Telegram throughput.** Large audiences cannot all receive frequent updates (see §13).
- **AI is advisory.** Commentary and alerts describe stored data and can be wrong in framing even when the numbers are verified.
- **Telegram only.** The `Sender` interface allows another channel later; none is implemented.

---

## 16. Roadmap

| Phase | Deliverable |
| --- | --- |
| 1. Multi-user core | `telegram_chats` and `subscriptions`, webhook endpoint with secret check, `/start /subscribe /price /stop`, fan-out with unique keys |
| 2. Production hardening | Rate limiter, 403 handling, leader lock, `/api/health/ready`, redacted `/api/logs`, unit and D1 integration tests |
| 3. Cloudflare production | Worker, D1 migrations, webhook registration, Pages deploy, monitoring of `/api/admin/stats` |
| 4. AI layer | LLM client behind `generator.py`, verifier, `ai_generations` audit, commentary once per slot |
| 5. Alerts and Q&A | z-score anomaly alerts with cooldown, `/ask` with read-only tools and daily cap |
| 6. Scale and resilience | Second price provider for failover, and a push channel to replace the 60-second poll |
