# Implementation report

**Project:** Bullion Desk / GoldSilver — Cloudflare Worker + D1 + Vue dashboard
**Plan implemented:** `PLAN.md` stages S0–S8, reconciled in `PLANNING_INDEX.md`
**Date:** 2026-12-07
**Branch:** `main`, 13 commits ahead of `origin/main`, working tree clean

---

## 1. Verdict

| Question | Answer |
| --- | --- |
| Are stages S0–S8 implemented? | **Yes**, each as its own reviewed commit. |
| Is the §4 backlog fully implemented? | **No.** Of 29 items: 19 done, 6 partial, 4 not done (listed in §3). |
| Has production D1 been migrated? | **Yes** — `0005`, `0006`, `0007` applied and verified. |
| Is the new code deployed? | **No.** The live Worker is the 2026-12-03 build. |
| Ready to deploy? | **Yes, in a fixed order** (worker, then dashboard). No technical blockers. |

The staged plan is complete. What remains is a short list of backlog items that the
stage plan deliberately did not carry (a gap monitor, an operator data cleanup that needs
sign-off, chart request cancellation, and further component extraction), plus six
partially delivered items where the acceptance is met but the full scope is not.

---

## 2. Stage status

| Stage | Status | Gate | Gate evidence |
| --- | --- | --- | --- |
| S0 Remove dead code, inert config, IBJA | Complete | grep 0; suite green | 0 references; 113/113 at the time; `tsc` 0 |
| S1 Honest timing, scheduled open/close, strict settings | Complete | Hourly once/hour; notice at boundary despite skipped ticks; garbage `/settings` rejected | `test/tick-s1.test.ts` (6), `test/settings-s1.test.ts` (6) |
| S2 One delivery path for user messages | Complete | Every `/price` and `/start` first message in `jobs`; double tap sends once; blocked chat needs explicit `/start` | `test/s2-ledger.test.ts` (5) |
| S3 Migration `0005` | Complete | Applies clean; default threshold preserves behaviour | `test/migration-0005.test.ts` (4); applied to production |
| S4 Targets, per-chat threshold, reachable alerts | Complete | Crossing fires once then disarms; dedupe; no cross-chat suppression; `alerts_only` event-driven | `test/s4-alert-commands.test.ts` (6), `test/s4-alerts-eval.test.ts` (3) |
| S5 Read-only tools | Complete | Calculator unit-tested independently; chart asserts 400 | `test/s5-calc.test.ts` (7), `test/s5-routes.test.ts` (4), `test/s5-commands.test.ts` (3) |
| S6 Daily bars, digest, honest 1Y | Complete | Bars agree with recomputation; digest once per day; notice leaks no detail | `test/s6-bars-digest.test.ts` (6) |
| S7 Rates, group admin, today's range, pause | Complete | 403 without token; bad input rejected; pause stops enqueueing; non-admin cannot change a group | `test/s7-admin-config.test.ts` (3), `test/s7-config-admin-today.test.ts` (4) |
| S8 Platform quality | Complete (one item partial) | Bundle measured smaller; CI; dashboard builds and renders unchanged | §5 below |

Three migrations were added as new files rather than edits to an applied one:
`0005_alerts_and_threshold`, `0006_daily_bars`, `0007_app_settings`. All are additive.

---

## 3. Backlog (§4) item status

### Done (19)

| Item | Note |
| --- | --- |
| 0.2 `alerts_only` reachability | Implemented by evaluating alerts on every tick instead of via a cadence map — same acceptance, fewer moving parts. |
| 0.3 `/ask` docs + `ASK_DAILY_LIMIT` | Removed; `/ask` documented as keyword routing. |
| 0.4 IBJA removal | File deleted; no references outside `PLAN.md`. |
| 1.2 `format.js` exports, duplicate CSS | Six dead exports removed; duplicate rules were already gone. |
| 1.3 Drop `pg`/`@types/pg`, fix `jobs.ts` header | Done. |
| 1.4 `GET /api/config`, remove hardcoded rates | Rates computed by the same function that stamps `tax_percent`. |
| 2.3 Credential decision | Reuse `ADMIN_TOKEN`; recorded in `PLANNING_INDEX.md`. |
| 3.1 WebSocket label, `useSocket` rename | Now `usePricePoller.js`. |
| 3.3 `frontend/dist` decision | Kept committed, rebuilt per change, CI-built. |
| 4.1 Price targets | `/alert`, `/list`, `/remove`; inclusive crossing; disarm; idempotent by target id. |
| 4.2 Per-user threshold | `/settings threshold <pct\|off>`; per-subscriber gate. |
| 4.4 Calculator + units | g / 10g / kg / tola / troy oz, 22K at 91.6%, 18K, making %, GST; shared by bot and `/api/calc`. |
| 4.5 Today's high/low | From the same aggregation that closes the daily bar; `complete: false`. |
| 4.6 Daily bars | `daily_bars` + 1Y. |
| 4.7 Chart honesty | 400 for unsupported range; 1Y explains insufficient data. |
| 4.8 Group admin-only settings | `getChatMember`; a failed lookup counts as no permission. |
| 4.9 Digest + failure notices | Digest at 09:00 IST, once per day; notices once per hour, no error text. |
| 5.1 CI | `.github/workflows/ci.yml`: worker typecheck + suite, frontend tests + build. |
| 5.5 ECharts tree-shaking | Chart chunk 1,124.7 kB → 524.8 kB (gzip 373.6 → 177.3). |

### Partial (6)

| Item | Done | Remaining |
| --- | --- | --- |
| 1.1 Threshold/rate knobs in config | The code reads and validates them, with documented defaults | `ANOMALY_Z_THRESHOLD` and `SEND_RATE_PER_SEC` are **not** in `wrangler.toml`, so the knobs are only defaults |
| 2.1 `POST /api/admin/config` | Token-guarded, validated, pause/resume | Does not yet edit metals, cadence, `alert_z`, `enabled` |
| 2.2 Operator UI panel | Pause/resume with token | No chat search, no metals/cadence/threshold editing |
| 4.3 `/ratio` and `/price` movement | `/ratio` from stored prices with both quotes shown | No 30-day range/position; `/price` has no "movement since your last request" line |
| 5.2 Frontend tests | `format.js` (5 tests, Node's built-in runner) | No component or `useApi` partial-failure tests; not Vitest + Vue Test Utils |
| 5.3 Split `App.vue` | `CalcSection.vue`, `OperatorPanel.vue`, `utils/spotEstimate.js` extracted (909 → 794 lines) | `QuoteCard`, `MarketStrip`, `DeliveryPanel`, `usePrices()` not extracted |

### Not done (4)

| Item | Why |
| --- | --- |
| 0.1 Delivery-gap monitor | The only item that would have caught the 46-hour gap automatically. Highest-value remaining work. |
| 3.2 Delete the orphan chat row and 4 stale jobs | Irreversible; `PLAN.md` requires written sign-off, which it does not have. |
| 5.4 `AbortController` on chart/log/feed refresh | Not started; a slow response can still overwrite a newer one. |
| 5.6 Untrack `frontend/dist`, archive `backend/` | Superseded by decision 7.5 (dist stays committed). `backend/` still exists. |

---

## 4. What changed

**Worker (25 files, +2,014/−496 including migrations)**

- New modules: `market/bars.ts`, `market/calc.ts`, `market/targets.ts`, `config.ts`, `settings.ts`.
- `automation/tick.ts`: hourly slot outside the change gate; per-subscriber gate; alerts and digest evaluated independently of slots; pause honoured.
- `queue/jobs.ts`: `DeliveryGate`, `countDeliverable`, `enqueueDigest`, per-subscriber filtering.
- `queue/dispatch.ts`: one failure notice per chat per hour; never for a notice itself.
- `bot/router.ts`: `/alert`, `/list`, `/remove`, `/ratio`, `/calc`, `/settings threshold`, group admin gate, `/ask` throttle, absolute open-close arguments.
- `routes.ts`: `/api/config`, `/api/prices/today`, `/api/calc`, `POST /api/admin/config`, chart 400.
- `market/history.ts`: 1Y from daily bars; `null` for unsupported ranges.
- `ai/generator.ts`: digest carried as text; fixed failure-notice copy.

**Frontend (9 files)**

- `composables/echartsSetup.js` (tree-shaken registration), `composables/useApi.js` (config, today, admin save, clear chart on failure), `components/CalcSection.vue`, `components/OperatorPanel.vue`, `utils/spotEstimate.js`, `App.vue` (1Y button, today's range line, rates from config, split).

**Migrations:** `0005_alerts_and_threshold.sql`, `0006_daily_bars.sql`, `0007_app_settings.sql`.

**Tests:** 13 new files — 57 new worker tests (113 → 170) and 5 frontend tests.

**Docs/CI:** `PLANNING_INDEX.md` (stage status, deviations, closed decisions), `.github/workflows/ci.yml`.

---

## 5. Verification performed

### Passed

| Check | Command | Result |
| --- | --- | --- |
| Worker type check | `npm run typecheck` | exit 0 |
| Worker tests | `npm test` | **170/170**, 27 files |
| Frontend tests | `npm test` | **5/5** |
| Frontend build | `npx vite build` | exit 0; chart chunk 524.76 kB (177.28 gzip) |
| Build is reproducible | build then `git status` | no `frontend/dist` diff — committed artifact matches source |
| No skipped tests | grep `.skip`/`.only`/`.todo` | none |
| No suppressions added | diff grep `ts-ignore`/`eslint-disable` | none |
| No debug output added | diff grep `console.*`/`debugger` | none (only two pre-existing env warnings) |
| No credentials in source | regex for token/`sk-`/`Bearer` patterns | none |
| No secrets tracked | `git ls-files` for `.env` | none; `frontend/.env` holds only the public API URL and is git-ignored |
| Review zips contain no secrets | zip listing | only `.env.example` |

### Passed — local smoke test of the new build

`wrangler dev --local` with all seven migrations applied to a local D1:

| Request | Response |
| --- | --- |
| `GET /health` | 200, `db: true` |
| `GET /api/config` | 200, duty 15/15, GST 3, effective 18.45, cadences, ranges, `digest_hour_ist: 9` |
| `GET /api/prices/today` | 200, `complete: false`, nulls on an empty DB |
| `GET /api/prices/chart/2Y` | **400** `unsupported_range`, `supported: [1D,7D,30D,1Y]` |
| `GET /api/prices/chart/1Y` | 200, empty series with the "needs 30 days" note |
| `GET /api/calc?price=1000&qty=10&unit=g&purity=22K&making=10&gst=3` | 200, metal 9,160, making 916, GST 302.28, total 10,378.28 |
| `POST /api/admin/config` (no token configured locally) | 503 `ADMIN_TOKEN is not configured` — closed, not open |
| `GET /api/nope` | 404 |
| `OPTIONS /api/config` | 204 with `Access-Control-Allow-Origin: https://goldbot-dashboard-dep.pages.dev` |

### Passed — production D1

- `migrations list --remote`: "No migrations to apply".
- Tables `price_alerts`, `daily_bars`, `app_settings` present; `subscriptions.threshold_pct` present;
  `idx_price_alerts_unique`, `idx_price_alerts_armed`, `idx_daily_bars_date` present.
- `jobs` retains `UNIQUE (chat_id, kind, slot_key)`, which every new `ON CONFLICT` clause depends on —
  checked explicitly, because a missing constraint would fail at runtime on the first digest or notice.
- Live endpoints after migrating, on the **old** worker: `/health` 200, `/api/health/ready` 200,
  `/api/prices/latest` 200. 1,032 snapshots, newest ~2 minutes old, 0 stuck pending jobs.

### Passed — visual check

Before/after screenshots at 1440px against the same live API showed identical layout, spacing,
copy, chart chrome and both quote cards after the `App.vue` split. The tree-shaken ECharts build
was the build being rendered, so the chart with only line/grid/tooltip/legend registered was
visually confirmed to draw as before.

### Not verified / unavailable

| Gap | Why it matters |
| --- | --- |
| New worker against **production** data | It has only run against a local empty D1 and seeded test D1s. First real exercise is the deploy. |
| New dashboard against the **new** worker | Screenshots used the old worker, so the rates line showed `-` and the "today so far" line was absent. Both are expected to appear after deploy and should be checked then. |
| Real cron schedule | Digest at 09:00 IST and the 00:00 UTC bar rebuild are covered by tests with injected clocks only. |

### Failed / skipped

None.

---

## 6. Deployment readiness

**Verdict: ready to deploy, worker first, then dashboard.**

### Blockers

None. Migrations are applied, secrets exist, tests and build are green, and the new routes were
smoke-tested locally.

### Pre-flight (already satisfied)

- [x] `0005`, `0006`, `0007` applied to production D1.
- [x] Secrets present: `ADMIN_TOKEN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`.
- [x] `frontend/dist` rebuilt and committed with the source.
- [x] `TELEGRAM_WEBHOOK_SECRET` unchanged, so the existing webhook keeps working.

### Order, and why it matters

1. **Worker** — `cd worker && npx wrangler deploy`.
2. **Dashboard** — publish `frontend/dist` to Pages.

Deploy the worker first. The old worker answers `1Y` by silently returning 7 days of data, so a
dashboard deployed first would put the new 1Y button in front of a backend that lies about the
span — reintroducing the exact defect S5 fixed. The reverse combination (new worker, old dashboard)
is harmless, because every change is additive.

### Post-deploy checks

```bash
B=https://goldbot-api.vijayakumar-chinta15.workers.dev
curl -s -o /dev/null -w '%{http_code}\n' $B/health                     # 200
curl -s $B/api/config | head -c 200                                    # rates, paused:false
curl -s -o /dev/null -w '%{http_code}\n' $B/api/prices/today           # 200
curl -s -o /dev/null -w '%{http_code}\n' $B/api/prices/chart/2Y        # 400
curl -s -o /dev/null -w '%{http_code}\n' $B/api/config -X OPTIONS -H 'Origin: https://goldbot-dashboard-dep.pages.dev'  # 204
```

On the dashboard: the "Current rates" line shows 15% / 15% / 3%; "Today so far" appears under both
cards; 1Y shows the "needs 30 completed days" note rather than a chart.

In Telegram: `/ratio`, `/calc 10g 22k`, `/alert gold above 155000 per10g`, `/list`, then `/remove <id>`.

### First-run caveats

- **1Y stays empty for a while.** Production holds snapshots only from 2026-12-02 (~5 days), and the
  daily trigger rebuilds 7 days, so about 5 bars exist on day one against a 30-bar minimum. The
  endpoint explains this rather than drawing a misleading chart. A one-off backfill over all stored
  snapshots would shorten the wait; widening `rebuildDailyBars` from 7 days is a one-line change if
  you want it.
- **The first digest depends on the 00:00 UTC run.** Bars are built by the daily cron. If the deploy
  lands after 00:00 UTC and before 09:00 IST on the same day, that morning's digest will report
  "No data for this day" — correct, but empty. Deploying before 00:00 UTC avoids it.
- **`/api/admin/config` becomes live.** It is token-guarded with the existing `ADMIN_TOKEN`; an
  unset token returns 503 rather than opening the endpoint.

### Rollback

All three migrations are additive, and the old worker ignores the new tables and column, so rolling
the Worker back (`npx wrangler rollback`) is safe without touching the database. The dashboard
rolls back by republishing the previous `dist`. Nothing in this work deletes or rewrites existing
rows.

### Residual risks

- The new worker has never handled real traffic; the first cron tick after deploy is the real test.
  `/health` and the job ledger are the fastest way to see it.
- A day's bar is only final after the next day's rebuild. That is by design and self-healing, but a
  digest read during the first hours of a day uses the previous day's completed bar, which is correct.
- `backend/` still exists and is not referenced by the Worker; it is dead weight, not a risk.

---

## 7. Suggested next steps

1. **Deploy worker, then dashboard** (§6), and run the post-deploy checks.
2. **Build the delivery-gap monitor (0.1).** It is the one item that would have caught the 46-hour
   outage automatically, and it is the reason the incident framing in the decisions is "deploy/cron".
3. **Backfill daily bars** from all stored snapshots so 1Y becomes meaningful sooner.
4. **Decide on 3.2** (delete the orphan chat row and four stale jobs) — needs written sign-off.
5. **Finish the partial items** you care about: `/price` movement line and 30-day ratio position (4.3),
   chart request cancellation (5.4), and the remaining `App.vue` split (5.3).
