# What is in the plan, and which file owns what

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
|---|---|---|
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
