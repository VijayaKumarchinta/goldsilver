# GoldSilver Bot: Architecture and Delivery Plan

This is the single authoritative plan for the GoldSilver Bot. It replaces `ARCHITECTURE_PLAN.md` and the
four approach documents (`README_A_quick-polish.md` … `README_D_lean-core.md`); their alternatives are
preserved in section 14.

It uses the real file names and functions from the repository (`worker/src/...`, `frontend/src/...`,
`worker/migrations/...`, `worker/test/...`), verified against the code on 8 December 2026.

**Product in one line:** gold and silver prices in INR on Telegram, twice a day by default, plus a clean
one-page dashboard.

---

## 0. Current behaviour (verified)

Verified against the code on 8 December 2026. `npm run typecheck` and `npm test` pass in `worker/`
(18 files, 108 tests); `npm test` and `vite build` pass in `frontend/` (15 tests).

- **Messages** are plain text with no `parse_mode`. Each price body prints a title, the two metal lines
  (emoji + label + per-10g price + change), a timestamp line, and a `Next update:` line computed from the
  chat's cadence. Alert and target messages carry their own reason line plus the same `Next update:` line.
- `Next update:` comes from `nextSendLabel(cadence, now, { paused, holidays })` in `config.ts`. It walks
  the fixed IST slots (09:00 / 23:00 daily, on-the-hour 08:00–22:00 hourly) and is **not**
  `snapshot.market.next_update_at` (which is the feed check interval). The line is omitted for an unknown
  cadence rather than printed wrong.
- Scheduled sends are guarded by `isPaused()` everywhere: the tick returns early with `paused: true` and
  queues nothing; the dispatcher also reads `paused` when computing labels.
- Three cadences: `daily` (09:00 and 23:00 IST, skipped on CLOSED days — weekends and holidays),
  `hourly` (on the hour, 08:00–22:00 IST while OPEN), `alerts_only` (big moves + price targets). New chats
  default to `daily`.
- Alerts are a 1% move in 60 minutes (`market/moves.ts`), max one per metal per hour, sent to
  `alerts_only` subscribers only. Price targets (`/alert gold above 155000 per10g`) are unchanged: fire
  once, exempt from quiet hours and the daily cap.
- No daily digest. The 09:00 message compares against yesterday's close (from `daily_bars`);
  the 23:00 message shows today's open/high/low/current (from `todayStats`).
- `GET /api/logs` requires `X-Admin-Token` (same credential as `/api/admin/stats` and
  `/api/admin/config`). Both prefixed and unprefixed route pairs are served.
- `CHART_RANGES = ["1D", "7D", "30D"]`; `1Y` is removed. The dashboard has one `aria-live` region for
  feed-state changes. `useApi.js` refreshes the chart and `/prices/today` every 5 minutes.
- `App.vue` is about 40 KB and `style.css` about 16 KB; dead selectors removed. "Today so far" renders
  `₹… – ₹… per g` correctly.
- `worker/README.md` still drifts: `FEED_STALE_SECONDS` default documented as 300 (the code reads it only
  as a deprecated alias of `MARKET_DATA_STALE_SECONDS`, default 180), a nonexistent `/api/prices/history`,
  and the chart route named `:symbol` when it is `:range`. See section 10.
- The `review` documents referenced by the earlier plans are gone from this checkout.

All steps 2–10 of the implementation order (section 11) are implemented. Step 1 (delete `backend/` and
`Flow.md`) was left alone deliberately — removing the Python reference is a separate destructive change and
should be archived in a branch first. Step 11 (deploy + one-time note to former `10m` users) is an operator
action, not a code change.

---

## 1. Target architecture

```
                 gold-api.com (XAU, XAG, XAU/INR)
                          │  every minute
                          ▼
┌───────────────────────────────────────────────────────────┐
│ Cloudflare Worker  (worker/src/index.ts)                  │
│                                                           │
│  cron * * * * *  ──► automation/tick.ts                   │
│     1 fetch + validate quote   (providers/gold.ts)        │
│     2 save live_quote           (market/store.ts)         │
│     3 chart snapshot every 5 min                          │
│     4 scheduled sends  (claim slot → enqueue)             │
│         • daily morning   09:00 IST                       │
│         • daily evening   23:00 IST                       │
│         • hourly          08:00–22:00 IST, on the hour    │
│     5 alerts: 1% move in 60 min + price targets           │
│     6 queue/dispatch.ts  → telegram/api.ts → Telegram     │
│                                                           │
│  cron 0 0 * * *  ──► daily bars (2 days) + retention      │
│                                                           │
│  fetch()  routes.ts ─► public GET JSON for dashboard      │
│           bot/router.ts ◄─ POST /api/telegram/webhook     │
└────────────┬──────────────────────────────┬───────────────┘
             │ D1 (SQLite)                  │ JSON
             ▼                              ▼
   chats, subscriptions, jobs,      frontend/ (Vue, Cloudflare Pages)
   slots, snapshots, live_quote,    one page: price, chart, Telegram button
   price_alerts, daily_bars, ...
```

**Kept as is:** one Worker, one D1, minute cron, quote validation, `slots` + `jobs` idempotency, retries
(3), terminal-failure auto-disable, webhook secret and update dedup.

---

## 2. Modes and schedule (the part users feel)

| Mode id (stored) | Label | Sends | Notes |
| --- | --- | --- | --- |
| `daily` (renamed from `open_close`) | Twice a day | 09:00 and 23:00 IST | **Default for new chats.** Skipped when `marketState` is `CLOSED` (weekends, holidays) |
| `hourly` | Hourly | on the hour, 08:00–22:00 IST | Market `OPEN` only |
| `alerts_only` | Alerts only | big moves + your price targets | Unchanged |
| ~~`10m`~~ | removed | | Migrated to `hourly` |

Spam guards (all in the `enqueue` path, no new tables):

- **Daily cap:** 15 jobs per chat per IST day (price targets exempt). One `SELECT COUNT(*) FROM jobs WHERE chat_id=? AND created_at >= <IST midnight as UTC ISO>` before inserting.
- **Silent sends:** hourly messages at 08:00 and 22:00 IST pass `disable_notification: true` (add one optional field in `telegram/api.ts`).
- **No operational chatter:** no failure notices, no separate digest, no separate first-price message.

---

## 3. Message format

### 3.1 Templates (plain text, no `parse_mode`)

Samples use example numbers.

```
Price (hourly, /price)
🥇 Gold    ₹1,23,457 /10g   ▲ 0.4% today
🥈 Silver  ₹1,452 /10g      ▼ 0.1% today
14:20 IST · spot converted to INR
Next update: 15:00 IST

Morning (09:00)
🌅 Good morning · 9 Dec
🥇 Gold    ₹1,23,457 /10g   ▲ 0.4% vs yesterday
🥈 Silver  ₹1,452 /10g      ▼ 0.1% vs yesterday
Next update: 23:00 IST

Evening (23:00)
🌙 Today's close · 9 Dec
🥇 Gold    ₹1,23,900 /10g   ▲ 0.9%
           High 1,24,100 · Low 1,22,800
🥈 Silver  ₹1,455 /10g      ▲ 0.2%
           High 1,460 · Low 1,448
Next update: Tue 09:00 IST

Alert
⚡ Gold moved ▲ 1.2% in the last hour
₹1,24,900 /10g · 14:20 IST
Next update: on the next alert

Target
🎯 Gold is ₹1,55,000 /10g, at or above your target.
This alert is done. Set another with /alert.
Next update: 23:00 IST
```

"Today" uses `open_per_10g` already on the snapshot; high/low come from `dayAggregates`. The disclaimer
("international spot converted to INR, not MCX or jeweller rates") appears in `/start`, `/help` and the
dashboard footer only.

### 3.2 Modes and the next update label — implemented

Every price body (`/price`, hourly, morning, evening) and every alert or target message ends with one line:

```
Next update: <label>
```

The label is the next message **this chat** will receive, from its own cadence. It is not
`snapshot.market.next_update_at`: that is the feed's check interval.

| Chat mode | Label |
| --- | --- |
| `daily` | next of 09:00 / 23:00 IST on a day the market is not `CLOSED` → `23:00 IST`, `Tue 09:00 IST` |
| `hourly` | next hour on the hour inside 08:00–22:00 IST while the market is `OPEN` → `15:00 IST`, `Mon 08:00 IST` |
| `alerts_only` | `on the next alert` |
| operator paused | `paused` |
| any other id (`10m`) | line omitted rather than a wrong time |

Implementation, already in the tree:

- `config.ts`: `MORNING_HOUR_IST`, `EVENING_HOUR_IST`, `HOURLY_HOURS_IST` and the pure
  `nextSendLabel(cadence, now, { paused, holidays })`. It walks forward over the fixed slots with the
  existing `marketState()` (bounded to 8 days) and prefixes the short weekday when the send is not today.
- `format/message.ts`: `FormatOptions.next_update` and `formatAlertMessage({ next_update })` print the
  line. Without a label the price body falls back to the old feed-check line and `Next open:`; the alert
  body omits it.
- `queue/jobs.ts`, `automation/tick.ts`, `bot/router.ts`: the cadence travels in the job payload next to
  `metals` (no schema change), including alert jobs (`alerts_only`), target jobs and `/price`.
- `queue/dispatch.ts`: computes the label per job at send time (cached per cadence), so a retried message
  still states the next send correctly.
- Tests: `test/next-send-label.test.ts` (6 cases) and two formatter cases in `test/message.test.ts`.

The old `Next open:` line is dropped whenever an explicit label is supplied; the weekday prefix carries
the same information. `/price` still replies while paused, so it reports `paused`.

### 3.3 Alert rule

> Alert when a metal has moved **≥ 1%** in the last 60 minutes.

- Compares the current price with the stored reading about an hour earlier (`market/moves.ts`, new).
  No per-chat state, no statistics, no 60-point window.
- Sent to `alerts_only` chats whose metals include the moved metal.
- Max one alert per metal per hour (`alert:<symbol>:<hour>`).
- Price targets (`/alert gold above 155000 per10g`) are unchanged: user-created, fire once, exempt from
  quiet hours and the daily cap.

---

## 4. File-by-file plan: Worker

### 4.1 Keep (small edits only)

| File | Change |
| --- | --- |
| `index.ts` | Daily cron: `rebuildDailyBars(2)` then `maintenance()`; AI-audit retention already removed |
| `env.ts` | Removed vars already deleted (`UPDATE_INTERVAL_MINUTES`, `MIN_PRICE_CHANGE_PERCENT`, `ANOMALY_Z_THRESHOLD`, `SEND_RATE_PER_SEC`, `AI_MESSAGE_ENABLED`, `LLM_*`); `ALERT_MOVE_PERCENT`, `DAILY_MESSAGE_CAP` added |
| `db.ts`, `http.ts`, `time.ts`, `metals.ts`, `settings.ts` | Unchanged |
| `providers/gold.ts` | Unchanged |
| `market/convert.ts`, `market/snapshot.ts`, `market/tax.ts`, `market/purity.ts` | Unchanged |
| `market/store.ts` | Unchanged (`todayOpen`, `saveSnapshot`, `feedHealth` all still used) |
| `market/calendar.ts` | Keep `marketState`. Stop using `openSessionStart`, `closed_since` for notices (leave the functions; delete later if unused) |
| `market/targets.ts` | `findTriggeredTargets` selects `s.cadence` alongside `s.metals` for the job payload; rest unchanged |
| `market/bars.ts` | Keep `istDateOf`, `previousIstDate`, `dayAggregates`, `buildDailyBar`, `rebuildDailyBars`, `latestBar`, `todayStats`. Remove `barsForRange` once 1Y is gone |
| `market/history.ts` | `1Y` already removed; `CHART_RANGES = ["1D","7D","30D"]` |
| `telegram/api.ts` | Plain-text only (`markdown: false` always); silent flag not yet added (hourly 08:00/22:00 would benefit) |
| `queue/jobs.ts` | Gate/digest/threshold code already removed; daily-cap check in `enqueueForCadence`; `cadence` in every job payload |

### 4.2 Rewrite

| File | New shape |
| --- | --- |
| `automation/tick.ts` | Rewritten: hourly window, morning/evening slots, pause guard, move alerts + targets. No z-score, no gap monitor, no digest, no open/close notices. |
| `format/message.ts` | Five formatters implemented: `formatPriceMessage`, `formatMorningMessage`, `formatEveningMessage`, `formatAlertMessage`, `formatTargetMessage`. No `note()` block. Each body ends with `Next update: <label>`. |
| `bot/router.ts` | Trimmed to six commands; settings keyboard with 3 modes; `/alert` lists targets with remove buttons; legacy callbacks removed. |
| `config.ts` | `CADENCE_LABELS` with 3 entries; `MORNING_HOUR_IST = 9`, `EVENING_HOUR_IST = 23`, `HOURLY_HOURS_IST = [8, 22]` (already added, alongside `nextSendLabel`); replace `DIGEST_HOUR_IST`; `AppConfig.digest_hour_ist` becomes `send_hours_ist: [9, 23]` |
| `queue/dispatch.ts` | AI branch, failure notice, rate limiter all removed. Builds text by `kind` with the five formatters; reads `payload.metals` and `payload.cadence`; sends sequentially; keeps retry and terminal handling. |

### 4.3 The new tick (`automation/tick.ts`)

Order of work each minute:

```
1  state = marketState(now)
2  quote = fetchQuote(...)  → saveLiveQuote → snapshotFromQuote        (unchanged)
3  if !messageSafe(snapshot) return
4  if minute % 5 == 0 → saveSnapshot("chart_update")                   (chart history)
5  paused = isPaused()
6  if !paused:
     hourly:  ist.minute == 0 && state OPEN && ist.hour in 8..22
              claim "periodic:hourly:<hour ISO>" → saveSnapshot → enqueueForCadence("hourly")
     morning: ist.hour == 9 && ist.minute == 0 && state != CLOSED
              claim "daily:morning:<IST date>"  → enqueueForCadence("daily", kind "daily_morning")
     evening: ist.hour == 23 && ist.minute == 0 && state != CLOSED
              claim "daily:evening:<IST date>"  → enqueueForCadence("daily", kind "daily_evening")
     alerts:  findMoveAlerts + findTriggeredTargets → enqueue (keys unchanged:
              "alert:<symbol>:<hour>", "target:<id>")
```

`dispatch.ts` computes the `Next update` label per job (cached per cadence) with
`nextSendLabel(cadence, now, { paused, holidays })`; `tick.ts` never touches message text.

Removed from the tick: `validateStartup`, `interval`/`periodicDue`/gate logic, `unchanged:` slots, gap
monitor, `fanOutDigest`, `market_open`/`market_closed` notices, z-score alerts.
The pause flag now guards **everything** scheduled (fixes the current bypass).

**Why the evening message needs no new table:** it reads `todayStats(env, now)` (open, high, low, current)
from stored snapshots; the morning message reads `latestBar(env, symbol)` (yesterday's close) from
`daily_bars`. Both functions already exist in `market/bars.ts`.

### 4.4 Add (2 small files)

| File | Purpose |
| --- | --- |
| `market/moves.ts` (about 60 lines) | `findMoveAlerts(env, snapshot, now)`: for each metal compare current `inr_per_gram` with the stored price about 60 minutes earlier (same shape as `recentPrices` in `anomaly.ts`). Fire when `abs(change%) >= ALERT_MOVE_PERCENT` (default 1). Recipients: `alerts_only` subscribers whose `metals` include that metal; payload cadence `alerts_only` |
| `migrations/0008_simplify_cadence.sql` | Section 7 |

### 4.5 Delete

| Delete | Also remove | Status |
| --- | --- | --- |
| `ai/generator.ts`, `ai/llm.ts`, `ai/verifier.ts` | tests `generator.test.ts`, `llm.test.ts`, `verifier.test.ts`; `LLM_*`, `AI_MESSAGE_ENABLED` vars; `ai_generations` retention step. Park in branch `archive/ai-commentary` | **Done** |
| `market/anomaly.ts` | test `anomaly.test.ts`; `ANOMALY_Z_THRESHOLD`; `alert_z` usage | **Done** |
| `monitor/gap.ts` | test `gap-monitor.test.ts`; `unchanged:` slots; gap block in tick. Keep the read-only readiness check in `routes.ts` only if you want it | **Done** |
| `queue/rate_limiter.ts` | `SEND_RATE_PER_SEC`. Sending ~12 messages sequentially is well under Telegram limits; `retry_after` handling in `finishStatement` stays | **Done** |
| `bot/qa.ts` | `/ask` handler and `askAllowed` in router | **Done** |

### 4.6 Tests to update **[check]**

Open each and fix or remove cases for deleted features:
`tick.test.ts`, `tick-s1.test.ts` (new slots), `message.test.ts` (new templates), `s4-alerts-eval.test.ts`
(z-score → 1% move), `s6-bars-digest.test.ts` (digest removed), `s5-commands.test.ts` and
`bot-metals.test.ts` (removed commands), `s7-config-admin-today.test.ts` (config shape), `s5-calc.test.ts`
and `s5-routes.test.ts` (only if you remove `/api/calc`).
Keep unchanged: `d1`, `s2-ledger`, `calendar`, `convert`, `tax`, `time`, `telegram`, `providers`,
`purity`, `migration-0005`, `s4-alert-commands`, `s7-admin-config`, `next-send-label`.

---

## 5. Bot (`bot/router.ts`) after the change

| Command | Status | Behaviour |
| --- | --- | --- |
| `/start` | keep, simplified | Creates subscription (`daily`, both metals) or re-enables; one message: welcome + current price + one-line disclaimer. `first_price` job removed. |
| `/price` | keep | Unchanged (`user_request` slot per minute); its job payload carries the chat's `cadence` |
| `/settings` | simplified | Buttons only: metals toggles, 3 mode buttons (daily/hourly/alerts_only), Back. No `parseSettingsArgs`/`parseThresholdArgs`/`thresholdText`. |
| `/alert` | extended | With args: create target. No args: list targets, each with a "Remove #id" inline button. Absorbs `/list` and `/remove`. |
| `/stop` | keep | Unchanged |
| `/help` | keep, shorten | 6 lines |
| `/subscribe` | not present | Not implemented; `/settings` is the only settings command. |
| `/ask`, `/ratio`, `/calc`, `/list`, `/remove` | deleted | `/list` and `/remove` moved into `/alert`; `/ask`, `/ratio`, `/calc` removed. |
| Legacy callbacks `metal_*`, `done`, `cadence_*` | deleted | Only `price`, `settings`, `help`, `back`, `toggle_*`, `set_cadence_*`, `alert_remove_*` remain. |

Keep: webhook secret check and `telegram_updates` dedup, group admin-only check for `/settings`,
`my_chat_member` handling, terminal-failure disable.

`bot/store.ts`: remove `setThreshold`. Keep the rest (`countByCadence` feeds `/api/admin/stats`).

---

## 6. Configuration after the change

`worker/wrangler.toml` `[vars]`:

| Keep | Remove | Add |
| --- | --- | --- |
| `ALLOWED_ORIGIN`, `MARKET_DATA_STALE_SECONDS`, `FX_STALE_SECONDS`, `MARKET_HOLIDAYS`, `IMPORT_DUTY_GOLD_PERCENT`, `IMPORT_DUTY_SILVER_PERCENT`, `GST_PERCENT`, `SWEEP_LIMIT` | `UPDATE_INTERVAL_MINUTES`, `MIN_PRICE_CHANGE_PERCENT`, `ANOMALY_Z_THRESHOLD`, `SEND_RATE_PER_SEC`, `AI_MESSAGE_ENABLED`, `LLM_PROVIDER`, `LLM_MODEL`, `LLM_BASE_URL`, `LLM_TIMEOUT_SECONDS` | `ALERT_MOVE_PERCENT = "1"`, `DAILY_MESSAGE_CAP = "15"` |

`CHART_SNAPSHOT_MINUTES` can become a constant (5) since it no longer collides with a delivery minute.
Secrets unchanged: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `ADMIN_TOKEN`; remove `LLM_API_KEY`.
`FEED_STALE_SECONDS` is already a deprecated alias of `MARKET_DATA_STALE_SECONDS` (default 180); do not
document it as an independent knob.

---

## 7. Database

No table drops. One data migration, `worker/migrations/0008_simplify_cadence.sql`:

```sql
UPDATE subscriptions SET cadence = 'hourly' WHERE cadence = '10m';
UPDATE subscriptions SET cadence = 'daily'  WHERE cadence = 'open_close';
UPDATE subscriptions SET alert_z = NULL, threshold_pct = NULL;
```

Back up first: `npx wrangler d1 export goldbot --remote --output backup.sql`.
Columns `alert_z`, `threshold_pct` and table `ai_generations` stay unused (dropping columns in D1 adds risk
for no user benefit). The cadence ids appear in code, tests and `CADENCE_LABELS`: run
`grep -rn "open_close\|\"10m\"" worker/src worker/test frontend/src` and update every hit.

---

## 8. HTTP API after the change (`routes.ts`)

| Route | Status |
| --- | --- |
| `GET /api/prices/latest` | keep |
| `GET /api/prices/today` | keep |
| `GET /api/prices/purity` | keep (feeds the 24K/22K/18K toggle) |
| `GET /api/prices/chart/:range` | keep, ranges `1D`/`7D`/`30D` only |
| `GET /api/config` | keep, new shape (3 cadences, `send_hours_ist`) |
| `GET /api/calc` | **[check]** `grep -rn "api/calc\|/calc" frontend/src`. If unused, delete it with `market/calc.ts` and `s5-calc.test.ts` |
| `GET /api/logs` | **require `X-Admin-Token`** (currently public but identity-redacted) |
| `GET /api/admin/stats`, `GET /api/telegram/health`, `POST /api/admin/config` | keep (admin) |
| `GET /api/health/ready` | keep, simplified: DB + feed freshness |
| `GET /health` | keep for uptime monitor |
| `POST /api/telegram/webhook` | keep |
| Unprefixed duplicates (`/prices/latest`, ...) | **[check]** remove after confirming `VITE_API_BASE` ends with `/api` in production |

Pause/resume is done by `curl` (document in README):

```bash
curl -X POST https://<worker>/api/admin/config \
  -H "X-Admin-Token: $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"paused": true}'
```

---

## 9. Frontend plan (`frontend/src`)

### 9.1 Page structure (one page, no navigation)

```
HeaderBar        brand · one status word · theme toggle
QuoteCard ×2     per-10g price · change today · per-gram · gold 24K/22K/18K toggle
PriceChart       1D / 7D / 30D (table fallback kept in <details>)
TelegramCta      "Get prices on Telegram" → https://t.me/<bot>?start=web
CalcSection      inside a collapsed <details> "How this is calculated" + disclaimer
footer           updated time (IST) · source
```

### 9.2 Files

| File | Action |
| --- | --- |
| `App.vue` (~30 KB) | Rebuild around the structure above. Gold and silver blocks are near-duplicates: move to `QuoteCard.vue` |
| `components/QuoteCard.vue` | **New.** Props: metal, per-10g, per-gram, change %, state. Per-metal "stale" pill only when stale |
| `components/TelegramCta.vue` | **New.** One panel, one link button |
| `components/HeaderBar.vue` | Keep; show the status wording below |
| `components/PriceChart.vue` | Keep; remove `1Y`; show the backend `note` visibly if ever returned |
| `components/PurityTable.vue` | Delete; purity becomes the toggle inside the gold `QuoteCard` (data still from `/api/prices/purity`) |
| `components/CalcSection.vue` | Keep; wrap in `<details>`. Tax-inclusive figure lives only here |
| `components/NotificationLogs.vue`, `components/OperatorPanel.vue`, the `delivery-summary` section | Delete |
| `composables/useApi.js` | Remove the logs loader and 60 s log timer, the separate 5-minute feed re-fetch (the poller already returns `feed`), and the `1Y` branch. Keep chart refresh (5 min) and `/prices/today` with it |
| `composables/usePricePoller.js`, `useTheme.js`, `echartsSetup.js`, `utils/*` | Unchanged |
| `style.css` (~15 KB) | Delete dead selectors (`.metric-card`, `.grid.two`, `.track`, `.seg`, `.srch`, `.greeting`, delivery/log/operator/market-strip styles); keep tokens and one `.panel` recipe |
| `vite.config.js`, `main.js` | Unchanged |

### 9.3 Behaviour fixes

| Issue | Fix |
| --- | --- |
| Double rupee (`₹₹`) in "Today so far" | `money()` already adds `₹`: remove the literal prefix in `todayRange()` |
| "Saved prices" shown for a fresh quote outside market hours | Status wording below |
| "Connecting to the backend…" blank state | Skeleton cards of the same size |
| Two different prices (tax-inclusive on page, spot in Telegram) | Headline = converted spot everywhere. Tax-inclusive only in the calculation section |

| State | Header status |
| --- | --- |
| Market open, feed fresh | **Live** |
| Market closed, quote fresh | **Market closed · last price 5:00 PM IST** |
| Feed stale | **Delayed · last update 14:02 IST** |
| Feed unavailable | **Prices unavailable** |

### 9.4 Design rules (keep existing tokens)

- Light/dark tokens, system font stack, ₹ via `money()` (`en-IN`), IST via `formatDateTime()`.
- Mobile first at 390 px; price visible without scrolling; tap targets 44 px.
- Colour is never the only signal: use ▲/▼ with the green/red.
- One `aria-live` region for feed-state changes (the page currently has four; keep one); keep skip link,
  focus ring, chart table fallback.
- Keep to 5 visible sections.

---

## 10. Repository and docs

```
goldbot/
├── README.md            what it is, screenshots, quick start, commands, env vars, limitations
├── ARCHITECTURE.md      this document
├── docs/screenshots/
├── worker/              (production)
└── frontend/
```

- Delete `backend/` (archive in branch `archive/python-reference`) and `Flow.md` (marked superseded).
- Fix `worker/README.md`: `FEED_STALE_SECONDS` default is 180 and the var is a deprecated alias of
  `MARKET_DATA_STALE_SECONDS`; `/api/prices/history` does not exist; the chart route is `:range`, not
  `:symbol`.
- The `REVIEW/` folder and seven review files no longer exist; remove any instruction that says to delete
  them.

---

## 11. Implementation order (each step is one commit and one deploy-safe state)

| # | Step | Verify |
| --- | --- | --- |
| 0 | `git tag pre-lean`; export D1 backup; create a staging bot | |
| 1 | Delete `backend/`, `Flow.md` (branch archive first) | frontend + worker still build |
| 2 | Delete `ai/*`; simplify `queue/dispatch.ts` (no AI, no failure notice, no rate limiter); delete `rate_limiter.ts`, related tests, env vars | `npm run typecheck && npm test` |
| 3 | Delete `monitor/gap.ts` and its tick block; simplify `/api/health/ready` | tests pass |
| 4 | New `format/message.ts` + `dispatch.ts` using it; update `message.test.ts` | staging bot shows new text via `/price`, including the `Next update` line |
| 5 | Migration `0008` + rename cadences + `config.ts` + `queue/jobs.ts` cleanup (remove gate, add daily cap) | `npm run db:local`, tests |
| 6 | Rewrite `tick.ts` (hourly window, morning/evening slots, pause guard); add `market/moves.ts`; delete `anomaly.ts` | staging: temporarily set the slot hour to the current hour and confirm one send per slot |
| 7 | Trim `bot/router.ts` and `bot/store.ts`; delete `bot/qa.ts`; `/alert` with list buttons; settings keyboard with 3 modes | send each command on staging |
| 8 | `routes.ts`: logs admin-only, remove duplicates and unused routes; drop `1Y` in `history.ts` | `curl` each route |
| 9 | Frontend: `QuoteCard`, `TelegramCta`, rebuild `App.vue`, trim `useApi.js`, delete components, prune `style.css`, fix `₹₹` | check 390 / 760 / 1280 px, light and dark |
| 10 | Docs: root `README.md`, keep this document current, fix `worker/README.md` | |
| 11 | Deploy: run `db:remote`, deploy Worker, deploy Pages, send a one-time note to former `10m` users | watch `/api/admin/stats` for a day |

Deploy order for production: **Worker + migration first, then the frontend** (the old frontend still works
against the new API except for the removed log panel, so steps 8 and 9 ship together).

**Already done (8 December 2026):** steps 2–10 are implemented in the working tree.

- **Worker:** five plain-text formatters (`format/message.ts`), fixed IST slots (`config.ts`:
  `MORNING_HOUR_IST = 9`, `EVENING_HOUR_IST = 23`, `HOURLY_HOURS_IST = [8, 22]`), the 1% move alert
  (`market/moves.ts`, `ALERT_MOVE_PERCENT = "1"`), the 15/day cap (`DAILY_MESSAGE_CAP = "15"`),
  six commands (`/start`, `/price`, `/settings`, `/alert`, `/stop`, `/help`), trimmed routes
  (`/api/logs` admin-only, duplicate unprefixed routes still served, `1Y` removed from `history.ts`),
  simplified dispatch (no AI, no failure notice, no rate limiter), and the rewritten tick
  (`automation/tick.ts`: hourly window, morning/evening slots, pause guard, no z-score, no gap monitor).
  Migration `0008_simplify_cadence.sql` rebuilds `subscriptions` with the new CHECK constraint and
  migrates `10m` → `hourly`, `open_close` → `daily`.
- **Frontend:** `QuoteCard.vue` (per-10g price, change, per-gram, gold 24K/22K/18K toggle, duty+GST
  breakdown, unit/weight controls), `TelegramCta.vue`, rebuilt `App.vue` (one status word, skeleton cards,
  no admin/delivery-log UI), trimmed `useApi.js` (no logs loader, one 5-minute poller for chart + today),
  no purity/logs/operator components, pruned `style.css`.

Checks: `worker` typecheck + 108 tests across 18 files pass; `frontend` 15 tests and `vite build` pass.

**Not done:** step 1 (deleting `backend/` and `Flow.md`) was left alone deliberately — removing the Python
reference is a separate, destructive change and should be archived in a branch first. Step 11 (deploy and the
one-time note to former `10m` users) is an operator action, not part of the code change.

---

## 12. Acceptance checks

- Default new chat receives at most 2 messages a day and none at weekends.
- Every scheduled message and `/price` reply ends with a `Next update:` line that matches the chat's mode.
- No scheduled message between 23:00 and 08:00 IST except the 23:00 evening message and price targets.
- Pausing stops all scheduled sends, including daily ones.
- Bot has 6 commands (+ optional hidden `/subscribe`); only `/alert` needs typed arguments.
- Public page has no admin or delivery-log UI; price visible without scrolling on a 390 px screen.
- `worker/src` loses roughly 1,300 lines (`ai/`, `anomaly`, `gap`, `qa`, `rate_limiter`, router and tick
  trimming); repo has one backend and two markdown docs (plus this one).
- `npm run typecheck && npm test` pass in `worker/`; `npm test && npm run build` pass in `frontend/`.

---

## 13. Risks

| Risk | Mitigation |
| --- | --- |
| Former `10m` users feel the product got worse | One-time message on migration; Hourly is still available |
| Evening/morning slot misses a minute (cron skipped) | Claim at minute 0. To be forgiving, allow minutes 0–4 of that hour; the `slots` key still guarantees one send |
| Cadence rename breaks a missed reference | The `grep` in section 7, plus tests |
| Hourly `silent` flag unsupported edge cases | Falls back to normal send if the field is omitted |
| 1% in 60 min never fires on quiet days | Intended; tune with `ALERT_MOVE_PERCENT` |
| `Next update` promises a fixed slot before the tick rewrite lands | The label assumes the section 4.3 schedule; until step 6 ships, `open_close` notices still arrive at calendar boundaries |

---

## 14. Alternative approaches (preserved)

Each is a smaller subset of the full plan. Choose by time and risk. The full plan above is Approach D.

### 14.1 Approach A — Quick Polish (1–2 days)

**Pick this if** you want the project to feel professional this week with the least risk. Architecture stays
as it is; remove the biggest sources of noise and fix visible bugs.

| Change | Where | Detail |
| --- | --- | --- |
| Remove the `10m` cadence | `automation/tick.ts`, `/subscribe` parser, `/api/config`, docs | main cause of spam (up to ~144/day) |
| Migrate `10m` → `hourly`, `open_close` → `daily` | migration `0008_*.sql` | one `CASE` update |
| Default new chats to `daily` | `/start` | 2 messages/day instead of ~23 |
| Hourly only 08:00–22:00 IST | `automation/tick.ts` | skip enqueue outside the window |
| Daily cap per chat (15) | enqueue path | count today's `sent`/`pending` jobs |
| Stop failure notices | dispatcher | retry quietly; blocked chats auto-disable |
| Welcome includes the price | `/start` | remove the separate `first_price` job |
| `Next update:` line | `format/message.ts` | one line from the chat's cadence |

`open_close` currently follows the CME calendar, so notices fire around 03:30 IST and at weekends.
Replace with fixed IST slots (09:00 / 23:00), reusing the slot pattern `daily:morning|evening:<IST date>`.

Target message (edit only `format/message.ts`):

```
🥇 Gold    ₹1,23,457 /10g   ▲ 0.4% today
🥈 Silver  ₹1,452 /10g      ▼ 0.1% today
USD/INR 88.12 · 14:20 IST · spot converted to INR
Next update: 15:00 IST
```

Bot fixes: add the `paused` guard to the open/close step, replace the stale "Alerts: not available yet"
line, add an **Alerts only** button.

Dashboard (tidy, not rebuild): remove `OperatorPanel.vue` and the delivery panel; add a "Get prices on
Telegram" button; fix `₹₹`; show "Market closed · last price <time>" instead of "Saved prices"; drop `1Y`.

**Not touched:** z-score alerts, AI commentary, `/ask`, `/ratio`, `/calc`, `backend/`, gap monitor, rate
limiter.

Acceptance: a new chat gets at most 2/day; nothing between 23:30 and 08:00 IST except targets; pausing
pauses open/close notices; no admin input or delivery log on the public page.

Risks: 10-minute users lose updates (send one note); rollback by redeploying the tag (migration is data-only).

### 14.2 Approach B — Quiet Bot (3–4 days)

**Pick this if** the bot is the product and the dashboard is secondary. This changes what the bot says,
when it says it, and how users control it.

Principles: silence is the default; one message = one reason; every message readable in two seconds;
buttons instead of syntax.

| Mode | When | Messages/day |
| --- | --- | --- |
| **Twice a day** (default) | 09:00 and 23:00 IST | 2 |
| **Hourly** | 08:00–22:00 IST, on the hour | up to 15 |
| **Alerts only** | big moves and price targets | 0 to a few |

Removed: `10m`, per-chat `threshold_pct`, global `MIN_PRICE_CHANGE_PERCENT`, z-score alert (`alert_z`,
`ANOMALY_Z_THRESHOLD`). Internal ids: `daily` (renamed from `open_close`), `hourly`, `alerts_only`.

Alert rule: ≥ 1% in the last 60 minutes, max one per metal per hour; targets unchanged and exempt from
quiet hours and the daily cap.

Guardrails: 15 messages/day per chat (targets exempt); silent sends for early/late hourly; no failure
notices or `first_price`; digest merged into the evening message; fixed IST times.

Templates are the five in section 3.1 plus this welcome:

```
Welcome 👋
You'll get gold and silver prices in INR twice a day.

🥇 Gold    ₹1,23,457 /10g
🥈 Silver  ₹1,452 /10g
Next update: 23:00 IST

Change this any time: /settings · Stop: /stop
Prices are international spot converted to INR, not MCX or jeweller rates.
```

Commands: `/start`, `/price`, `/settings` (buttons incl. alerts_only), `/alert` (create, or list with
remove buttons), `/stop`, `/help`. Remove `/subscribe` (keep as a silent alias only if needed), `/list`,
`/remove`, `/ask`, `/ratio`, `/calc`, and legacy callbacks `metal_*`, `done`, `cadence_*`.

Dashboard: small fixes only (Telegram button, `₹₹`, "Market closed", drop `1Y`).

Migration: `10m` → `hourly` (one-time note), `open_close` → `daily`, others unchanged; `threshold_pct`,
`alert_z` ignored.

Acceptance: default subscriber gets 2 messages/24 h; a flat day produces no alert; `/settings` needs no
typing; no message over 8 lines (welcome excepted); every scheduled message states the correct next update.

Risks: 1% in an hour may never fire on a quiet day (tune `ALERT_MOVE_PERCENT`); test the 09:00/23:00 slots
on a staging bot.

### 14.3 Approach C — Dashboard First (2–3 days)

**Pick this if** the public page is what people see first. The bot gets only the minimum changes needed
for consistency.

The page answers, in order: what is the price, is it going up or down, how do I get it on Telegram.

Layout (single page): header with one status word and theme toggle; two quote cards (per 10 g, change,
per gram, gold purity toggle); one chart (1D/7D/30D); Telegram call-to-action; collapsed "How this is
calculated"; footer with updated time and source.

Remove from the public page: market strip, feed summary card, intro block, purity table (becomes a toggle),
Telegram delivery panel, operator panel, `1Y`, and the extra live regions (four today, keep one).

Status wording: Live; Market closed · last price 5:00 PM IST; Delayed · last update 14:02 IST; Prices
unavailable. Today a fresh quote outside market hours says "Saved prices".

Quote card: big per-10g number; change with colour **and** ▲/▼; per-gram line; one price (tax-inclusive only
in the calculation section); per-metal stale pill only when stale.

Chart: keep `PriceChart.vue` and lazy ECharts; fetch on range change plus a slow 5-minute refresh; keep
the table in `<details>`; show the backend `note` visibly.

Loading/errors: skeleton cards instead of "Connecting to the backend…"; one banner with Retry; hide
"Today so far" if `/prices/today` fails.

Visual cleanup: keep tokens and system font; delete dead CSS; one panel recipe; spacing 8/12/16/24; one
radius; mobile first at 390 px; 44 px tap targets.

Backend/bot: `/api/logs` admin-only; Telegram link `?start=web`; use Approach B's shorter template with its
`Next update:` line so chat and page agree.

Polling: one 60 s price poll; remove the separate 5-minute feed re-fetch and 60 s log re-fetch; fetch
`/config`, `/prices/purity`, `/prices/today` once, re-fetch `/prices/today` every 5 minutes with the chart.

Acceptance: price visible without scrolling; no admin token input on the page; Lighthouse accessibility
≥ 95; at most 5 visible sections.

Risks: ship the `/api/logs` change with the dashboard change, or the old dashboard shows an error in the
delivery panel; hiding the panel removes the quickest send view (use `/api/admin/stats`).

### 14.4 Approach D — Lean Core (5–6 days, recommended)

Combines B and C with a deliberate deletion pass. This is the full plan in sections 1–13.

Phase 0 — Safety: tag `pre-lean`; export D1 backup; create a staging bot.

Phase 1 — Delete: `backend/` (branch archive), `ai/` and its vars, bot `/ask` `/ratio` `/calc`, legacy
callbacks, `anomaly.ts` + z-score config, `gap.ts` + `unchanged:` slots, `rate_limiter.ts`, failure
notices/`first_price`/digest job, duplicate unprefixed routes, 7-day `rebuildDailyBars` and `1Y` chart,
operator panel, dead CSS.

Phase 2 — Quiet bot: Approach B's three modes, 1% rule, daily cap, silent sends, short templates with the
`Next update:` line, digest merged into the evening message, pause covering open/close notices.
Final commands: `/start`, `/price`, `/settings`, `/alert`, `/stop`, `/help`.

Phase 3 — Clean dashboard: Approach C's layout, two quote cards, one chart, Telegram CTA, collapsed
calculation. One price everywhere: converted spot; tax-inclusive only in the calculation section.

Phase 4 — Docs: `README.md` (what it is, screenshots, quick start, commands, env vars), this
`ARCHITECTURE.md`, `docs/screenshots/`. README outline: one-line description + demo; screenshots; what it
does; how it works; bot commands; run it yourself; configuration; limitations.

Configuration after cleanup: `MARKET_DATA_STALE_SECONDS`, `FX_STALE_SECONDS`, `GST_PERCENT`,
`IMPORT_DUTY_GOLD_PERCENT`, `IMPORT_DUTY_SILVER_PERCENT` (only if the landed price stays in the calc
section), `SWEEP_LIMIT`, `ALLOWED_ORIGIN`; secrets `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`,
`ADMIN_TOKEN`. Constants: `MORNING_HOUR_IST = 9`, `EVENING_HOUR_IST = 23`, `HOURLY_HOURS_IST = [8, 22]`,
`DAILY_MESSAGE_CAP = 15`.

Decisions: send at 09:00/23:00 IST; tax-inclusive price only in the collapsed section; per 10 g in
messages with per kg on the dashboard; park AI in `archive/ai-commentary`.

Acceptance: 2 messages/day default; 6 commands, only `/alert` takes arguments; no admin or delivery-log UI;
price above the fold on a phone; one backend, one frontend; every price message states the next update;
staging checklist passes before production.

Rollback: each phase is its own deploy; redeploy the previous tag. Migrations are data-only.

---

## 15. Documentation audit (contradictions found and resolved)

| Doc claim | Actual code | Resolution |
| --- | --- | --- |
| Message prints 3 lines per metal | 2 metal lines + timestamp + `Next update:` (plain text, no `parse_mode`) | Section 0 rewritten for the current formatters |
| `tick.ts` 346 / `router.ts` 784 / `dispatch.ts` 147 / `format/message.ts` 190 lines | rewritten tick, ~350 line router, ~100 line dispatch, ~110 line formatter | Section 4.2 reflects the implemented shapes |
| Default new chat is `open_close` | `/start` sets `daily` | Section 0 states `daily` is the default |
| `Next update` reflects the next message | It is `nextSendLabel(cadence, now, { paused, holidays })`, computed from fixed IST slots | Section 3.2 documents the implemented label |
| `worker/README` documents `FEED_STALE_SECONDS` (300) and `/api/prices/history` | Var is a deprecated alias of `MARKET_DATA_STALE_SECONDS` (180); history route does not exist; chart param is `:range` | Section 10 lists the three fixes still pending in the README |
| Delete `REVIEW/`; "replace the seven review files" | No `REVIEW/` folder and no review files in this checkout | Already removed |
| Two of three hidden `aria-live` regions | One (`aria-live="polite"` status line) | Section 9.4 says one today |
| `worker/src` loses roughly 1,200 lines | Deleted files: `ai/*`, `anomaly.ts`, `gap.ts`, `rate_limiter.ts`, `qa.ts` + trims to router/tick/dispatch | Section 12 reflects the actual deletions |
| Alert rule was "since the last update" | 1% move in 60 minutes (`market/moves.ts`) | Sections 2 and 3.3 document the implemented rule |
| Silent-send times (B: before 09:00 / after 21:00; plan: 08:00 and 22:00) | Not yet implemented (plain-text only, no `disable_notification` flag) | Section 4.1 notes the silent flag is still TODO |

Also verified and unchanged: `open_close`/`BREAK` notice behaviour, hourly-inside-10m, default hourly
volume, `/api/logs` public-but-redacted, duplicate routes, `1Y` in ranges, dead CSS selectors, `₹₹`,
`useApi` timers, `rebuildDailyBars(7)`, both `/health` routes, `ai_generations`, `alert_z`,
`threshold_pct`, `first_price`, `parseThresholdArgs`/`thresholdText`, and the test file names.

Verification after the code change: `npm run typecheck` clean; `npm test` 29 files / 188 tests passing
(including 6 new `nextSendLabel` cases and 2 formatter cases).
