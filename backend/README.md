# Backend

Backend code for the GoldSilver Bot dashboard.

This directory is the Flask + Flask-SocketIO process. It serves the built
frontend SPA at `/`, exposes REST API endpoints, runs a Telegram webhook, and
executes scheduled jobs via APScheduler.

## Features

- **Live price feed** from gold-api.com (gold, silver, USD/INR)
- **Multi-user Telegram bot** with subscriptions, commands, and AI commentary
- **Price alerts** via anomaly detection (z-score)
- **Q&A bot** for price queries (`/ask` command)
- **Admin endpoints** for stats and logs (protected by ADMIN_TOKEN)

## API Endpoints

### Health

| Endpoint | Description |
|----------|-------------|
| `GET /api/health` | Status, DB, feed health, scheduler state |
| `GET /api/health/ready` | Readiness check for load balancers |
| `GET /api/health/scheduler` | List of scheduled jobs and next run times |
| `GET /api/health/telegram` | Telegram bot and chat validation |

### Prices

| Endpoint | Description |
|----------|-------------|
| `GET /api/prices/latest` | Current gold/silver prices, FX, market status |
| `GET /api/prices/chart/1D` (or `7D`, `30D`, `1h`) | Chart history for specified range |
| `GET /api/prices/purity` | Gold karat breakdown (24K, 22K, 18K) + silver 999 |

### Logs (requires `X-Admin-Token` header)

| Endpoint | Description |
|----------|-------------|
| `GET /api/logs` | Recent job delivery logs |

### Admin (requires `X-Admin-Token` header)

| Endpoint | Description |
|----------|-------------|
| `GET /api/admin/stats` | Chat counts, subscription counts, pending jobs |

### Telegram Webhook

| Endpoint | Description |
|----------|-------------|
| `POST /telegram/webhook/<secret>` | Receive and route Telegram updates |

### Frontend

| Endpoint | Description |
|----------|-------------|
| `GET /` | Dashboard SPA (serves `frontend/dist/index.html`) |

### Socket.IO Events

| Event | Description |
|-------|-------------|
| `connect` | Client connects, receives initial price |
| `price_update` | Price updates broadcast to all clients |

## Scheduled Jobs

| Job | Interval | Description |
|-----|----------|-------------|
| `price_poll` | Every 20 seconds | Fetch live prices from gold-api.com |
| `chart_snapshot` | Every 5 minutes | Save chart history snapshot |
| `market_open` | Daily at market open | Capture market open |
| `market_close` | Daily at market close | Capture market close |
| `weekly_close` | Weekly close | Capture weekly close |
| `periodic_update` | Every 10 minutes | Send Telegram notifications to subscribers |

## Telegram Bot Commands

| Command | Description |
|---------|-------------|
| `/start` | Start the bot, create chat and subscription |
| `/subscribe` | Subscribe to price updates (with optional params) |
| `/price` | Get current prices |
| `/stop` | Unsubscribe and leave |
| `/help` | Show help /
| `/ask <question>` | Ask a price question (e.g., "/ask gold price yesterday") |
| `/settings` | Adjust subscription settings |

## Run Locally


```bash
cd backend
python run.py
```

The app listens on `http://0.0.0.0:5000`.

## Required Environment Variables

| Variable | Description |
|----------|-------------|
| `DATABASE_URL` | PostgreSQL connection string |
| `SECRET_KEY` | Flask secret key |
| `TELEGRAM_BOT_TOKEN` | Telegram bot token from BotFather |

## Optional Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `TELEGRAM_CHAT_ID` | - | Default chat for notifications (for single-user mode) |
| `ADMIN_TOKEN` | - | Token for accessing `/api/logs` and `/api/admin/*` |
| `WEBHOOK_PATH_SECRET` | - | Secret for Telegram webhook path |
| `TELEGRAM_WEBHOOK_SECRET` | - | Telegram's webhook secret |
| `PUBLIC_BASE_URL` | - | Public URL for webhook registration |
| `AUTO_SET_WEBHOOK` | `0` | Auto-register webhook on startup (`1` to enable) |
| `AI_MESSAGE_ENABLED` | `0` | Enable AI-generated commentary (`1` to enable) |
| `UPDATE_INTERVAL_MINUTES` | `10` | Telegram notification interval in minutes |
| `FEED_STALE_SECONDS` | `300` | Seconds before feed is considered stale |
| `SEND_RATE_PER_SEC` | `25` | Rate limit for Telegram message sends |
| `TROY_OUNCE_IN_GRAMS` | `31.1035` | Troy ounce to grams conversion |
| `MIN_USD_INR` | `50` | Minimum acceptable USD/INR rate |
| `MAX_USD_INR` | `150` | Maximum acceptable USD/INR rate |

## Deployment

The app is deployed on [Render](https://render.com) with:
- **Web service**: gunicorn with 1 worker, 100 threads
- **Database**: PostgreSQL (starter plan)
- **Health check**: `GET /api/health/ready`

See `render.yaml` for the full deployment configuration.

