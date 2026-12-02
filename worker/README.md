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
  market/             provider snapshot, history, purity, anomaly
  format/             Telegram MarkdownV2 message text
  ai/                 Z.ai client, generator, number verifier
  bot/                webhook router, commands, read-only questions
  telegram/           Bot API transport and error classification
migrations/           D1 schema, applied in order
test/                 unit + D1 integration tests (vitest)
```

## Cron triggers

| Expression | What it does |
| --- | --- |
| `* * * * *` | fetch the quote, archive on the chart cadence, claim due slots, fan out jobs, send up to `SWEEP_LIMIT` messages |
| `0 0 * * *` | retention: old jobs, slots, snapshots, generations, update ids |

Two of the five triggers the free plan allows.

Slots are idempotent by primary key, so the same minute never sends twice:

- `periodic:10m:2026-12-02T05:10:00.000Z` — 10-minute subscribers
- `periodic:hourly:2026-12-02T05:00:00.000Z` — hourly subscribers
- `market:open:2026-12-02` / `market:close:2026-12-02` — boundary notices (IST date)
- `alert:<symbol>:2026-12-02T05` — anomaly alerts, at most once per hour

## Configuration

Vars live in `wrangler.toml`. Secrets never do.

```bash
# Worker secrets (never in source). Copy the values from your deployment config.
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put ADMIN_TOKEN
npx wrangler secret put LLM_API_KEY        # only when AI_MESSAGE_ENABLED=1
```

| Var | Default | Meaning |
| --- | --- | --- |
| `UPDATE_INTERVAL_MINUTES` | `10` | delivery cadence for `hourly` subscribers |
| `CHART_SNAPSHOT_MINUTES` | `5` | history granularity |
| `FEED_STALE_SECONDS` | `300` | a reading older than this is rejected |
| `SWEEP_LIMIT` | `12` | messages per tick; bounds D1 subrequests |
| `AI_MESSAGE_ENABLED` | `0` | turn on Z.ai commentary |
| `LLM_PROVIDER` / `LLM_MODEL` | `zai` / `glm-4.7-flash` | free model by default |
| `ALLOWED_ORIGIN` | `*` | CORS origin for the dashboard |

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
npx wrangler secret put LLM_API_KEY        # only when AI_MESSAGE_ENABLED=1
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
| `GET /api/prices/latest`, `/api/prices/history`, `/api/prices/chart/:symbol` | public, dashboard reads |
| `GET /api/logs` | public; usernames and chat ids only with `X-Admin-Token` |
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
