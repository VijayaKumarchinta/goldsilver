# GoldSilver Bot on Cloudflare Workers

The always-on, cron-free deployment of the bot. Everything that used to need a
machine — the price poller, the delivery scheduler, the webhook server, the
dashboard API — runs as one Worker on a schedule Cloudflare owns.

Cost: **$0/month, no card**. Two cron triggers, one D1 database, one Pages site.

## How it differs from the Python service

| | Python service (reference) | This Worker |
| --- | --- | --- |
| Scheduler | APScheduler inside a web process | `scheduled()` every minute |
| Leader election | `pg_try_advisory_lock` | `INSERT` on `slots(slot_key)` |
| Database | PostgreSQL | D1 (SQLite) |
| Live dashboard | Socket.IO push | 60-second REST poll |
| Idle behaviour | process sleeps when the host decides | cron never sleeps |

The 60-second poll is not a regression: the price source itself only refreshes
every 30 seconds.

## Layout

```
src/
  index.ts            fetch + scheduled handlers, daily retention
  routes.ts           HTTP surface
  automation/tick.ts  the loop: fetch → store → slot → fan-out
  queue/              job enqueue/claim/finish and the delivery sweep
  market/             provider snapshot, history, purity, bars, moves, targets
  format/             five plain-text Telegram messages
  bot/                webhook router, commands, subscriptions
  telegram/           Bot API transport and error classification
migrations/           D1 schema, applied in order
test/                 unit + D1 integration tests (vitest)
```

## Cron triggers

| Expression | What it does |
| --- | --- |
| `* * * * *` | fetch the quote, archive every 5 minutes, claim due slots, fan out jobs, send up to `SWEEP_LIMIT` messages |
| `0 0 * * *` | retention: old jobs, slots, snapshots and update ids |

Two of the five triggers the free plan allows.

Slots are idempotent by primary key, so the same minute never sends twice:

- `periodic:hourly:2026-12-02:15` — hourly subscribers, 08:00–22:00 IST
- `daily:morning:2026-12-02` / `daily:evening:2026-12-02` — twice-daily messages
- `alert:<symbol>:2026-12-02T05` — 1% moves, at most once per UTC hour
- `target:<id>` — one per price target

## Configuration

Vars live in `wrangler.toml`. Secrets never do.

```bash
# Worker secrets (never in source). Copy the values from your deployment config.
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put ADMIN_TOKEN
```

| Var | Default | Meaning |
| --- | --- | --- |
| `MARKET_DATA_STALE_SECONDS` | `180` | a source quote older than this is not live (`FEED_STALE_SECONDS` is a deprecated alias) |
| `FX_STALE_SECONDS` | `345600` | how old the USD/INR rate may be; the source publishes one reference rate per business day, so the default covers a long weekend |
| `ALERT_MOVE_PERCENT` | `1` | percent move in 60 minutes that alerts |
| `DAILY_MESSAGE_CAP` | `15` | scheduled messages per chat per IST day |
| `SWEEP_LIMIT` | `12` | messages per tick; bounds D1 subrequests |
| `ALLOWED_ORIGIN` | Pages host | CORS origin for the dashboard |

## First deploy

```bash
cd worker
npm install

npx wrangler login
npx wrangler d1 create goldbot          # copy the database_id into wrangler.toml
npm run db:remote                       # apply migrations in order

npx wrangler deploy                     # prints https://goldbot-api.<sub>.workers.dev
npx wrangler tail                       # watch the first ticks
```

## Configure Telegram and webhook

Set the secrets (never in source, always via `wrangler secret put`):

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put ADMIN_TOKEN
```

Then register the Telegram webhook:

```bash
TELEGRAM_BOT_TOKEN=... \
TELEGRAM_WEBHOOK_SECRET=... \
  npm run webhook:set
```

This calls Telegram's `setWebhook` with `allowed_updates=["message", "callback_query", "my_chat_member"]` and the webhook endpoint `{workers_dev_url}/api/telegram/webhook`.

Set the dashboard API base:

```bash
cd ../frontend
VITE_API_BASE=https://goldbot-api.<sub>.workers.dev/api npm run build
```

Dashboard:

```bash
cd ../frontend
VITE_API_BASE=https://goldbot-api.<sub>.workers.dev/api npm run build
# Pages: build command `npm run build`, output directory `dist`,
# and set VITE_API_BASE as a Pages environment variable.
```

## Local development

```bash
npm install
npm run db:local                                  # apply schema to the local D1
npm run dev                                       # http://127.0.0.1:8787
curl "http://127.0.0.1:8787/__scheduled?cron=*+*+*+*+*"   # fire one tick
```

`npm test` and `npm run typecheck` are the checks. The test suite runs inside
`workerd` against a real D1 database seeded from `migrations/`, so slot
idempotency, queue claiming and webhook de-duplication are exercised as SQL
rather than mocks.

## HTTP surface

| Route | Access |
| --- | --- |
| `GET /health` | public liveness |
| `GET /api/health/ready` | public readiness: 503 when D1 or the feed is stale |
| `GET /api/prices/latest`, `/api/prices/today`, `/api/prices/purity`, `/api/prices/chart/<range>` (1D, 7D, 30D) | public, dashboard reads |
| `GET /api/config` | public, cadence and tax labels |
| `GET /api/logs` | `X-Admin-Token` |
| `GET /api/admin/stats`, `/api/telegram/health` | `X-Admin-Token` |
| `POST /api/telegram/webhook` | `X-Telegram-Bot-Api-Secret-Token` |

## Quota headroom (Workers Free)

| Limit | This workload |
| --- | --- |
| 100,000 requests/day | ~1,440 cron + a few thousand API reads |
| 10 ms CPU per invocation | tick is 2 fetches + ~8 small statements; awaits are not CPU |
| 50 subrequests/invocation | ~10 on a normal tick, ~25 on a full sweep |
| 5 cron triggers | 2 |
| D1 100,000 rows written/day | ~2,600 |
| D1 5 M rows read/day | ~200,000 |
| D1 500 MB/database | ~315 k history rows/year, 90-day retention |

## Removed deployment artifacts

The paid host is gone from the repository: `backend/render.yaml`,
`frontend/render.yaml`, the keep-alive workflow, `backend/run_hourly.py` and the
local scheduled-task placeholder are all deleted. Nothing in the Worker depends
on them.

`backend/` remains as a reference implementation and is not deployed. If you
want it gone once the Worker has delivered for a day:

```bash
rm -rf backend
```

It stays in git history, so this is reversible.
