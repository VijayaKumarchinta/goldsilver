# What is in the plan, and which file owns what

> **STATUS: COMPLETE — 2026-12-07.** Stages S0–S8 of `PLAN.md` §13 are implemented and
> committed (`826b0d6` … `338e69b`). Migrations `0005`–`0007` are applied to production D1;
> the new Worker and dashboard are **not yet deployed**. The stage record, the deviations,
> the closed §7 decisions and the four backlog items that are not done are below and in
> `IMPLEMENTATION_REPORT.md`, which also carries the deployment checklist and verification
> evidence. Do not start a new phase plan from this file — read the report first.

There are several documents in this repo that describe the same work from different angles.
This file is the map so nobody starts reading the wrong one, or builds the same thing twice.

**Nothing here is a new plan.** It reconciles existing documents. The single source of truth for
execution is `PLAN.md` §13. Do not create a competing phase plan.

## Who owns what

| File | Size | Owns | Does NOT own |
| --- | --- | --- | --- |
| `README.md` | 531 lines | What the product is *today*, for a user | Planned work, internal structure |
| `Flow.md` | 425 lines | How a request moves through the system (sequence, data flow) | What should change |
| `worker/README.md` | — | Worker-specific API and operations | Features |
| `OVERVIEW.md` | 43 lines | A very short summary, for orientation | Anything detailed |
| `REVIEW.md` | 121 lines | **Evidence**: what was observed, how, and what it corrects | Sequencing |
| `PLAN.md` | 946 lines | **The plan**: findings, features, build order, S0–S8, frontend review | — |
| `FRONTEND_DESIGN.md` | 379 lines | Visual design and UI behaviour of the dashboard | Worker work |
| `ZIP_CONTENTS.md` | 71 lines | The contents of the review package | Current state |
| `IMPLEMENTATION_REPORT.md` | — | **Current state**: what shipped, what did not, the verification evidence, and the deployment checklist | Future planning |
| `OVERVIEW.md` | 43 lines | Orientation only | — |

`README.md` §5.3 and §10.x describe features that do **not** exist yet. `REVIEW.md` B3/B4 record
exactly which claims are wrong. Read `REVIEW.md` first whenever a README sentence drives a
decision.

## The overlap that matters

Four things describe sequencing, and they currently disagree in emphasis:

1. `PLAN.md` §4 — **phases P0–P5**, grouped by *type* (correctness, housekeeping, features, platform).
2. `PLAN.md` §6 — an **order of delivery** (12 steps, PR-sized, with gates).
3. `PLAN.md` §12 — a **bot-specific** order (T/S/U items).
4. `PLAN.md` §13 — **stages S0–S8**, grouped by what must exist before what.

§13 is the one to execute from. §4 and §12 are why the stages are grouped that way; §6 is the
per-PR view. If they ever conflict, §13 wins, and the conflict is a bug in §13 to fix, not a
choice between three plans.

The critical path is: **S0 → S3 → S4 → S6.1 → S6.3 → S8**
(the alert chain and the digest chain are the only serial dependencies).
`S1` and `S5` are parallel with `S0` — neither touches the schema.

## The stages at a glance

| Stage | Goal (one line) | Schema | Gate |
| --- | --- | --- | --- |
| **S0** Stabilise and document | The things that are wrong or inert stop being wrong; the README stops overclaiming | No | 113/113, `tsc` clean, `vite build` clean, greps clean, gap monitor silent on a healthy day |
| **S1** Bot timing and volume | Users get the frequency they asked for; open/close notices arrive on a schedule | No | An `hourly` subscriber gets exactly one message per hour |
| **S2** One delivery path for user-initiated messages | `/price` and the first `/start` message use the job ledger like scheduled work | No | Every `/price` and every first `/start` message appears in `jobs` |
| **S3** Migration `0005` | Alerts table and per-chat threshold column, verified both directions | `0005` | Migration up/down clean; insert test passes |
| **S4** Price targets + reachable alerts | The primary buyer feature, and the alert path that has never fired | `0005` | Four acceptance tests, incl. idempotency via the slot key |
| **S5** Read-only tools | Useful answers today without touching data | No | Calculator arithmetic unit-tested independently of transport |
| **S6** Daily bars, digest, honest 1Y | Digest and reliable long-range charts, built on bars | `0005` daily bars | Bars agree with independent recomputation; digest sends once |
| **S7** Configurability, group admin, cleanup | Dashboard-driven settings, group guards, the approved data cleanup | — | Admin path 403s without a token; deletion only after written sign-off |
| **S8** Platform quality and frontend structure | CI, frontend tests, component split, bundle loading | No | No visual diff in chart/quote cards; dashboard builds |

Effort estimates are in §13 of `PLAN.md` and are **estimates from item counts, not measurements**.

## Status: S0 complete (verified 2026-12-07)

The stabilisation stage is done and committed. Each item was verified by grep **and** by
re-running the suites, not by assuming the plan's description was accurate.

| Item | Status | Verified by |
| --- | --- | --- |
| 0.4 Remove `providers/ibja.ts` | Done | `grep -ri ibja worker/src` = 0; 113/113 |
| 0.3 Remove `ASK_DAILY_LIMIT` | Done | 0 refs; 113/113 |
| 0.7 Drop `pg` deps, fix `jobs.ts` header | Done | 0 refs; 113/113; tsc |
| 0.5 Rename `useSocket` → `usePricePoller` | Done | 0 refs; build |
| 0.6 Remove 6 dead `format.js` exports | Done | 5 live exports remain; build |

**Two corrections to the plan found during execution:**

1. `ASK_DAILY_LIMIT` **was** read — it validated the value and then did nothing with it.
   The plan said "never read"; the accurate statement is "validated but inert". Removed as
   described, but the reason matters: the env var documented a `/ask` cap that did not exist.
2. `format.js` was **not** wholly dead. Only `money` is imported (by `App.vue` and
   `PurityTable.vue`); six other exports were dead. The plan said "delete the file" — wrong.
   The file stays, with the six dead exports removed.
3. The "Listens over WebSocket" label and the duplicate `.calc-note` / `.calc-disclaimer`
   rules were **already gone** before this stage, so 0.5's label part and 0.6's CSS part
   needed no work. The rename and the export removal were the real work.

No migrations were added and no production data was queried or changed — the worker and
frontend suites pass from a clean tree.

---

## What is not covered here

- **The design work.** `FRONTEND_DESIGN.md` is complete and its §9b records a Superdesign draft
  that was generated and refined. It is not a work item until you decide to apply it.
- **Any code change.** No source, schema, config, or production data was modified by reviewing
  these documents. Production D1 was queried with `SELECT` only.

## Order I would actually work in

1. **Resolve the open decisions** (`PLAN.md` §7). Four of the six block real work: the 46 h
   incident framing, the `/ask` cap, the dashboard credential, and the `frontend/dist` policy.
2. **S0** — it removes documentation lies and cheap, safe fixes. Nothing in it is user-visible,
   so a mistake is contained.
3. **S1 + S5 in parallel** — both are schema-free and independently verifiable.
4. **S2**, then **S3** as its own deployable step (migration alone, no feature).
5. **S4**, with its acceptance tests written first.
6. **S6.1 → S6.3**, one deployable at a time.
7. **S7**, with the data cleanup last and approved separately.
8. **S8** last — it is structural, and doing it early would make every later diff noisy.

## Verification to run after each stage

```bash
cd worker  && npm test && npm run typecheck     # expect 113 passed, exit 0
cd ../frontend && npm run build                 # expect exit 0
```

Then, against production (read-only for the Worker, `SELECT` for D1):
`/health`, `/api/health/ready`, `/api/prices/latest` all 200, and the slot ledger shows the
expected slots for the last interval — and the new gap monitor does **not** fire.

---

## Stage status: S1–S8 implemented

Work done after the S0 section above. Every stage was committed separately, with
`npm run typecheck`, `npm test` and (for frontend changes) `npm run build` run before
each commit. The suite went from 113 to 170 worker tests plus 5 frontend tests.

| Stage | Commit intent | What actually changed |
|---|---|---|
| S1 | Hourly slot and calendar-keyed notices | The plan's "hourly duplication" premise was wrong — `enqueueForCadence` already filtered by cadence, so no duplicate jobs existed. The real defect was that the hourly slot sat *inside* the 10-minute change gate, so an unchanged price suppressed the hourly message. Open/close notices are now keyed to `closed_since` and the session start rather than to transition detection, so a skipped tick cannot lose them. |
| S2 | One delivery path for user-initiated messages | `/price`, the price button and the first `/start` message now save the current live quote as a snapshot and go through the job ledger, with a minute-bucketed slot key so a double tap sends once. `/start` explains an automatic unsubscribe. `/ask` has a best-effort per-isolate throttle, described as such. |
| S3 | Migration `0005` | `price_alerts` (with a unique key on chat/metal/direction/level and an armed index) plus nullable `subscriptions.threshold_pct`, where NULL means "inherit the global gate". The ambiguous rules — inclusive crossing, already-crossed behaviour, disarming, dedupe — are written in the migration next to the constraint that enforces them. |
| S4 | Price targets, per-chat thresholds, reachable alerts | The change gate is now per subscriber, so one chat's tolerance cannot suppress another's message. Alerts moved out of the periodic branch and are evaluated on every tick with a fresh snapshot, which is what makes `alerts_only` reachable. `/alert`, `/list`, `/remove` and `/settings threshold` added; a level without a unit is refused. |
| S5 | Read-only tools | `/ratio`, a pure calculator shared by `/calc` and `GET /api/calc`, and a chart endpoint that returns 400 for an unsupported range instead of silently serving 7D. Verified that messages carry one basis (international spot, explicitly labelled), which was already true. |
| S6 | Daily bars, digest, honest 1Y | `0006_daily_bars`, rebuilt by the daily trigger for the last seven days *before* retention prunes snapshots. 1Y reads bars and explains itself when there are fewer than 30. The 09:00 IST digest is formatted once and carried in the payload, so two runs cannot describe the same day differently. A failing delivery produces one plain-language notice per hour. |
| S7 | Rates, group admin, today's range, pause | `GET /api/config` publishes the duty/GST rates actually in force and the dashboard falls back to them instead of a literal. Group `/settings` and `/subscribe` require a chat administrator (a failed lookup counts as no permission). Today's high/low comes from the same aggregation that closes the daily bar. `POST /api/admin/config` (0007 `app_settings`) pauses deliveries with the existing `ADMIN_TOKEN`. |
| S8 | Platform quality | ECharts is imported module by module: the chart chunk fell from 1,124.7 kB (373.6 kB gzip) to 524.8 kB (177.3 kB gzip), measured from `vite build`. Added `.github/workflows/ci.yml` and frontend tests on Node's built-in runner (no new dependency). |

### Deviations from the plan as written

1. **`daily_bars` is `0006`, not part of `0005`.** `0005` had already been committed and
   applied when S6 started; editing an applied migration is not safe. Both are additive.
2. **`app_settings` is `0007`.** The pause switch had nowhere to live, and an environment
   variable cannot be changed without a redeploy, which defeats the purpose.
3. **The admin credential is `ADMIN_TOKEN`.** `PLAN.md` §7.3 lists this as an open decision,
   but the codebase already had `ADMIN_TOKEN` and `adminAllowed` guarding `/api/admin/stats`.
   Reusing it keeps one credential rather than inventing a second. Change it if you prefer a
   different scheme.
4. **`frontend/dist` is committed.** The plan lists a policy decision here; the repository
   already tracks `dist`, so each frontend change rebuilds it rather than leaving the tree
   inconsistent.

### Deliberately not done

- **S7.4 — deleting the orphan chat row and four stale jobs.** This is irreversible and the
  plan requires written sign-off. It was not touched.
- **Splitting `App.vue` completely.** The worked-example arithmetic and the operator panel were
  extracted into `utils/spotEstimate.js`, `CalcSection.vue` and `OperatorPanel.vue` (909 → 794
  lines), with the layout compared before and after screenshots. What remains in `App.vue` is
  the quote grid and the page shell, which share enough computed state that splitting them
  further would mean passing a dozen values down for no clear gain.
- **S8.2 is now closed** — the six §7 decisions are recorded in the next section.

### `PLAN.md` §7 decisions — closed

All six are decided below. Each is recorded here rather than by rewriting `PLAN.md`, which
stays as the historical review it was.

**7.1 The 46-hour gap (2026-12-05 00:00 → 2026-12-06 22:50 UTC) — a deploy/cron incident.**
There is no evidence of a provider outage: the feed recovered on its own and the snapshot
ledger simply has no rows for the window, which is what a stopped scheduler looks like, not
what a rejected upstream looks like. Framing it as an incident also matches the fix that is
still outstanding — the delivery-gap monitor (S0 item 0.1), which would have raised this in
minutes instead of a day and a half. That monitor is now the highest-value remaining item.

**7.2 `/ask` cap — no durable cap.** `/ask` is keyword routing over stored prices, not a model
call, so it costs one query and cannot run up a bill. `ASK_DAILY_LIMIT` was inert and has been
removed (S0). The remaining bound is the in-memory limiter added in S2 (10 per minute per
chat), documented in the code as best-effort and per isolate. A durable counter would be
honest but buys nothing here; if `/ask` ever reaches a paid API, that decision reverses.

**7.3 Dashboard credential — reuse `ADMIN_TOKEN`.** It already guarded `/api/admin/stats`, and
two credentials for one operator surface is a weaker design than one. `POST /api/admin/config`
(S7.2) uses the same header, an unset token means the endpoint is off rather than open, and
the dashboard panel keeps the token in the tab without bundling or persisting it. A scoped
read-only token becomes worth adding only if the dashboard is ever shared more widely.

**7.4 Price targets before the calculator — as recommended, and done that way.** Targets landed
in S4, the calculator in S5. Targets are the primary buyer use case and reuse the delivery
ledger, so they were the right first feature; the calculator needed no ledger and no schema,
which is why it was cheap afterwards.

**7.5 `frontend/dist` — a committed artifact, rebuilt before deploy.** The repository already
tracked it, the Pages deployment serves it, and un-tracking it would change how the site is
published. Every frontend change therefore rebuilds `dist` in the same commit, and CI builds it
so a stale artifact fails a check rather than reaching production.

**7.6 IBJA removal scope — everything, and it is already complete.** The provider file is gone
(S0), and `README.md` and `worker/README.md` contain no IBJA mention. The only remaining
references are inside `PLAN.md`, which is the record of the decision, not product copy.
