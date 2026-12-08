# Bullion Desk

A Telegram bot and one-page dashboard for Indian gold and silver spot prices,
converted from the international USD/oz quote at the current USD/INR rate.

- **Worker** (`worker/`): Cloudflare Worker on a one-minute cron. Polls the price
  source, stores snapshots, sends scheduled updates and price alerts, serves the
  JSON API and receives Telegram webhooks. D1 is the only datastore.
- **Dashboard** (`frontend/`): Vue 3 + Vite single page. Live quote cards, a saved
  price chart (1D/7D/30D), a Telegram call to action and a collapsed calculation.

Everything runs on Cloudflare free tiers: one Worker, one D1 database, one Pages
project, two cron triggers.

## Deployed instance

- Dashboard: <https://goldbot-dashboard-dep.pages.dev>
- API: <https://goldbot-api.vijayakumar-chinta15.workers.dev>
- Telegram bot: [@goldsilvebot](https://t.me/goldsilvebot?start=web)

## What the bot sends

| Mode | When |
| --- | --- |
| `daily` (default) | 09:00 and 23:00 IST on market days |
| `hourly` | Every hour at :00, 08:00–22:00 IST, on market days |
| `alerts_only` | When a metal moves 1% or more in 60 minutes |

A scheduled message looks like this:

```text
🥇 Gold    ₹1,08,513.28 /10g   ▲ 0.5% today
🥈 Silver    ₹1,287.03 /10g   ▲ 0.5% today
10:40 IST · spot converted to INR
Next update: 15:00 IST
```

The morning message compares with the previous close, the evening message adds
the day's high and low, and a price target prints `This alert is done.` with no
next-update line. Every chat is capped at 15 scheduled messages per IST day;
price targets are exempt. The operator pause switch stops all scheduled sends.

Commands: `/start`, `/price`, `/settings`, `/alert`, `/stop`, `/help`. Settings are
buttons only. In groups, settings require a Telegram administrator.

## Repository

```text
worker/            Cloudflare Worker (TypeScript, D1, vitest)
frontend/          Vue dashboard (Vite, Node test runner)
ARCHITECTURE.md    schedule, data model, API and design rationale
backend/           earlier Python implementation, not deployed
```

## Quick start

Prerequisites: Node 20+, a Cloudflare account, a Telegram bot token from
[@BotFather](https://t.me/BotFather).

```bash
cd worker
npm install
npx wrangler login
npx wrangler d1 create goldbot     # put the database_id in wrangler.toml
npm run db:local                   # apply migrations to the local D1
npm run dev                        # http://127.0.0.1:8787
```

Fire one scheduled tick locally:

```bash
curl "http://127.0.0.1:8787/__scheduled?cron=*+*+*+*+*"
```

Secrets (never committed):

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put ADMIN_TOKEN
```

Register the webhook after deploying:

```bash
TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... npm run webhook:set
```

Dashboard:

```bash
cd frontend
npm install
VITE_API_BASE=https://goldbot-api.vijayakumar-chinta15.workers.dev/api \
VITE_TELEGRAM_BOT=goldsilvebot \
  npm run build
```

`VITE_API_BASE` defaults to `/api`; `VITE_TELEGRAM_BOT` is optional and controls
the Telegram link target.

## Commands

```bash
cd worker
npm run typecheck      # tsc --noEmit
npm test               # vitest inside workerd against a real D1
npm run db:local       # apply migrations locally
npm run db:remote      # apply migrations to the production D1
npm run deploy         # wrangler deploy

cd frontend
npm test               # node --test
npm run build          # vite build
```

Deploy order: Worker and migration first, then the dashboard.

## Configuration

Vars live in `worker/wrangler.toml`; secrets do not.

| Var | Default | Meaning |
| --- | --- | --- |
| `MARKET_DATA_STALE_SECONDS` | `180` | A source quote older than this is not treated as live |
| `FX_STALE_SECONDS` | `300` | How old the USD/INR rate may be |
| `ALERT_MOVE_PERCENT` | `1` | Percent move in 60 minutes that triggers an alert |
| `DAILY_MESSAGE_CAP` | `15` | Scheduled messages per chat per IST day |
| `IMPORT_DUTY_GOLD_PERCENT` | `15` | Import duty before GST |
| `IMPORT_DUTY_SILVER_PERCENT` | `15` | Import duty before GST |
| `GST_PERCENT` | `3` | GST on the duty-paid value |
| `SWEEP_LIMIT` | `12` | Messages sent per tick |
| `ALLOWED_ORIGIN` | Pages host | CORS origin for the dashboard |
| `MARKET_HOLIDAYS` | built-in list | Comma-separated New York holiday dates |

`FEED_STALE_SECONDS` is a deprecated alias of `MARKET_DATA_STALE_SECONDS` and is
kept only for older deployments.

## HTTP surface

Public reads:

```text
GET /health
GET /api/health/ready
GET /api/prices/latest
GET /api/prices/today
GET /api/prices/purity
GET /api/prices/chart/1D | 7D | 30D
GET /api/config
```

Require `X-Admin-Token`:

```text
GET  /api/logs
GET  /api/admin/stats
GET  /api/telegram/health
POST /api/admin/config        {"paused": true|false}
```

Telegram calls `POST /api/telegram/webhook` with the secret token. An unsupported
chart range returns `400`; unknown paths return `404`.

## Limitations

- Prices are indicative converted spot, including import duty and GST. Dealer
  premiums, making charges and local taxes are not included. Not investment advice.
- The 1% alert is a simple 60-minute move check, not a statistical anomaly model.
- Cadence changes and alerts are Telegram-only; the dashboard is read-only.
- `backend/` is an earlier Python reference and is not deployed.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the schedule, schema, message contracts
and the design alternatives that were considered.
