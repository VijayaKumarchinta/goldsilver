# Bullion Desk — Overview

A one-page summary of the project. For deep detail see [README.md](README.md), [Flow.md](Flow.md) and [worker/README.md](worker/README.md).

## What it is

Live gold and silver prices for India, shown on a web dashboard and sent to people who subscribe on Telegram. Prices are quoted in US dollars per troy ounce and converted to rupees using the current USD/INR rate, then adjusted for Indian import duty and GST.

## What is on live

- **Dashboard:** https://goldbot-dashboard-dep.pages.dev — the price cards, history chart and calculation notes.
- **API (Worker):** https://goldbot-api.vijayakumar-chinta15.workers.dev — serves prices, health checks and the Telegram webhook.

## Build

Frontend: `cd frontend && npm run build` (output `frontend/dist`). Worker: `cd worker && npx wrangler deploy`. Tests: `cd worker && npx vitest run`.

## What it does, in short

- Shows live gold/silver spot, the day's change and a history chart.
- Sends periodic price messages to Telegram subscribers who pick gold, silver or both and a cadence.
- Alerts when a price moves unexpectedly, and answers natural-language questions with grounded data.

## Who it's for

Anyone who wants a quick India gold/silver price without opening a broker site, and people who'd rather have it pushed to their phone than check a page.

## Notes

- The `backend/` folder is the original Python service, kept as a reference. It is **not** deployed.
- The Worker holds no always-on machine; scheduling is done by Cloudflare cron.