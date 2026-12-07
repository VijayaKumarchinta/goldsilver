# What is in this zip

A review + improvement plan package for the Bullion Desk / GoldSilver project
(Cloudflare Worker + D1 + Pages dashboard, Python `backend/` kept as reference).

## Files

| Path | What it is |
|---|---|
| `PLAN.md` | Revision 4 plan: corrections to the README and earlier drafts, IBJA removal, findings B1–B6, phased P0–P5, colour system, **feature plans §9–10 (price targets, per-user threshold, /ratio, calculator, daily bars, chart honesty, group admin, digest) with build order**, open decisions, deferrals |
| `REVIEW.md` | Evidence per finding, including the production D1 slot/job/snapshot table that proves the 46-hour delivery gap |
| `ZIP_CONTENTS.md` | This file |
| `PLANNING_INDEX.md` | Which document owns what: reconciles README / Flow / REVIEW / PLAN so the right one is read, and states the stage sequence | 
| `FRONTEND_DESIGN.md` | Dashboard design doc: hierarchy, visual direction, responsive layout, per-component states, a11y, and the recommended change sequence |
| `worker/` | The Worker at commit `08c2898`, unmodified |
| `frontend/` | The Vue dashboard at the same commit, unmodified |
| `backend/` | The original Python reference service, unmodified (not deployed) |
| `OVERVIEW.md`, `README.md`, `Flow.md`, `wrangler.toml`, `worker/wrangler.toml` | Project docs/config, unmodified |

Earlier revision files (`bullion-review.zip`, `PLAN-v2.md`, `REVIEW-v2.md`) are superseded
by this package.

## The three things that matter most

1. **The bot delivered nothing to anyone for ~46 hours (2026-12-05 00:00 → 2026-12-06
   22:50 UTC) with no warning.** `slots` = 0 and `jobs` = 0 for those days while
   `snapshots` kept being written (142 + 148). This is B1 and is P0/0.1. Every existing
   health signal was green.
2. **`alerts_only` is advertised by `/help` and the README but is not reachable from the
   periodic path** — B2, P0/0.2, with a positive and negative regression test that currently
   do not exist.
3. **IBJA is removed.** Per your decision, `worker/src/providers/ibja.ts` is deleted, not kept
   as a rollback. It is unreferenced, it is a second integration (two endpoints plus FX), and
   the product explicitly excludes IBJA as an official benchmark. See `PLAN.md` §3.

## What is NOT in this zip

- **No source changes.** Plan for review, per the request. The `ibja.ts` deletion is a
  proposed change, not applied.
- **No production data changes.** All D1 queries were `SELECT`.
- **No fixes applied.** Implementation starts after approval.

## Baseline verified before packaging

- `worker`: 113/113 tests pass, `tsc --noEmit` exit 0
- `frontend`: `vite build` exit 0
- Live API: `/health`, `/api/health/ready`, `/api/prices/latest`, `/api/logs` all 200
- Production D1 (read-only): 983 snapshots, 554 jobs (550 sent, 2 failed, 2 dead), 4
  subscriptions (both live chats `10m`), 0 `alerts_only` subscriptions

## How to verify after extracting

```bash
cd worker
npm test          # expect 113 passed
npm run typecheck # expect exit 0
cd ../frontend
npm run build     # expect exit 0
```

## To implement

Start with **P0/0.1** (delivery-gap monitor) — it is the only finding that lost real
deliveries — then **P0/0.2** (`alerts_only` + the missing regression test). Then **P0/0.3**
(remove `ASK_DAILY_LIMIT`, fix the `/ask` docs) and **P0/0.4** (delete `providers/ibja.ts`),
which are small, safe deletions. P1 is cheap housekeeping. P2 is the buildable version of
"change it in the dashboard" and is bounded by the credential decision in `PLAN.md` §7.3.

P4 is where the Revision 4 README's features live: price targets, per-user thresholds,
`/ratio`, the calculator, daily bars, and the chart-range fix. **Sections 9-10 of `PLAN.md`
plan those features in detail** - behaviour, where each plugs into the existing code, failure
cases, the smallest first step, and a suggested build order - while `PLAN.md` §1 and
`REVIEW.md` B4 record which of them the README describes as existing when they do not.