# Review — evidence and corrections (Revision 4)

Evidence is either (a) a read of the file, (b) a read-only query against production D1, or
(c) a live HTTP call. Nothing is speculative. Every claim below was re-checked against the
code on 2026-12-07; where an earlier statement was wrong, it is corrected in §1.

## 1. Corrections to the previous review

| Previous claim | Verified fact | Effect |
|---|---|---|
| `ibja.ts` is dead code, delete or document | No imports anywhere (`grep -rn ibja` → 0 outside its own file). File header says: "ROLLBACK PROVIDER … kept until the new provider is verified in production and can then be deleted." It returns the same `Quote` contract as `providers/gold.ts`. | **Decision changed by you: remove it.** It is an unreferenced second integration (2 endpoints + FX) for a product that explicitly excludes IBJA. Delete the file; do not keep it as a rollback. |
| `ANOMALY_Z_THRESHOLD` is validated but never wired | `market/anomaly.ts:19-25` reads it and falls back to `DEFAULT_Z = 2.5`. It works; `wrangler.toml` just does not set it. | Documentation/config omission, not a defect. |
| `SEND_RATE_PER_SEC` unset ⇒ rate limiting off | `queue/rate_limiter.ts:21-24` defaults to 25/s when the variable is absent. Rate limiting is on. | The earlier claim was wrong. |
| `/ask` is rule-based, so removing the cap is correct | `/ask` really is keyword routing (no LLM call). But `README.md:244-258` describes a **model that chooses tools** (`get_price_at`, `get_day_summary`, `get_range_change`) with a daily cap. Neither exists. | The defect is the documentation. Fix the README; the cap question is moot until then. |
| "AI is optional/off, nothing depends on it" | `queue/dispatch.ts:70` calls `generateText` for every job; with the flag off it returns a verified template. The path is live, not dormant. | Keep the AI layer and its tests. |

## 2. Findings

### B1 — ~46 h of deliveries lost with no warning (critical)

Production D1, read-only queries on 2026-12-07:

| UTC day | `slots` | `jobs` | `snapshots` |
|---|---|---|---|
| 2026-12-02 | 74 (first slot 12:00 UTC) | 41 | — |
| 2026-12-03 | 120 | 169 | — |
| 2026-12-04 | 151 | 258 | 273 |
| **2026-12-05** | **0** | **0** | **142** (`chart_update` 00:05 → 23:55) |
| **2026-12-06** | **7** (23:00–23:50 only) | **10** | 148 (`chart_update` 00:05 → 23:55, plus 5 `periodic` at 23:00–23:50) |
| 2026-12-07 | 45 (to 06:25) | 78 | 78 |

`12-02` starting at 12:00 UTC is normal business hours, not a gap.

Mechanism in `automation/tick.ts`: a `chart_update` snapshot is written on **every** tick; a
`periodic` slot requires `minute % UPDATE_INTERVAL_MINUTES === 0` **and** market `OPEN`. On
12-05 and until 23:00 on 12-06 the ticks were offset to `:05, :15, …` — so `:00/:10/:20…`
ticks never ran, `periodicDue` was never true, and no slot was ever claimed. Deliveries
stopped; the feed kept refreshing; the chart kept updating; **nothing logged or alerted**.

This is why the delivery-gap monitor (P0/0.1) is the first item: every existing signal
(`/health`, `/api/health/ready`, the dashboard "Delivered" badge, the jobs ledger) reflects
the latest event, not the absence of expected ones.

### B2 — `alerts_only` is advertised but not reachable from the periodic path
- `queue/jobs.ts:81` — `WHERE s.enabled = 1 AND s.cadence = ? AND c.status = 'active'`.
  Reachable cadences: `10m`, `hourly`, `open_close`.
- `market/anomaly.ts:91` — separate query with `s.cadence = 'alerts_only'`.
- `tick.ts:163` — `fanOutAlerts` is called only inside the `changed` branch of the periodic
  delivery.
- `README.md:51` advertises `alerts_only`; `router.ts:32` labels it "only on significant moves".

A subscriber choosing `alerts_only` depends on an unrelated periodic tick having a price
change before alerts are even evaluated. Confirmed by the code path; not covered by any test
(`anomaly.test.ts` tests targets, not reachability).

### B3 — `/ask` is keyword routing; the README describes a tool-calling agent
`bot/router.ts:339-425`: `includes()` branches for compare/ratio, "yesterday" + an explicit
`YYYY-MM-DD`, an explicit dated question, 24-hour change words, else latest price. No LLM call
(`chatCompletion` is imported only by `ai/generator.ts`, which is the message-commentary path).
`high`/`low`/`today` are not intents. `/alert` does not exist as a command — only z-score
anomalies.

### B4 — Dead configuration and dead code (narrower than previously stated)
- `ASK_DAILY_LIMIT`: declared (`env.ts:50`), validated (`tick.ts:49-54`), **never read**.
- `format.js`: `pct`, `pctSigned`, `formatDate`, `formatFullDate`, `formatDayMonth`,
  `dayOfWeek`, `isWeekend`, `moneyRaw` have no importers in `frontend/src`.
- `worker/package.json` lists `pg` + `@types/pg`; nothing imports them.
- `queue/jobs.ts:1-6` header still describes PostgreSQL `SERIALIZABLE`/transactions that the
  D1 port does not use.
- `.calc-note` is declared twice in `App.vue`; `.calc-disclaimer` is `display: none`.
- `ibja.ts` is unreachable and, per the Revision 4 decision, **is removed** (§1).
- **README §10.3/§10.4/§10.5 and §11:** `/price` does not compare to the previous request;
  `/ratio` does not exist; `/settings threshold` does not exist; there is no `/api/prices/history`
  route (the chart route is `/api/prices/chart/<1D|7D|30D>`, and an unknown range silently
  serves 7D). The README describes these as existing or planned; the plan treats them as P4 work.

### B5 — Production data hygiene (read-only today)
- Chat `-5307909918`: `chats.status='active'`, **no `subscriptions` row** → can never receive.
- Chats `123` and `999999999`: `status='blocked'`, subscriptions `enabled=0`; they account
  for the 2 `dead` + 2 `failed` jobs dated 2026-12-02 (dev leftovers).
- B1 is an incident, not a cleanup item.
- Deleting rows is irreversible — requires explicit sign-off.

### B6 — Frontend: correct logic, stale label, duplicated constants
- `App.vue:333` "Listens over WebSocket". `useSocket.js` polls `/prices/latest` every 60 s;
  no WebSocket client in `package.json`. The label is wrong, the code is right.
- `App.vue:193-196`: `TAX_MULTIPLIER = 1.1845`, `DUTY_PERCENT = 15`, `GST_PERCENT = 3`
  duplicate the Worker's `IMPORT_DUTY_*_PERCENT` / `GST_PERCENT`. A rate change needs a
  frontend redeploy to be reflected.
- `useApi.js` is good: `allSettled`, last-good retention, `feedLive` requires LIVE feed **and**
  open market **and** both quotes LIVE.
- No frontend test runner; no CI (`.github/` absent); Worker is 113 tests / 15 files green.

## 3. What is good and should not regress

- `feedLive` logic (LIVE feed + market open + both quotes LIVE) — a stale price is never
  shown as live.
- `useApi` `allSettled` + last-good retention per endpoint.
- `PriceChart` uses a real time axis; gaps stay proportional.
- Reduced-motion honoured; skip link; `sr-only` live regions for feed/delivery/data.
- Webhook secret checked; `handleUpdate` idempotent on `update_id`.
- Job ledger: `UNIQUE (chat_id, kind, slot_key)`, leases, backoff `[30,120,480]`,
  `retry_after` from Telegram, terminal states on 403/404, and `enabled=0` set when a chat
  is blocked.
- Retention: jobs 14 d, snapshots 90 d, slots 30 d, generations 30 d, updates 7 d — bounded
  and deliberate.

## 4. Test coverage gap that let B1 and B2 ship

- No test that an `alerts_only` subscription is reachable from the periodic path (B2).
- No test that a missing expected slot is detected (B1).
- No router-level test for `/ask` intents or for `/price` movement, so the README/behaviour drift was invisible.
- No frontend tests at all.

These four checks are worth more than a small feature, because they are what prevented B2
and what would have caught B1 within an hour.

## 5. State of the tree

No source, config, or data was changed by this review. Production D1 was queried with
`SELECT` only. `git status` shows only the two pre-existing changes (`OVERVIEW.md`
modified, `Gold_Silver_App_Software_Engineering_Audit.md` deleted) plus the new review files.