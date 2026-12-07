# Bullion Desk — Consolidated Refactoring Plan (Revision 4)

**This document supersedes Revision 3.** It incorporates the Revision 4.0 product README
(§1–§24), removes the IBJA provider from the plan and from the codebase, and corrects the
README's claims about what the current branch actually contains.

Base: commit `08c2898`, plus live production D1 queried 2026-12-07 (read-only).

> **Revision 4 summary of changes**
>
> 1. **`ibja.ts` is removed** — the file is deleted, not kept as a rollback. It is moved to
>    Explicit exclusions (§2.2, §17) and is not part of any future work unless you re-open
>    that scope decision deliberately.
> 2. Every README claim about the current branch was re-checked against the code and the
>    production database. Where the README describes something that does not exist yet, this
>    plan says so instead of carrying it as "planned" work.
> 3. The delivery-gap finding from Revision 3 remains the top priority and is now Step 1.

---

## 1. Corrections: what the README and earlier drafts got wrong

Each row is a claim, what the code actually does, and the consequence for the plan.

| Claim | Verified fact | Consequence |
| --- | --- | --- |
| "`providers/ibja.ts` is a deliberate rollback worth keeping" | **Decision changed by you: the provider is out of scope.** It is not imported by the Worker, calls no endpoint the Worker uses, and would have to fetch AM/PM per-10g rates plus FX from a second service. | **Remove the file**, its header comment, and every mention from `worker/README.md`. Do not keep it "just in case" — an unreferenced provider is a future contributor's trap, and the README explicitly excludes IBJA as an official benchmark. |
| "`ANOMALY_Z_THRESHOLD` is validated but not wired" | `market/anomaly.ts:19-25` reads it and falls back to `DEFAULT_Z = 2.5`. It **works**; `wrangler.toml` simply omits it. | Documentation/config omission, not a defect. Set it explicitly or document the default. |
| "`SEND_RATE_PER_SEC` unset ⇒ rate limiting off" | `queue/rate_limiter.ts:21-24` defaults to **25/s**. Rate limiting is **on** in production. | Earlier claim was wrong. The variable only tunes the default. |
| "`/ask` is an LLM tool-calling agent with a daily cap" | `/ask` is `includes()` keyword matching in `bot/router.ts:339-425`. **No LLM call** (`chatCompletion` is used only by the message-commentary path). There is no per-chat counter. | The README must say "keyword-matched answers". `ASK_DAILY_LIMIT` is genuinely inert — remove it. |
| "The AI layer is optional and off; nothing depends on it" | `queue/dispatch.ts:70` calls `generateText` for **every** job; with `AI_MESSAGE_ENABLED=0` it returns a verified template fallback. The path is live, not dormant. | Keep the AI layer and its tests. It is a fallback path, not dead code. |
| "The README describes a calculator, threshold alerts and `/ratio` as existing features" | **None of them exist.** `grep -c '"/alert"\|"/list"\|"/remove"\|"/ratio"\|threshold'` in `bot/router.ts` = 0 for each. The dashboard has a "How These Prices Are Worked Out" **explanation**, not a calculator. | The README's §2.1 "Included in the current product scope" overstates the product. These are **planned**, and the plan's §15/§16 table already treats them that way. |
| "`/price` returns movement since the previous request" | It does not. `router.ts:144-159` formats the latest snapshot with `formatPriceMessage`, which emits `USD/oz`, `INR/gram`, `INR/10g`, market status and next update — **no** previous-request comparison, no high/low, no landed breakdown. | §10.3 of the README is a feature request, not current behaviour. |
| "`GET /api/prices/history` and `/api/prices/chart/:symbol` exist" | There is no `/prices/history` route. The chart route is `GET /api/prices/chart/:range` (`routes.ts:321-322`), where `:range` is `1D`/`7D`/`30D` and anything else silently falls back to 7D. | §11's route table is aspirational. Only `/api/prices/chart/<range>` exists. |
| "The reviewed frontend contains a hardcoded `1.1845`" | **True** — `App.vue:193`. | Real defect; Step 2 stands. |

**Net effect:** removing `ibja` removes a decision, not just a file. The plan gains one
deletion task and one exclusion. Everything else is sequencing.

---

## 2. What is actually broken or missing (verified)

### B1. ~46 hours of deliveries silently lost — highest priority

Production D1, read-only queries on 2026-12-07:

| Day (UTC) | `slots` | `jobs` | `snapshots` |
| --- | --- | --- | --- |
| 2026-12-02 | 74 (from 12:00) | 41 | — |
| 2026-12-03 | 120 | 169 | — |
| 2026-12-04 | 151 | 258 | 273 |
| **2026-12-05** | **0** | **0** | **142** |
| **2026-12-06** | **7** (23:00–23:50 only) | **10** | 148 |
| 2026-12-07 | 45 (so far) | 78 | 78 |

Mechanism: `automation/tick.ts` writes a `chart_update` snapshot on every tick, but a periodic
slot requires `minute % UPDATE_INTERVAL_MINUTES === 0` **and** market `OPEN`. On 12-05 and until
23:00 on 12-06 every tick was offset to `:05, :15, …`, so the `:00/:10/:20…` ticks never ran
and `periodicDue` was never true. Deliveries stopped; the feed kept refreshing; nothing logged
or alerted.

`/health`, `/api/health/ready`, the dashboard's "Delivered" state and the jobs ledger were all
green. Each reflects the latest event, not the absence of expected ones.

**Fix (P0, Step 1):** compare *expected* slots against *actual* slots, not "did anything arrive".
Alert an operator once per incident when a 10-minute slot is missing for N consecutive ticks,
or when snapshots exist but no slot was claimed for > 2 intervals.

### B2. `alerts_only` is advertised but unreachable from the periodic path

`queue/jobs.ts:81` filters `s.cadence = ?`, so only `10m`/`hourly`/`open_close` are reachable
there. `market/anomaly.ts:91` handles `alerts_only` with a separate query, and `tick.ts:163`
calls `fanOutAlerts` only inside the `changed` branch of the periodic delivery. A subscriber
who chooses `alerts_only` depends on an unrelated periodic tick having a price change before
alerts are even evaluated.

`README.md:51` advertises the cadence; the Revision 4 README §10.2 repeats it and calls the
defect "confirmed". Confirmed.

### B3. `/ask` is keyword matching; the docs describe a model agent

`bot/router.ts:339-425`: branches for compare/ratio, "yesterday" plus an explicit
`YYYY-MM-DD`, an explicit dated question, 24-hour change words, else latest price.
`high`/`low`/`today` are **not** intents. There is no `/alert`, `/list`, `/remove`, `/ratio`,
or `/settings threshold`. `README.md` §5.3 (Revision 3) and the Revision 4 README's
"calculator / threshold alerts" positioning both overstate it.

### B4. Dead and inert configuration / dead code

- `ASK_DAILY_LIMIT`: declared (`env.ts:50`), validated (`tick.ts:49-54`), **never read**. Remove.
- `providers/ibja.ts`: unreachable. **Remove (Revision 4 decision).**
- `format.js`: `pct`, `pctSigned`, `formatDate`, `formatFullDate`, `formatDayMonth`,
  `dayOfWeek`, `isWeekend`, `moneyRaw` have **no importers**. Dead surface.
- `worker/package.json`: `pg` + `@types/pg` are dependencies; nothing imports them. The
  `jobs.ts:1-6` header still describes PostgreSQL transactions the D1 port does not use.
- `App.vue`: `.calc-note` declared twice; `.calc-disclaimer` is `display: none`.
- **Docs describe a Socket.IO connection that does not exist.** `Flow.md` §10.1 and README §2.1
  show `Browser ◄──Socket.IO──►` and a `price_update` broadcast; `README.md:302` says the
  dashboard polls every 60 s (correct). `socket.io` is in no `package.json` and imported nowhere;
  `useSocket.js` polls `/prices/latest` on a 60 s timer. The label and `Flow.md` are wrong,
  the code is right. Fix the docs (and rename `useSocket.js` → `usePricePoller.js`, item 3.1).

### B5. Data hygiene (production, read-only today)

- Chat `-5307909918` is `active` with **no `subscriptions` row** → can never receive.
- Chats `123` and `999999999` are `blocked`, `enabled = 0`, and account for the 2 `dead` +
  2 `failed` jobs dated 2026-12-02 (dev leftovers).
- 2026-12-05/06 lost all delivery slots (B1) — an incident, not a cleanup item.
- Deleting rows is irreversible; needs explicit sign-off.

### B6. Frontend: correct logic, stale label, duplicated constants

- `App.vue:333` renders "Listens over WebSocket"; there is no WebSocket client in the bundle.
  `useSocket.js` polls `/api/prices/latest` every 60 s. The label is wrong; the code is right.
- `App.vue:193-196`: `TAX_MULTIPLIER = 1.1845`, `DUTY_PERCENT = 15`, `GST_PERCENT = 3`
  duplicate the Worker's `IMPORT_DUTY_*_PERCENT` / `GST_PERCENT`. A rate change needs a
  frontend redeploy to be reflected.
- `useApi` is sound: `allSettled`, last-good retention, `feedLive` requires LIVE feed **and**
  open market **and** both quotes LIVE.
- No frontend test runner; no CI (`.github/` absent). Worker: 113 tests / 15 files green.

---

## 3. IBJA removal — the one code change this revision asks for

**Why remove it, not archive it:** the Revision 4 README excludes "Official IBJA benchmark
integration" and the product is explicitly "not an official IBJA benchmark service". The file
is a second integration (two endpoints plus FX), unreferenced, with a header written for a
decision that has now been made. Keeping it would mean a dead second code path in a provider
directory that a reader will assume is live.

**What to delete (`worker/src/providers/ibja.ts`):**

- The file itself, including its rollback header and the `IBJA-API` provenance block.
- Nothing else: it is not imported by `tick.ts`, `gold.ts` or any registry. Verified: the only
  references to `ibja` outside the file are in plan documents.
- No migration, schema or data change — it writes nothing.
- `worker/README.md`: remove any mention of it as a rollback option.
- `README.md`: it is already excluded; add "provider removed 2026-12-07" only if you keep a
  changelog convention.

**What not to touch:** `providers/gold.ts` is the only live ingestion path and has no
dependency on `ibja.ts`. Nothing else in the Worker references the IBJA endpoints.

**Acceptance:** `grep -ri ibja worker/src` returns 0; Worker tests still 113/113; `tsc` clean;
the deployed Worker is unaffected (no behaviour change, no configuration referenced it).

If you later want an official Indian benchmark, that is a new product decision with a new
provider, a new freshness/threshold policy, and its own migration — not this file restored.

---

## 4. Phased plan (each phase independently shippable)

### P0 — Correctness and trust (do first)

| # | Work | Acceptance |
| --- | --- | --- |
| 0.1 | **Delivery-gap monitor** (Step 1): expected-slot vs actual-slot check; alert an operator when a 10-minute slot is missing for N consecutive ticks, or snapshots exist with no slot claimed for > 2 intervals. Fires once per incident. | Seeded test: chart-only day produces exactly one alert; healthy day produces none. |
| 0.2 | **`alerts_only` reachability** (Step 1): `src/bot/cadence.ts` mapping `10m`/`hourly`→`periodic`, `open_close`→`open_close`, `alerts_only`→`alert`; alert fan-out outside the `priceChanged` gate. | Regression test: `alerts_only` sub gets **0 periodic jobs and 1 alert job** when z is crossed; negative test: no crossing → 0 jobs. |
| 0.3 | Correct the `/ask` docs to describe keyword routing; remove `ASK_DAILY_LIMIT` (validation + `env.ts` + README row) since `/ask` costs nothing. | Grep returns 0 for the name; docs match behaviour. |
| 0.4 | **Remove `providers/ibja.ts`** (§3) and its README/worker-README mentions. | `grep -ri ibja worker/src` = 0; 113/113; `tsc` clean. |

### P1 — Housekeeping and dead configuration (hours, low risk)

| # | Work | Acceptance |
| --- | --- | --- |
| 1.1 | Set `ANOMALY_Z_THRESHOLD` and `SEND_RATE_PER_SEC` in `wrangler.toml` at their current defaults so the knobs are real; or delete the variables if not tunable. | `wrangler.toml` matches `env.ts`; every declared var is consumed or removed. |
| 1.2 | Remove unused `format.js` exports; delete the duplicate `.calc-note` rule and the `display:none` `.calc-disclaimer` rule. | Build size flat; no behavioural change. |
| 1.3 | Drop `pg`/`@types/pg`; correct the `jobs.ts` header (still describes PostgreSQL). | Build/tests green. |
| 1.4 | `GET /api/config` (public, non-sensitive: duty %, GST %, intervals) and remove `TAX_MULTIPLIER`/`DUTY_PERCENT`/`GST_PERCENT` from `App.vue`. | `grep frontend/src for 1.18` = 0; changing `GST_PERCENT` changes the displayed landed estimate after refresh. |

### P2 — Dashboard-driven bot configuration ("change it in the dashboard")

The dashboard **cannot deploy code** — the Worker is the deployment. It **can** change bot
*configuration*, which is data in D1, reusing `/settings` semantics.

| # | Work | Acceptance |
| --- | --- | --- |
| 2.1 | `POST /api/admin/config` behind the existing `adminAllowed` guard; validate what `/settings` validates (metals, cadence, `alert_z`, enabled). Data only — never a deploy. | 403 without token; rejects a bad cadence; pausing stops enqueueing. |
| 2.2 | UI panel: search a chat, edit metals/cadence/threshold, pause/resume. | Operator can pause without touching D1. |
| 2.3 | Decide the credential: reuse `ADMIN_TOKEN` or add a scoped dashboard token. Reusing it makes the Pages-hosted secret the admin secret — a real decision. | Documented choice. |

**Out of scope:** deploying Worker code from the dashboard (CI + approval instead).

### P3 — Cleanup, data hygiene and the committed `dist/`

| # | Work | Acceptance |
| --- | --- | --- |
| 3.1 | Fix the "Listens over WebSocket" label; rename `useSocket.js` → `usePricePoller.js` (or `usePolling.js`) and update imports. | Grep for `WebSocket`/`socket` in `frontend/src` returns nothing. |
| 3.2 | **With your sign-off only:** delete the orphan chat row and the 4 stale 2026-12-02 jobs. | `SELECT` before/after; irreversible action approved in writing. |
| 3.3 | Decide: stop committing `frontend/dist` (let Pages build) or keep committing and rebuild before every deploy. Currently both, and the build rewrites tracked files. | One documented policy, enforced in CI. |

### P4 — Features the README lists but the code does not have

Ordered by value, each independently shippable.

| # | Work | Notes |
| --- | --- | --- |
| 4.1 | **Price targets**: `/alert gold above 155000`, `/list`, `/remove <id>`. New `price_alerts` table, evaluated each tick, fires once then disarms. Reuses the job ledger for idempotency and cooldown. | Highest-value buyer/jeweller use case. README §10.6. |
| 4.2 | **Per-user threshold**: `/settings threshold <pct>` with bounds, stored on the subscription, overriding the global `MIN_PRICE_CHANGE_PERCENT` default. README §10.5. | Small; makes 4.1 meaningful. |
| 4.3 | **`/ratio` and `/price` improvements**: gold/silver ratio with 30-day range and position (§10.4); `/price` returns movement since that chat's previous request **or** explicitly says it cannot (§10.3) — do not fabricate. | Deterministic arithmetic. |
| 4.4 | **Calculator + units** (§7.8): metal, quantity, unit (g / 10 g / kg / tola / troy oz), purity, optional making % and GST. INR only. Pure Worker function, tested; `/api/calc` plus a dashboard modal so there is one calculation path. Add 22K/18K and silver per kg to the cards. | Keeps making charges/GST separate from spot. |
| 4.5 | **Today's high/low** (§7.4/7.5) from stored snapshots; no schema change if derived from the 5-minute chart snapshots. | Cheap; serves "is it a good day to buy". |
| 4.6 | **Daily bars** (`daily_bars`, §12.3) to unlock digest, 90D/1Y and honest high/low across the day. Migration only; populate from stored snapshots. | Retention is 90 days today, so 1Y stays hidden until retention changes. |
| 4.7 | **Chart honesty**: return 400 for an unsupported range instead of silently serving 7D (`history.ts:55`); gate 1Y on sufficient daily data with an explanation. | No silent wrong answers. |
| 4.8 | Group admin-only `/settings` (check `getChatMember` before applying group changes). | Prevents any member reconfiguring a group. |
| 4.9 | **Daily digest** (§10.7) and **delivery-failure notices** (§10.8, at most once per hour, no internal details). | README-only features until now. |

### P5 — Platform quality

| # | Work |
| --- | --- |
| 5.1 | CI: Worker `npm test` + `tsc`, frontend build, on every push (no `.github/` today). |
| 5.2 | Frontend tests (Vitest + Vue Test Utils): `format.js`, `useApi` partial-failure, stale/empty/error states. |
| 5.3 | Split `App.vue` (836 lines) into `QuoteCard`, `MarketStrip`, `DeliveryPanel`, `CalcSection`; move state into `usePrices()`. Keep `feedLive` and the `sr-only` regions untouched. |
| 5.4 | `AbortController` on chart/log/feed refresh so a slow response cannot overwrite a newer one. |
| 5.5 | Tree-shake and lazily load ECharts (target well under the current ~1.1 MB chart chunk, verified from build output). |
| 5.6 | Untrack `frontend/dist` (see 3.3); archive `backend/` on a branch referenced from the README. |

---

## 5. Frontend design (w.r.t. colour)

The Revision 4.0 palette is a coherent warm-neutral system. Current tokens are
`--bg #f5f6f8 / --gold #8a5a12 / --silver #69717d / --accent #3159b7` (light) and the
cool dark set. The proposed tokens in README §8.2 (`--gold #7A5200` light, `--gold-line

# A8741A`,`--silver-line #718090`,`--tg #1B6FB5`) are consistent with that direction and

with Revision 3's change-set. Adopt them, with three rules that matter more than the hex:

- **Gold = the metal. Amber/red = attention. Blue = interaction.** Today the stale chip is
  gold-on-gold-soft, which reads as "gold price" rather than "stale". A new `--stale` token
  (neutral) must be used wherever `feedLive`/staleness logic treats a quote as not live.
- **No green LIVE for a stale feed.** `feedLive` is correct in logic; the token must never
  reintroduce the opposite. `--tg` is for the Telegram button only — Telegram's `#229ED9`
  fails as a text colour.
- **Contrast is measured, not assumed.** README §8.3 targets ≥ 5:1 light / ≥ 6:1 dark. Measure
  in both themes during visual QA; do not mark the palette done from hex values.

Layout notes that follow from the features: calculator as a modal (not another long section),
a today high/low/change strip under each price card, and a targets panel that reuses the
delivery column rather than adding a fourth column on mobile.

---

## 6. Order of delivery

| Step | PR | Size | Gate |
| --- | --- | --- | --- |
| 1 | **0.1** delivery-gap monitor | ½ day | Seeded outage test fires exactly once |
| 2 | **0.2** `alerts_only` + positive/negative regression tests | ½ day | 0 periodic / 1 alert job |
| 3 | **0.3** remove `ASK_DAILY_LIMIT`, fix `/ask` docs | 1 h | Grep 0; docs match code |
| 4 | **0.4** remove `providers/ibja.ts` | 1 h | Grep 0; 113/113; `tsc` clean |
| 5 | **1.1–1.4** config values, dead code, `pg`, `/api/config` | 1 day | Build/tests green; `1.18` gone |
| 6 | **3.1–3.3** label fix, cleanup (with sign-off), `dist` policy | hours | grep clean; CI builds |
| 7 | **4.9** digest + delivery-failure notices | 1 day | Feature tests |
| 8 | **4.2–4.3** threshold settings, `/ratio`, `/price` movement | 1–2 days | Tests incl. no-fabrication |
| 9 | **4.1** price targets | 1–2 days | Idempotency + crossing test |
| 10 | **4.4** calculator + units | 2 days | Unit tests incl. tola/kg/troy oz |
| 11 | **4.5–4.7** high/low, daily bars, chart range honesty | 2–3 days | 400 on bad range; 1Y gated |
| 12 | **4.8** group admin; **5.x** CI, frontend tests, `App.vue` split, ECharts tree-shake | 3–4 days | No visual diff; bundle verified |

Steps 1–2 fix what is actually broken today. Step 3–4 are deletions and documentation, cheap
and safe, and they remove the two "configured but inert" lies. Everything after is improvement.

**Verification after every deploy:** `/health`, `/api/health/ready`, `/api/prices/latest`,
then confirm the slot ledger shows the expected slots for the last interval and the new gap
monitor does **not** fire on a healthy day.

---

## 7. Decisions needed from you

1. **The 46-hour gap:** treat 2026-12-05 00:00 → 2026-12-06 22:50 UTC as a deploy/cron
   incident, or was there a known outage? Changes the README narrative, not the fix.
2. **`/ask` cap:** remove `ASK_DAILY_LIMIT` (recommended, since `/ask` costs nothing) or
   implement the per-chat counter.
3. **Dashboard credential (2.3):** reuse `ADMIN_TOKEN`, or add a scoped dashboard token?
4. **Price targets (4.1):** before or after the calculator? I recommend targets first —
   primary buyer use case, reuses the delivery ledger.
5. **`frontend/dist`:** committed artifact (rebuild before deploy) or generated (Pages build)?
6. **IBJA removal scope:** delete only the file, or also drop the IBJA endpoint references and
   any provenance notes in `README.md` / `worker/README.md`? (Recommendation: all of them,
   since the README excludes IBJA.)

---

## 8. Deferred / rejected (stated once)

- Second live provider / failover — no feed-failure evidence (the 46 h gap was scheduling, not
  the feed). Revisit only if `/api/health/ready` goes red on gold-api.com.
- **IBJA official benchmark integration** — outside the product definition (README §2.2, §17).
- Multi-currency, WhatsApp, MCX as spot — previously rejected scope.
- Advanced trading tools, indicators, drawing tools — the feed carries one price per metal.
- A separate scheduler, Redis/Kafka — the D1 slot ledger already gives idempotency and leases.
- LLM-backed `/ask` — keyword routing is honest and costs nothing; fix the docs first.
- Bid/ask — the feed has no bid/ask.

---

## 9. Feature plans (the README's features, built on this codebase)

Each item states observable behaviour, where it plugs in, the failure cases, and the smallest
first step. Everything below was checked against the current tree: `worker/src` (30 files),
the 4 migrations (`0001`-`0004`), `bot/store.ts`, `queue/jobs.ts`, `bot/qa.ts`,
`market/convert.ts`, `bot/router.ts`, and `frontend/src/{App.vue,components,composables,utils}`.

**Shared foundation — build this once; it makes every item cheaper:**

- `bot/store.ts` is the only place that touches the bot's own tables
  (`getSubscription`, `upsertSubscription`, `setChatStatus`). New columns and queries go here,
  not in `router.ts`.
- `queue/jobs.ts::enqueue(env, { chatId, snapshotId, kind, slotKey, payload, now })` enforces
  `UNIQUE (chat_id, kind, slot_key)` and returns whether it inserted. Any new alert type must
  enqueue through it so idempotency, retry and backoff are inherited.
- `bot/qa.ts` already exports `daySummary` (open/high/low/close per IST day), `rangeChange` and
  `latestPrice`. New features call these instead of writing new SQL.
- `market/convert.ts` exports `inrPerGram`, `inrPer10g`, `TROY_OUNCE_GRAMS`, `convertSpot`.
  The calculator calls these; it does not re-derive them.
- `router.ts` already strips the bot suffix and dedupes updates via `telegram_updates`, so new
  commands inherit both.
- **Next migration is `0005`** (`0001`-`0004` exist). Never edit an applied migration.

### 9.1 Price targets — `/alert`, `/list`, `/remove`

**Behaviour.** `/alert gold above 155000` subscribes the chat to be told when gold crosses the
level. The reply must state the unit (per gram vs per 10 g, and whether landed) or the command
is ambiguous. `/list` shows ids and levels. `/remove <id>` cancels one. On crossing: one
message, then disarmed by default (re-arm only on request).

**Where it plugs in.** New `price_alerts` table in `0005` (see 9.5 for the migration). Evaluation
runs inside `dataTick` next to the existing `fanOutAlerts`, reusing its per-chat-per-hour
cooldown pattern (`tick.ts:234-252`) and enqueuing through `enqueue` with `kind: "alert"`.

**Failure cases.** Crossing exactly at the threshold (define inclusive/exclusive); chat blocked
after the target was created (job goes `dead` but the target stays — clean up on terminal job
or mark the target inactive); price already beyond the level at subscribe time (decide: notify
once immediately, or wait for a fresh cross); duplicate `/alert` for the same level (dedupe by
chat + symbol + direction + level).

**Smallest first step.** Table + `/list` + `/remove` + evaluation of one metal, one direction,
no cooldown. Then add cooldown and disarm in the same PR — small once the table exists.

### 9.2 Per-user threshold — `/settings threshold <pct>`

**Behaviour.** `/settings threshold 3` means "only ping me when the price moves at least 3% from
the last delivered value", overriding the global `MIN_PRICE_CHANGE_PERCENT` default for that
chat. Validate a bounded range (e.g. 0.1-100); reject non-numeric input without changing the
existing value.

**Where it plugs in.** A column on `subscriptions` in `0005`, read in `priceChanged` and applied
per chat rather than globally. Important: the current gate is global (`tick.ts:81-99` compares
the snapshot to the last delivered prices and skips the whole slot if nothing moved), so a true
per-user threshold needs the gate to become per-chat — either evaluate per subscription before
fan-out, or explicitly ship the simpler "global gate, per-user override not supported" version.
Pick one and say which in the help text.

**Smallest first step.** Column + `/settings threshold` + per-chat read, with the gate made
per-chat. Without the gate change the setting is cosmetic.

### 9.3 `/ratio` and a real `/price`

**Behaviour.** `/ratio` returns the gold/silver ratio, its 30-day range, the current position
within that range, and the change from the previous observation — deterministic arithmetic on
stored prices. `/price` must either compare against that chat's previous `/price` request or say
plainly that it cannot; it must not invent movement.

**Where it plugs in.** `qa.ts` already has `latestPrice`, `rangeChange`, `daySummary` and
`istDayBounds`. The ratio is `inrPerGram(XAU) / inrPerGram(XAG)`; the 30-day range comes from
`rangeChange(..., 720)`. `/price` movement needs a per-chat "last asked" row (column or small
table in `0005`) because the snapshot does not remember who asked.

**Failure cases.** No history yet (say so, do not show 0); zero silver (guard division); first
`/price` (no baseline — report the price only); one metal's feed partially missing.

**Smallest first step.** `/ratio` alone: pure read, no schema change, highest value per line of
code. The `/price` baseline comes with the `0005` column.

### 9.4 Calculator and units — `/api/calc` plus a dashboard modal

**Behaviour.** Metal, quantity, unit (g / 10 g / kg / tola / troy oz), purity (24K/22K/18K),
optional making % and GST. Output: spot value, landed estimate, per-gram/10 g/kg/tola/oz
equivalents, and optional gain/loss against a supplied purchase price. INR only.

**Where it plugs in.** A pure function in `market/convert.ts` (or a new `market/calc.ts`) that
takes numbers and returns numbers — no DB, no Telegram. `GET /api/calc` exposes it so the
dashboard and `/calc` share one path. `purityRows` already derives 22K/18K from 24K and
`tax.ts` holds the duty/GST math. The dashboard modal calls the same endpoint the bot does.

**Failure cases.** Zero/negative/non-finite quantity; unknown unit; purity without a spot quote;
making % + GST compounding (define the order and test it); rounding drift between endpoint and
display (round once, at the edge).

**Smallest first step.** `market/calc.ts` plus unit tests (tola, kg, troy oz, 22K, making %,
gain/loss), then `/api/calc`, then the modal. The Worker test net already covers `convert` and
`purity`, so the pattern exists.

### 9.5 Today's high/low and daily bars — `0005_daily_bars`

**Behaviour.** One row per symbol per IST date (open/high/low/close plus the rate snapshot),
populated by the daily trigger. Unlocks dashboard high/low, a daily digest, and honest 90D/1Y
ranges.

**Where it plugs in.** New migration `0005_daily_bars.sql` (`symbol, day, open, high, low,
close`, unique on `(symbol, day)`). Populate it in the daily trigger (`index.ts:26-34`, which is
retention-only today) by aggregating `metal_prices` per IST day. The data is already there:
`daySummary` computes exactly these four values on demand, so the populator is that arithmetic
written once into a table.

**Failure cases.** A day with no data (skip, do not write zeros); mid-day partial days (only
close a bar once the IST day has ended, otherwise high/low is wrong); retention (snapshots are
pruned at 90 days, so the bars table must outlive them or it becomes useless); duplicate runs
(`INSERT ... ON CONFLICT DO UPDATE`).

**Sequencing.** Add the table and backfill first, ship the read path (high/low, 90D/1Y gated),
then the digest. Do not build the digest before the bars exist — that dependency is implied by
the README but never stated.

### 9.6 Chart honesty — unsupported range and gated 1Y

**Behaviour.** `GET /api/prices/chart/<range>` returns 400 for anything other than a supported
range instead of silently serving 7D. 1Y is offered only when enough daily bars exist, with an
explanation on the dashboard rather than an empty chart.

**Where it plugs in.** `market/history.ts:10-11,55` — the `RANGE_HOURS`/`MAX_POINTS` maps and
the `range in RANGE_HOURS ? range : "7D"` fallback. Changing the fallback to an error is a
one-function change; the frontend must then handle 400 (it currently treats any response as
data). Do both together or you break the chart with no message.

**Failure cases.** Cached clients calling an unsupported range; a range with some data but not
enough for 1Y (partial-range response versus empty — decide and document).

**Smallest first step.** 400 on unknown range plus frontend 400 handling. 1Y gating comes with
9.5.

### 9.7 Group admin-only settings

**Behaviour.** In groups, `/subscribe` and `/settings` only take effect if the caller is a group
admin; otherwise the bot says so and changes nothing. Private chats are unaffected.

**Where it plugs in.** `telegram/api.ts` already exposes a `getChatMember` helper; call it
before applying the change in `router.ts` for `chat.type` of `group` or `supergroup`. Cache the
result briefly if the extra API call per command matters.

**Failure cases.** `getChatMember` failing (network): choose fail-closed for a settings change
and say so. Bot not an admin: Telegram returns an error — treat as "cannot verify, refusing".

**Smallest first step.** One helper plus one guard in the two handlers, with tests for admin /
non-admin / API-error.

### 9.8 Daily digest and delivery-failure notices

**Behaviour.** Digest at a user-chosen time (default 09:00 IST): open, close, high, low,
absolute and percentage change, source and basis — from `daily_bars`, never from a partial day.
Delivery-failure notice: tell a chat at most once per hour that delivery is failing, in plain
language with the `/stop` then `/start` hint, and no internal detail.

**Where it plugs in.** The digest needs `0005` (9.5) plus a per-chat preference column and a
"already sent for this day" slot key so it cannot double-send. Delivery-failure notices reuse
the job ledger's failed/dead states (`queue/jobs.ts:lastJobSummary`) and need a "last notified
at" per chat — same migration.

**Failure cases.** Digest run twice in a day (per-day slot key); user changed their time
(reschedule, do not double-send today); all sends failing (do not notify about the notification);
a long day with no data (say "no data" rather than a zero change).

**Smallest first step.** Delivery-failure notices first — no schema dependency if the rate limit
keys off the job ledger, though a column is cleaner. Digest after 9.5.

### 9.9 What is deliberately not in this plan

Second provider, WhatsApp, multi-currency, bid/ask, LLM-backed `/ask`, a separate scheduler, and
restoring `ibja.ts`. All remain out of scope per the README and section 8.

---

## 10. Suggested build order for the features

| Order | Item | Depends on | Why here |
| --- | --- | --- | --- |
| 1 | 9.6 chart honesty (400) | nothing | Removes a silent-wrong-answer bug; tiny |
| 2 | 9.3 `/ratio` | nothing (read-only) | Highest value, no schema |
| 3 | 9.1 price targets | `0005` (alerts table) | The main buyer feature |
| 4 | 9.2 per-user threshold | `0005` (subscriptions column) + per-chat gate | Makes 9.1 meaningful |
| 5 | 9.5 daily bars | `0005` (bars) | Unlocks 9.8 and honest 1Y |
| 6 | 9.8 delivery-failure notices | job ledger (or `0005`) | Operational trust |
| 7 | 9.4 calculator + `/api/calc` | `convert.ts`/`tax.ts` | High value, pure function |
| 8 | 9.7 group admin | `getChatMember` | Safety, low traffic |
| 9 | 9.8 digest | 9.5 | Needs daily bars |

`/price` movement rides along with 9.3/9.4 because it needs the per-chat baseline.

**Tests for the batch:** positive and negative for every new command (crossing / no crossing;
admin / non-admin; valid / invalid input); idempotency through the existing `UNIQUE` slot key;
and a test that an unknown chart range returns 400, not 7D data
---

## 11. The Telegram bot: how it behaves today, and how to improve it

This section is a behaviour review, not a feature wish list. It describes what the bot actually
does today (verified in `worker/src`), then plans improvements to three things you asked about:
**settings**, **timings**, and **updates**.

### 11.1 What the bot does today

**Commands (all in `bot/router.ts`).** Seven, and that is the whole surface:

| Command | What it actually does |
| --- | --- |
| `/start` | Re-activates the chat, creates a subscription (gold+silver, hourly) if none, re-enables a disabled one, then replies with a welcome. **Does not send a price.** |
| `/subscribe [gold\|silver] [cadence]` | Upserts metals and cadence. Replies with a one-line confirmation. |
| `/price` | Fetches the **latest snapshot** and formats it directly (bypasses the queue). Respects the chat's metal selection. |
| `/settings [metals] [cadence] [z]` | Upserts; shows a summary with inline keyboard. The `z` argument is stored as `alert_z`. |
| `/ask <question>` | Keyword routing only (see 11.4). No limit, no throttle. |
| `/stop` | Sets chat `left` **and** subscription `enabled=0`. |
| `/help` | Command list + main keyboard. |

Inline callbacks: `price`, `settings`, `help`, `back`, `toggle_<metal>`, `set_cadence_<cadence>`.
There is also a legacy `metal_*` / `done` path.

**Delivery timing.** The Worker cron is every minute (`* * * * *`). Per tick:
a `periodic` slot fires when `IST minute % UPDATE_INTERVAL_MINUTES === 0` and the market is
`OPEN` (production: `UPDATE_INTERVAL_MINUTES=10`, so every 10 minutes on the hour/10/20/30/40/50).
A **second** slot fires at `:00` every hour with kind `hourly` — so an hourly subscriber is
messaged every 10 minutes *and* gets a distinct hourly slot. `open_close` is not a schedule the
user picks a time for: it fires on market **transitions** only, detected by comparing the
previous tick's market status to the current one. All three go through the same
`enqueueForCadence`, which filters `s.cadence = ?`.

**What is sent.** `formatPriceMessage` prints international spot only: USD/oz, INR/gram,
INR/10g, market status, date/time, USD/INR, next update, and a note that duties/GST are
excluded. It does **not** print the landed/tax-inclusive price, and it does not print the
subscriber's `alert_z` or any delivery timing.

**Change gate.** A slot is only enqueued if `priceChanged()` is true — the current quote differs
from the last delivered prices by `MIN_PRICE_CHANGE_PERCENT` (production `0` = any change).
Because the gate is global, a slot with no price movement produces **zero** jobs for every
subscriber, and the subscription still "works" silently.

**Alerts.** `fanOutAlerts` runs only inside the `changed` branch of the periodic delivery, and
`findAlertTargets` selects `cadence = 'alerts_only'` subscribers. Alert cooldown is one per
chat per symbol per hour (hour bucket in the slot key). **Production has 0 `alerts_only`
subscriptions and 0 `alert` jobs ever** — the path is unexercised.

**Messages are plain text**, no `parse_mode`, so no escaping risk. `/price` sends directly with
`sendMessage`, bypassing the job ledger (so it does not count toward retries, rate-limit buckets
in the sweep, or delivery logs).

**Verified production shape.** 2 live subscriptions, both `10m`, both gold+silver, `alert_z = null`.
Recent days show 42 periodic-10m slots and 7 hourly slots, 2 jobs each — i.e. two subscribers,
both on the 10-minute cadence. No alert jobs. Two blocked dev chats (`123`, `999999999`).

### 11.2 Behaviour problems worth fixing (bot-specific)

1. **`/start` promises delivery but sends nothing.** The welcome says "You will receive … prices"
   and the first message can be up to an hour away (hourly default) or up to 10 minutes (10m).
   A new user has no confirmation the bot is working.
2. **`/price` bypasses the job ledger.** It is a direct `sendMessage`: no retry, no log entry in
   `jobs`, and it can double-send relative to a slot that fires seconds later. It also can't
   inherit the rate limiter used by the sweep.
3. **The change gate is global and opaque.** A subscriber on `10m` may go hours with no message
   because a *different* subscriber's prices didn't move, and they get no explanation. With
   `MIN_PRICE_CHANGE_PERCENT=0`, "any change" means a 1-cent move triggers a message — the
   opposite problem: noise.
4. **`alerts_only` is unreachable** (B2) and has never fired in production, so the one cadence
   designed for "only big moves" is untested and unused.
5. **`/settings` z is meaningless for most users.** `alert_z` only affects anomaly alerts, which
   never fire for them; the settings screen implies it controls what they receive.
6. **`/stop` and `/start` leave stale state.** `/stop` sets chat `left` + `enabled=0`. Sending any
   message calls `upsertChat`, which does not reset status, but `/start` does re-enable — so a
   blocked chat that simply sends `/help` stays `left` and gets nothing, which is correct, but
   the help text doesn't say so.
7. **No delivery-failure feedback to the user.** If `sendMessage` returns 403/404, the queue
   marks the chat `blocked` and disables the subscription — silently, with no message to the user
   (they can't receive one anyway) and no hint that they should re-`/start`.
8. **No per-chat throttle on `/ask`.** It's a DB query, so cost is low, but a single chat can
   spam it. There is no limit, which contradicts the README's "daily cap" claim.

### 11.3 Improvements: settings

Make settings **explicit, visible, and scoped to what the user actually gets**.

- **S1 — Show the effective cadence and why messages appear.** `/settings` should print, per
  metal: the cadence, the expected minimum gap between messages, and whether the change gate
  applies. Currently it prints "Frequency: every 10 minutes" and "Alert sensitivity: default",
  which tells the user nothing about when they will actually be messaged.
- **S2 — Separate "alert sensitivity" from "update frequency" in the UI.** The inline keyboard
  mixes metals and cadence. Add an explicit **alerts** section (on/off + threshold) so
  `alert_z` is not hidden behind a number that looks like a frequency. Until alerts work
  (§11.4), the honest option is to hide the `z` argument and say alerts are not yet available.
- **S3 — Accept and document the unit for `/alert`.** If price targets ship (§9.1), the command
  must state per-gram vs per-10g and whether it is landed, or the number is ambiguous.
- **S4 — Group settings guard.** Already planned (§9.7): only a group admin may change a group's
  subscription.
- **S5 — `/settings` with no arguments should show settings, not reset them.** Check the current
  behaviour: it upserts with existing values, so it is safe, but it silently accepts unknown
  tokens. Reject unknown arguments with a usage line instead of ignoring them.

### 11.4 Improvements: timings

The core problem is that **one global change gate drives every cadence**, so "timing" is really
"whenever any subscriber's price moved".

- **T1 — Make the gate per-subscription (or per-cadence).** Either evaluate the threshold per
  chat (each with its own `MIN_PRICE_CHANGE_PERCENT` override, §9.2) or, simpler and honest,
  keep one global gate but make it explicit in the UI and configurable per deployment. Do not
  claim per-user timing if the gate is global.
- **T2 — Decide what `alerts_only` is timed by.** It should not depend on a periodic slot at
  all (B2). It should evaluate on every tick against the rolling window and enqueue through the
  job ledger with its own cooldown. This is the same fix as B2/§9.1; the timing story then
  becomes "alerts are event-driven, updates are scheduled".
- **T3 — `open_close` should be predictable, not just transition-based.** Transition-based means
  a missed tick (or a restart) can delay the notice indefinitely. Add a **scheduled** open and
  close slot from the calendar (the market schedule is already computed in `market/calendar.ts`),
  so the notice fires at a known time even if no other slot ran. Keep the transition detection
  as a fallback only.
- **T4 — First message on `/start`.** Send a price immediately (through the job ledger, so it is
  logged and rate-limited) or schedule a "first update in ≤ X" slot. Choosing the ledger keeps
  one delivery path.
- **T5 — The `hourly` slot exists but is nearly dead.** Verified in production: 306 distinct
  `periodic:10m` slots (564 jobs) vs only **5** `periodic:hourly` slots (5 jobs), and the two
  live subscribers are both `10m`, so no one is currently getting hourly messages. The risk is
  latent: if one subscriber switches to `hourly`, they receive the 10-minute slot *and* the
  hourly slot — potentially two messages in the same minute. Decide whether the 10-minute slot
  should skip `hourly` subscribers; if the intent is one hourly message, make the hourly slot
  the delivery and skip it in the 10-minute path.
- **T6 — `/price` should either use the ledger or be clearly documented as a direct send.**
  Recommended: enqueue a one-off job (`kind: "user_request"`) so it is logged, rate-limited and
  retried, and so it does not double-send with a slot that fires immediately after.
- **T7 — Throttle `/ask`.** A simple per-chat token bucket (in D1 or an existing key) with a
  friendly "slow down" reply. Cheap, and it removes the README's false cap claim by either
  implementing a real limit or removing the claim (§0.3).

### 11.5 Improvements: updates (what users receive)

- **U1 — One message per subscriber, correct for their metals.** Verify that a gold-only
  subscriber never receives silver (the formatter filters by `metals`, but the `/price` and
  callback paths should be reviewed together).
- **U2 — Show the basis.** The current note says duties/GST are excluded, which is correct for
  international spot. If the dashboard shows landed prices, the bot should either show both or
  say clearly which basis it uses. Do not mix the two in one message.
- **U3 — Delivery confirmation.** On `/price` failure, the current reply is
  "Prices are temporarily unavailable" — fine — but there is no record. Log the attempt (reuse
  the job ledger) so support can answer "why did I not get it".
- **U4 — Blocked/stopped feedback.** When a chat is blocked, the queue disables the subscription.
  Add a one-time notice via a channel the user can still see (e.g. a follow-up `/start` prompt)
  and make `/start` explain that they were auto-unsubscribed because delivery failed.
- **U5 — Quiet hours (optional).** Per-chat "don't message between X and Y" for the scheduled
  updates; alerts should still fire (or be explicitly deferred). This is a real user-requested
  feature for notification bots; decide whether it is in scope before building it.
- **U6 — Message length and batching.** At 2 subscribers this is trivial; with more, one message
  per metal per subscriber is easier to read than a combined block. Confirm the current
  combined format is wanted.

### 11.6 Bot-specific build order

| Order | Item | Depends on | Why here |
| --- | --- | --- | --- |
| 1 | T5 (hourly duplication) + T3 (scheduled open/close) | calendar only | Fixes message volume without schema |
| 2 | T4 (first message on `/start`) | job ledger for user requests | Obvious user-experience win |
| 3 | T6 (`/price` via ledger) | job ledger | One delivery path, loggable |
| 4 | S1/S2 (settings clarity) | nothing | Text + keyboard only |
| 5 | S5 (reject unknown args) | nothing | Prevents silent misconfiguration |
| 6 | T1/T2 (per-subscription gate + alerts_only reachability) | §9.1/§9.2 | The real fix; needs tests |
| 7 | T7 (`/ask` throttle) | D1 counter | Cheap, closes the docs gap |
| 8 | U4 (blocked feedback) | queue terminal handling | Completes the failure story |
| 9 | U5 (quiet hours) | — | Product decision; defer unless asked |

**Bot-specific acceptance tests.** New subscriber gets a first price (T4); hourly subscriber gets
exactly one message per hour (T5); `alerts_only` gets an alert on crossing and nothing on a quiet
tick (T2/§9.1); `/price` appears in the jobs ledger (T6); blocked chat cannot be re-enabled
silently (U4); `/settings garbage` is rejected (S5).

---

## 12. Build order: fixes first, then features

The bot work above interleaves with the existing plan. Recommended sequence, respecting that
several bot changes need the `0005` migration:

1. **Now, no schema:** T3, T5, S1, S2, S5, T4 (via a user-request job), T6.
2. **Then `0005`:** alerts table (§9.1) + per-chat threshold column (§9.2) + `alerts_only`
   reachability (T2) + `/ask` throttle (T7).
3. **Then:** T1 per-subscription gate, U4 blocked feedback, U5 quiet hours only if you want them.

This keeps the bot's message volume and settings clarity fixed before adding alert features, so
any change in message frequency is attributable to one change
---

## 13. Stage-wise breakdown

This section re-stages everything in §4, §6, §9–§12 as **executable stages**. It does not
change any item's scope — only the order and the gating. Read it with §4 (what each phase is
for) rather than instead of it, because §4's P0–P5 naming still describes the *type* of work.

**How to read a stage.** A stage is one deployable unit: it has a single schema or API surface
change at most, a written acceptance test, and a verification step. If a stage needs two
different migrations or two different deploy targets, split it.

**Dependencies are shown by what must already be true, not by file names.** The recurring
gates are:

- **Migration gate** — anything adding columns or tables waits for `0005`.
- **Ledger gate** — anything needing a delivery log (requested jobs, delivery-failure notices)
  waits for the job-ledger work in S2.
- **Evidence gate** — anything that changes notification volume needs a baseline of what the
  user currently receives, or you cannot tell a regression from an improvement.

---

### S0 — Stabilise and document (no schema, no user-visible change)

Goal: the things that are wrong or inert stop being wrong, and the README stops overclaiming.
This is the highest-value stage because it removes lies rather than adding features.

| # | Item | Acceptance |
| --- | --- | --- |
| 0.1 | Delivery-gap monitor (§4 P0, §6 step 1) | Seeded outage alerts exactly once; healthy day alerts zero |
| 0.2 | `alerts_only` reachability + positive/negative regression test (§4 P0, §6 step 2) | `alerts_only` sub: 0 periodic, 1 alert on crossing; 0 on a quiet tick |
| 0.3 | Correct `/ask` docs; remove `ASK_DAILY_LIMIT` (§4 P0, §6 step 3) | Grep 0; docs describe keyword routing |
| 0.4 | Remove `providers/ibja.ts` and its mentions (§3, §4 P0, §6 step 4) | `grep -ri ibja worker/src` = 0; 113/113; `tsc` clean |
| 0.5 | Fix the "Listens over WebSocket" label; rename `useSocket.js` → `usePricePoller.js` (§4 P3 3.1) | Grep for `WebSocket`/`socket` in `frontend/src` = 0 |
| 0.6 | Delete unused `format.js` exports; remove the duplicate `.calc-note` and `display:none` `.calc-disclaimer` rules (§4 P1 1.2) | Build size flat; no visual diff |
| 0.7 | Drop `pg`/`@types/pg`; fix the PostgreSQL header in `jobs.ts` (§4 P1 1.3) | Build/tests green |
| 0.8 | Set `ANOMALY_Z_THRESHOLD` and `SEND_RATE_PER_SEC` in `wrangler.toml`, or delete them (§4 P1 1.1) | Every declared var is consumed or removed |
| 0.9 | Decide and apply the `frontend/dist` policy (§4 P3 3.3) | One policy, enforced in CI |

**S0 gate:** 113/113, `tsc` clean, `vite build` exit 0, grep clean for each item, and the
gap monitor does **not** fire on a healthy day.

**Why 0.5–0.9 sit here and not in P1/P3:** they are hours of work with no schema and no
behaviour change, so they cost nothing to bundle early and clear the queue before the
bigger stages. Only 3.2 (data deletion) stays out — it needs written sign-off and is
irreversible, so it moves to its own stage in S7.

---

### S1 — Fix bot timing and message volume (no schema)

Goal: users get the frequency they asked for, and the open/close notices arrive on a schedule
instead of on the next observed transition. All calendar-only, no migration.

| # | Item | Depends on | Acceptance |
| --- | --- | --- | --- |
| 1.1 | T5 — decide the `hourly` vs `10m` relationship. Production has 306 ten-minute slots vs 5 hourly slots, and both live subscribers are `10m`, so this is latent. Make the hourly slot the delivery and skip hourly subscribers in the 10-minute path — or document that hourly subscribers get both. | One `hourly` message per hour per hourly subscriber; no duplicate within a minute |
| 1.2 | T3 — scheduled open/close from `market/calendar.ts`, with transition detection kept only as a fallback | Open/close notice fires at the scheduled time even if no other slot ran; restart mid-closure does not repeat |
| 1.3 | S1 — `/settings` shows the effective cadence, the expected minimum gap, and whether the change gate applies | A user can predict when the next message arrives |
| 1.4 | S2 — separate the alerts control from the frequency control in the keyboard; until alerts work, either expose it properly or say it is not available | `alert_z` is not presented as if it controls update frequency |
| 1.5 | S5 — `/settings` and `/subscribe` reject unknown arguments with a usage line instead of ignoring them | `/settings garbage` is rejected, not silently applied |

**S1 gate:** an `hourly` subscriber receives exactly one message per hour; the open/close
notice fires at the scheduled boundary on a run where the previous tick was skipped; and a
whitespace/garbage `/settings` gets a usage line. Test with a fake clock around the :00 boundary.

**Why here:** these change what the user hears without changing any stored schema, so they are
safe to ship before the `0005` migration lands — and they make the pre-alert experience less
abrupt while alerts are still in build.

---

### S2 — One delivery path for user-initiated messages (no schema)

Goal: `/price` and the first message on `/start` go through the same ledger as scheduled
messages, so they are logged, rate-limited, and can't double-send with a slot.

| # | Item | Depends on | Acceptance |
| --- | --- | --- | --- |
| 2.1 | T6 — enqueue `/price` as a one-off `user_request` job (logged, retried, rate-limited) | Ledger already supports one-off jobs |
| 2.2 | T4 — first price on `/start`, via that same job | New subscriber gets a price, and it appears in the ledger |
| 2.3 | T7 — `/ask` throttle (per-chat token bucket, D1 or existing key) with a "slow down" reply | Bounded cost per chat; no false cap claim in the README |
| 2.4 | U4 — blocked-chat feedback: when delivery fails permanently, the queue disables the subscription and `/start` says so | Blocked chat is not silently re-enabled; the user learns why |
| 2.5 | U3 — log each `/price` attempt so support can answer "why did I not get it" | A ledger row exists for every `/price` |

**S2 gate:** every `/price` and every `/start` first message is in `jobs`; a double-clicked
`/price` does not double-send; a blocked chat cannot be re-enabled without an explicit `/start`.

**Note on 2.4:** this depends on the queue's terminal-job handling, so it lands after the
ledger path is proven, not before.

---

### S3 — Migration `0005`: alerts and per-chat thresholds (schema)

This is the single migration every alert feature depends on. Keep it to one file, one
transaction, and a reversible shape (additive columns only).

| # | Item | Acceptance |
| --- | --- | --- |
| 3.1 | `0005`: `price_alerts` table (chat, metal, direction, level, unit basis, armed/disarmed, created_at) plus a `threshold_pct` column on subscriptions | Migration applies clean on a copy; rollback documented |
| 3.2 | Define the ambiguous behaviours explicitly and in the schema/README: inclusive vs exclusive crossing, what happens when the level is already crossed at subscribe time, dedupe key | One stated rule per ambiguity, implemented to match |
| 3.3 | Per-chat threshold column with a default that preserves current behaviour | Existing subs are unchanged; setting a threshold changes only that chat |

**S3 gate:** migration up and down both clean; a test that inserts a subscription and asserts
the default threshold matches the current global gate.

---

### S4 — Price targets, per-chat threshold, and a reachable alerts path (S3 + code)

Goal: the primary buyer feature, plus the fix for the alerts path that has never fired.

| # | Item | Depends on | Acceptance |
| --- | --- | --- | --- |
| 4.1 | 9.1 `/alert`, `/list`, `/remove` on `price_alerts`, evaluated beside `fanOutAlerts` | S3 | Crossing fires once then disarms; duplicate `/alert` dedupes; gone chat cleans up or marks inactive |
| 4.2 | 9.2 per-user threshold overriding the global gate | S3 | Per-chat threshold applies only to that chat |
| 4.3 | T1 — make the gate per-subscription, or per-cadence, and say which in the UI | S4.2 | A user with a threshold is not blocked by another subscriber's flat price |
| 4.4 | T2 — `alerts_only` evaluates on the rolling window, independent of periodic slots (this completes the 0.2 fix) | S3 | Event-driven alert; no periodic slot required |
| 4.5 | 9.1 unit basis in `/alert` reply (per gram vs per 10 g, landed or not) | 4.1 | Ambiguous level input is rejected with the unit asked for |

**S4 gate:** the four §4 acceptance tests — idempotency via the existing `UNIQUE` slot key,
crossing/no-crossing, admin/non-admin where relevant, and invalid input. Plus a test that an
`alerts_only` chat gets exactly one alert per hour per symbol and none on a quiet tick.

---

### S5 — Read-only tools that need no schema (highest value-per-risk)

Goal: useful answers today, without touching data.

| # | Item | Depends on | Acceptance |
| --- | --- | --- | --- |
| 5.1 | 9.3 `/ratio` (and a real `/price` movement that states it cannot fabricate) | Nothing | Ratio computed from stored prices; no invented baseline |
| 5.2 | 9.4 calculator + `/api/calc` (pure function in `convert.ts`/`calc.ts`, one path for bot and dashboard) | Nothing | Unit tests for g / 10 g / kg / tola / troy oz / 22K / 18K / making % / GST |
| 5.3 | 9.6 chart honesty: 400 on an unsupported range instead of silently serving 7D | Nothing | Bad range → 400; the frontend handles 400 with a message, not blank |
| 5.4 | 11.5 U1 — confirm each subscriber receives only their selected metals | Nothing | Gold-only chat never shows silver |
| 5.5 | 11.5 U2 — one basis per message, or both stated explicitly | Nothing | No mixing of international spot and landed in one message |

**S5 gate:** the calculator's arithmetic is unit-tested independently of the transport; the
chart test asserts 400, not 7D data.

---

### S6 — Daily bars, digest, and honest 1Y (needs `0005` daily bars)

| # | Item | Depends on | Acceptance |
| --- | --- | --- | --- |
| 6.1 | 9.5 `daily_bars` in `0005`, populated from stored snapshots by the daily trigger | S3 | Bars match a recomputation from `snapshots` for the last 14 days |
| 6.2 | 9.6 continued — gate 1Y on sufficient daily data with an explanation, not a silent fallback | 6.1 | 1Y shows an explanation when bars are insufficient |
| 6.3 | 9.8 daily digest | 6.1 | One digest per day per destination; idempotent across retries |
| 6.4 | 9.8 delivery-failure notices, at most once per hour, no internal details | S2.4 | Notice fires once per incident, not per failed send |

**S6 gate:** bars agree with an independent recomputation; the digest sends once even when the
cron reruns; the failure notice does not leak internal error text.

---

### S7 — Configurability, group admin, and cleanup

| # | Item | Depends on | Acceptance |
| --- | --- | --- | --- |
| 7.1 | 4.8 group admin-only `/settings` via `getChatMember` | — | Non-admin cannot change a group; admin can |
| 7.2 | 2.1–2.3 `POST /api/admin/config` and the dashboard panel, credential decided | 1.4, credential decision (§7.3) | 403 without token; bad cadence rejected; pausing stops enqueueing |
| 7.3 | 1.4 `GET /api/config` and remove `TAX_MULTIPLIER`/duty/GST from `App.vue` | — | `grep 1.18 frontend/src` = 0; changing `GST_PERCENT` changes the estimate |
| 7.4 | 3.2 delete the orphan chat row and 4 stale jobs — **only with written sign-off** | — | `SELECT` before/after recorded; irreversible action approved |
| 7.5 | 4.5 today's high/low from stored snapshots; 4.6 already covered in 6.1 | 6.1 | High/low agree with daily bars |

**S7 gate:** admin path returns 403 without a token; data deletion is the only item here that
is not automated, and it is recorded before and after.

---

### S8 — Platform quality and frontend structure

| # | Item | Depends on | Acceptance |
| --- | --- | --- | --- |
| 8.1 | CI, frontend tests, split `App.vue`, ECharts tree-shaking (§4 P5) | — | No visual diff; bundle verified smaller |
| 8.2 | Decision items from §7 still open (§7.1–7.6) | User input | Each closed with a recorded choice |

**S8 gate:** no visual diff in the chart and quote cards; the dashboard builds and the
existing UI still renders.

---

### Critical path and what can run in parallel

**Critical path:** S0 → S3 → S4 → S6.1 → S6.3 → S8. The features that block each other are
the alert chain (S3 → S4) and the digest chain (S3 → S6.1 → S6.3). Everything else is parallelizable
once S0 lands.

**Can run in parallel with S0:** S5 (all read-only), and S1 (calendar/timing). Neither touches
the schema, so they can ship while S0 is being verified.

**Must wait for S3:** 4.1, 4.2, 4.3, 4.4, 6.1, 6.2.

**Should not start until its acceptance test exists:** 4.1 and 4.3. Both change what a user is
told when a price crosses a level; without the crossing test the first deploy is indistinguishable
from a regression.

**Rough effort, for planning only:** S0 ≈ 2–3 days; S1 ≈ 1–2 days; S2 ≈ 1–2 days; S3 ≈ ½ day;
S4 ≈ 2–3 days; S5 ≈ 2–3 days; S6 ≈ 2–3 days; S7 ≈ 2–3 days; S8 ≈ 2–4 days. These are estimates
from the item count, not measurements.

---

## 14. Frontend design and quality review

The design document for the dashboard is **`FRONTEND_DESIGN.md`** (hierarchy, visual direction,
responsive layout, per-component states, a11y, and an 8-step sequence). The machine-readable
repo context for design generation lives in `.superdesign/init/` (six files, written by
`superdesign init`). This section records the review and the changes made.

### 14.1 Frontend quality review (as run, with changes made)

Reviewed against the actual `frontend/src` (App.vue 836 lines, style.css 689, four components,
two composables in use) and the worker's snapshot contract. The UI was already strong on
semantics, live regions, focus and chart text alternatives, so the findings below are the ones
that were real.

**Fixed in this pass (2 files, `frontend/src` only):**

1. **Hardcoded tax recompute** — `App.vue` computed the landed price with
   `TAX_MULTIPLIER = 1.1845`, and `useApi.js` discarded the backend's own
   `tax_inr_per_gram` / `tax_inr_per_10g` / `tax_percent`. The server computes those at capture
   (`market/snapshot.ts`); the dashboard re-derived them. Change the rate and the dashboard
   would silently disagree with what Telegram sends. Now `useApi` reads the tax fields (with a
   fallback to the older `inr_tax_gram` names) and `spotPriceExTax` uses them. The calculator's
   example uses the backend's effective `tax_percent` instead of hardcoded 15/3.
   Verified: 1.1845 ≡ 18.45% on a sample quote, and the legacy payload path (no tax fields)
   still returns `null` instead of crashing.
2. **False transport claim** — the header said "Listens over WebSocket". `useSocket.js` polls
   REST every 60 s; there is no Socket.IO server. Now says "Polled from REST every minute".
3. **Dead/duplicate CSS** — removed the duplicated `.calc-note` rule and the unused
   `.calc-disclaimer { display: none }`. Build output unchanged.
4. **Chart announcement too thin** — the `aria-live` summary said only "84 readings from X to Y".
   It now includes the latest gold/silver values with units.

**Checked and found correct (no change):** PurityTable's columns — `per_gram` and `per_lot`
are both per-gram and per-10g respectively, so the headers were right despite looking doubled.
The chart `1D/7D/30D` buttons match the real `RANGE_HOURS` maps. The rest of the a11y surface
(skip link, `role="img"` chart + table fallback, `aria-pressed` range switch, focus rings,
reduced-motion, responsive breakpoints) is sound.

**Not fixed, needs a decision:**

- `frontend/dist` is tracked and the build rewrote two old hashed assets. Per the plan that is
  the §7.5 / S0.9 open question — commit-and-rebuild vs generated. The review touched no source
  in `dist`.
- The calculator example still derives from USD/oz × FX; it now uses the backend rate but the
  UI does not offer a free-form quantity/unit input. That is §9.4 (`/api/calc`), not a defect
  of the current page.

**Verified:** `vite build` exit 0. The empty `test/e2e` directory means nothing pins the
normalisation, so the tax change was checked by exercising the logic directly rather than by
test — worth adding a runner when the plan next touches the frontend.
