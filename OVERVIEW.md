# Bullion Desk — Overview

A one-page summary of the project. For deep detail see [README.md](README.md), [Flow.md](Flow.md) and [worker/README.md](worker/README.md).

## What it is

Live gold and silver prices for India, shown on a web dashboard and sent to people who subscribe on Telegram. Prices are quoted in US dollars per troy ounce and converted to rupees using the current USD/INR rate, then adjusted for Indian import duty and GST.

## What is on live 

- **Dashboard:** <https://goldbot-dashboard-dep.pages.dev> — the price cards, history chart and calculation notes.
- **API (Worker):** <https://goldbot-api.vijayakumar-chinta15.workers.dev> — serves prices, health checks and the Telegram webhook.
- **Bot:** @goldsilvebot - which got the full configuration

## How a new user starts

The bot only answers when someone sends a command, so a first contact needs `/start`. There is no auto-welcome on a plain message.

1. Someone opens the bot in Telegram and sends `/start`.
2. The handler registers the chat and creates a subscription if there is none: **gold and silver, every hour**. `/subscribe` also creates one if it doesn't exist, and `/start` never overwrites metals or cadence once they exist — it only re-enables a stopped one.
3. It replies with a welcome naming what they are actually getting, plus three inline buttons: 📊 Current price, ⚙️ Settings, 📖 Help.
4. If they had used the bot before and ran `/stop`, `/start` re-enables their old metals and cadence instead of overwriting them.

**The first price message does not come from `/start`.** It arrives on the next scheduled slot — within one hour on the default cadence, or in 10 minutes if they pick the 10-minute cadence. `/start` explains the subscription but does not send a price.

To change anything, `/subscribe gold 10m` (metals first, cadence optional), `/settings` for a button menu, or `/stop` to unsubscribe. `/start` again to come back. See `README.md` for the full command list and `worker/src/bot/router.ts` for the exact messages.

**Before the first command, nothing is subscribed:** the bot only acts on a command, so a user who just says "hi" gets no reply and no price. The chat row is still recorded for later.

## What it does, in short

- Shows live gold/silver spot, the day's change and a history chart.
- Sends periodic price messages to Telegram subscribers who pick gold, silver or both and a cadence.
- Alerts when a price moves unexpectedly, and answers natural-language questions with grounded data.

## Who it's for

Anyone who wants a quick India gold/silver price without opening a broker site, and people who'd rather have it pushed to their phone than check a page.

## Notes

- The `backend/` folder is the original Python service, kept as a reference. It is **not** deployed.
- The Worker holds no always-on machine; scheduling is done by Cloudflare cron.
