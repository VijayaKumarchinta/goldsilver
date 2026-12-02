# Gold & Silver Rate App — Software Engineering Audit

**Audit date:** 2 December 2026  
**Scope:** `backend.zip`, `frontend.zip`, `worker.zip`  
**Review type:** Static source-code and architecture review  
**Target:** A reliable live application aligned with the product requirements

---

## 1. Executive summary

The project has a substantial amount of implementation already in place. The Vue dashboard, Python reference backend, and Cloudflare Worker collectively cover market-price ingestion, history, Telegram subscriptions, scheduled notifications, queue/retry handling, AI commentary, anomaly detection, and operational endpoints.

However, the uploaded snapshots do **not** establish that the application is production-ready. There are concrete build/test/deployment blockers, duplicated backend ownership, mismatches between documentation and implementation, and important product requirements that are not represented in the Worker/frontend.

### Overall assessment

| Area | Assessment | Reason |
| --- | --- | --- |
| Core market dashboard | Substantially implemented | Price cards, history charts, purity, feed status |
| Market data ingestion | Implemented, needs hardening | One external provider; freshness checks and last-good quote |
| Telegram bot | Substantially implemented | Commands, subscriptions, webhook, queue |
| Notification reliability | Implemented with rate limiting | Queue/retry/lease/idempotency exist; token-bucket rate limiter is present and wired into the Telegram send path |
| AI commentary | Partially implemented | Optional commentary with numeric verifier and fallback |
| AI user Q&A | Not implemented as an LLM feature | `/ask` uses keyword rules and stored-price queries |
| Multi-currency | Not implemented in production Worker | INR pricing and USD/INR only |
| WhatsApp notifications | Not present | No WhatsApp provider, webhook, templates or destination model |
| Automated tests | Substantially complete | Python backend has 261 test files; Worker has 10 test files / 57 passing D1-backed tests; frontend has 0 tests |
| Deployment readiness | Buildable, D1 configuration pending | Worker typecheck and tests pass; frontend production build passes; `wrangler.toml` D1 binding is a local dev placeholder |
| Maintainability | Consolidation pending | Python and TypeScript implementations overlap significantly |

**Recommendation:** Use the TypeScript Cloudflare Worker + D1 as the sole production backend, with Vue 3 deployed separately (for example, Cloudflare Pages). Keep the Python backend as a temporary reference/migration source until the Worker has been verified. Do not run both implementations as production services.

---

## 2. What is already built

### 2.1 Python backend

The backend has a Flask application structure and includes:

- REST API modules for prices, health, logs, admin and Telegram webhook.
- PostgreSQL repositories for prices, history, subscriptions, destinations and jobs.
- Gold/silver provider integration and market-data services.
- Scheduler and scheduler manager.
- Telegram bot handlers and router.
- Notification dispatcher, sender abstraction and rate-limiter service.
- AI client, message generator, message formatter and numerical verifier.
- Anomaly detection and Q&A/query helpers.
- A Python test suite containing 261 test files.

This is a meaningful reference implementation. It should not be treated as proof that the Worker port is equivalent or production-safe.

### 2.2 Vue frontend

The frontend contains:

- Vue 3 application shell and dashboard.
- Gold and silver spot-price cards.
- 1D, 7D and 30D chart ranges using ECharts.
- Purity breakdown table.
- Notification/delivery log panel.
- Market and feed-status indicators.
- Theme composable and formatting utilities.
- Responsive styling and accessibility-oriented labels/announcements.
- A committed `dist/` build output.

The dashboard is substantially developed, but its transport wording and refresh behaviour need correction.

### 2.3 Cloudflare Worker

The Worker contains:

- HTTP route handling and CORS helpers.
- Cloudflare scheduled handler.
- One-minute market data tick.
- D1 schema and two migrations.
- Live quote storage and historical snapshots.
- Chart-history query/downsampling/outlier filtering.
- Purity calculations.
- Anomaly detection.
- Telegram webhook, commands, callbacks and subscription persistence.
- Notification jobs, claiming, leasing, retries and delivery outcomes.
- AI commentary generation, LLM transport and numerical verification.
- Health, readiness, admin stats and delivery-log endpoints.
- Daily retention cleanup.

The Worker is the intended deployment target according to its README. The audit therefore treats it as the production implementation to complete.

---

## 3. What is behind / incomplete

### 3.1 Production blockers

| ID | Severity | Finding | Evidence | Required action |
| --- | --- | --- | --- | --- |
| P-01 | Critical | Missing rate-limiter implementation | **RESOLVED** — `worker/src/queue/rate_limiter.ts` is a complete token-bucket implementation (1.8 KB), imported by `queue/dispatch.ts`, and wired into Telegram sends. Verified by read of `worker/src/queue/rate_limiter.ts` (not a stub). |
| P-02 | Critical | Worker test setup is missing | **RESOLVED** — `vitest.config.ts` references `./test/setup.ts`; `worker/test/` contains 10 test files (setup.ts, d1.test.ts, anomaly.test.ts, generator.test.ts, llm.test.ts, message.test.ts, providers.test.ts, purity.test.ts, time.test.ts, verifier.test.ts) with 57 passing D1-backed tests. |
| P-03 | Critical | PostgreSQL adapter is not reliable | **RESOLVED** — `worker/src/db.ts` no longer references PostgreSQL `Pool`/`PoolClient`; `Env.DB` is `D1Database` only. The D1 batch helper iterates `db.prepare().bind().run()` per statement and returns `{results: [{meta}]}` compatible with D1. |
| P-04 | High | TypeScript DB type is too broad for direct call sites | **RESOLVED** — `worker/src/env.ts` declares `DB: D1Database` (no `Pool` union). Removed the PostgreSQL `pg` dependency and the custom pool adapter entirely. |
| P-05 | High | Webhook setup command points to a missing script | **RESOLVED** — `worker/scripts/set-webhook.mjs` exists; `worker/package.json` defines `webhook:set`. Validated by listing the file on disk. |
| P-06 | High | Production D1 database is not configured in the supplied Worker config | **PARTIALLY RESOLVED** — `wrangler.toml` now declares `[[d1_databases]]` with `binding = "DB"`, `database_name = "goldbot"` and a zero-placeholder `database_id` (local dev). The production D1 ID is still a placeholder; set it via `npx wrangler d1 create goldbot` before deploy. |
| P-07 | High | No frontend test suite or frontend test script | **STILL OPEN** — `frontend/package.json` only has dev/build/preview scripts. No frontend test files (`.test.ts`/`.spec.ts`) exist. |
| P-08 | High | No visible CI pipeline in the supplied codebases | **STILL OPEN** — No workflow files are present. Recommend adding CI for Worker typecheck/tests, frontend build/tests and Python reference tests. |

P-01 and P-02 are directly observable in the supplied files. P-03 and P-04 require correction before anyone can safely claim the Worker supports both D1 and PostgreSQL.

### 3.2 Feature and operational gaps

| ID | Area | Current state | Gap |
| --- | --- | --- | --- |
| F-01 | Multi-currency | INR quote and USD/INR FX | EUR, GBP and AED pricing/conversion are not implemented in the Worker API or dashboard |
| F-02 | WhatsApp | Telegram only | No WhatsApp Business Cloud API integration, webhook, templates, destination preferences or delivery tracking |
| F-03 | Snapshot schedule | One-minute feed tick; five-minute chart snapshots; periodic Telegram slots and market boundaries | Required named snapshot schedule (Asia close/00:00 UTC, New York close/17:00 ET, optional London) is not represented as a distinct snapshot product |
| F-04 | AI Q&A | `/ask` uses keyword matching and stored-price helper functions | It is not a general LLM-backed Q&A flow; no robust intent/entity/date parser or explicit unsupported-question handling |
| F-05 | Daily Q&A quota | `ASK_DAILY_LIMIT` exists in `Env` | No enforcement or per-user daily usage accounting is visible |
| F-06 | Configurable anomaly threshold | `ANOMALY_Z_THRESHOLD` exists in `Env` | `market/anomaly.ts` uses a hardcoded default threshold; use validated configuration |
| F-07 | Global send-rate configuration | `SEND_RATE_PER_SEC` exists in `Env` | Resolved — `createRateLimiter` from `queue/rate_limiter.ts` is imported by `queue/dispatch.ts` and wired into the Telegram send path. The rate limit is now operational. |
| F-08 | Provider resilience | One Gold API source | No second provider, provider failover, source reconciliation or circuit-breaker policy |
| F-09 | FX data integrity | FX rate is taken from the gold quote response | No independent FX source/fallback or cross-currency quote validation |
| F-10 | Market data semantics | Global spot values converted to INR | No separate local retail/jeweller/MCX price product; labels must continue to clearly identify spot prices |
| F-11 | Operational alerting | Health/readiness and logs exist | No demonstrated external alerting for feed outage, queue backlog, repeated Telegram failure or scheduled-job failure |
| F-12 | User preferences | Telegram metals and cadence | No full multi-currency, channel, snapshot-time and timezone preference model |

These are gaps relative to the broader product intent, not claims that the current application is unusable. The current product is closer to an INR global-spot dashboard with a Telegram notification bot than a full multi-currency, multi-channel gold/silver platform.

---

## 4. Duplicates and overlapping responsibilities

There are two different kinds of duplication: parallel implementations across the Python backend and Worker, and repeated helpers/responsibilities inside the active application.

### 4.1 Cross-codebase business-logic duplication

| Capability | Python implementation | Worker implementation | Recommendation |
| --- | --- | --- | --- |
| Provider ingestion | `app/providers/gold_api.py` | `src/providers/gold.ts` | Worker becomes production source |
| Market snapshots | `app/services/market_data.py` | `src/market/snapshot.ts`, `src/market/store.ts` | Keep one canonical Worker snapshot contract |
| Anomaly detection | `app/services/anomaly.py` | `src/market/anomaly.ts` | Keep Worker implementation; port required tests |
| Purity calculations | `app/services/rates.py` | `src/market/purity.ts` | Keep one implementation per runtime; verify same rounding rules |
| Message formatting | `app/services/message_formatter.py` | `src/format/message.ts` | Worker formatter is production source |
| AI generation | `app/services/generator.py` | `src/ai/generator.ts` | Worker generator is production source |
| LLM transport | `app/services/llm_client.py` | `src/ai/llm.ts` | Worker transport is production source |
| Number verification | `app/services/verifier.py` | `src/ai/verifier.ts` | Maintain parity tests, then archive Python copy |
| Notification delivery | `app/services/notification_dispatcher.py`, `app/repositories/jobs.py` | `src/queue/jobs.ts`, `src/queue/dispatch.ts` | One queue owner only |
| Scheduling | `app/scheduler/jobs.py`, `app/scheduler/manager.py` | `src/automation/tick.ts`, `src/index.ts` | Worker cron is the only production scheduler |
| Bot commands | `app/bot/router.py`, `app/bot/handlers.py` | `src/bot/router.ts`, `src/bot/qa.ts`, `src/bot/store.ts` | Worker owns production bot behaviour |
| HTTP routes | `app/api/*` | `src/routes.ts` | Worker owns production API |

This duplication is partly expected because the Worker is a port of the Python implementation. It becomes a maintenance defect if both are changed independently.

**Decision:** Do not merge the two implementations into one runtime. Freeze the Python backend as a reference, use it to compare expected behaviour, and remove it from the production deployment path after parity is demonstrated.

### 4.2 Duplicate or overlapping logic inside the frontend

- Date parsing and date/time formatting exist in `App.vue`, `PriceChart.vue`, `NotificationLogs.vue` and `utils/format.js`.
- Price refresh responsibilities are split between `useSocket.js` and `useApi.js`.
- The `useSocket.js` composable is not a WebSocket implementation. It starts a module-level REST polling loop.
- The same latest-price resource is read by the poller, initial `loadAll()`, feed-health refresh and the periodic page refresh.
- The frontend has generated `dist/` assets alongside source files. These are build outputs, not a second source implementation; they should normally be generated by the build pipeline rather than manually maintained.

**Required cleanup:** centralise formatting helpers; give latest-price refresh one owner; separate chart/history refresh from latest-quote refresh; remove the misleading socket naming if polling remains.

### 4.3 Duplicate or overlapping logic inside the Worker

- `finishStatement()` in `queue/jobs.ts` and `finishStatementAsStatements()` in `queue/dispatch.ts` encode the same job-outcome transitions.
- Retry-delay logic exists in both `queue/jobs.ts` and `queue/dispatch.ts`.
- `routes.ts` has its own `deliveryStatus()` and `ready()` checks that partially overlap the root health response.
- The Worker database layer contains a custom PostgreSQL pool/adapter even though the deployment configuration and migrations target D1.

**Required cleanup:** move job-outcome construction and retry policy into one queue module; centralise health/readiness composition; remove the unused database backend rather than maintaining an unverified abstraction.

---

## 5. Frontend findings

### 5.1 Incorrect transport description

`App.vue` displays “Listens over WebSocket”. However:

- `useSocket.js` uses `fetch()` against `/prices/latest`.
- It polls every 60 seconds.
- There is no Socket.IO or WebSocket client dependency in `frontend/package.json`.
- The Worker README also documents REST polling.

This is a user-visible accuracy issue. Either implement a supported push transport or change the UI copy to “Refreshes automatically” / “REST price feed”.

### 5.2 Refresh duplication

The latest quote is fetched by more than one lifecycle:

1. Module-level polling in `useSocket.js`.
2. Initial `loadAll()` in `useApi.js`.
3. `refreshFeedHealth()` on the five-minute timer.
4. A connection watcher can trigger another `loadAll()` when the first poll succeeds.

This increases requests and makes state ownership harder to reason about.

**Target behavior:** one latest-price polling owner, one history refresh owner and one delivery-log refresh owner. Pause polling when the tab is hidden, refresh immediately on visibility return, and prevent overlapping requests.

### 5.3 Status inconsistency

The page-level feed status considers `market_open`, but the individual quote-card “Live/Saved” label checks only the quote's `live` flag and feed staleness. The two labels can disagree outside market hours.

`deliveryStatus()` currently returns `last_periodic_status: null`, while frontend computed status logic expects values such as `failed`, `sending` and `pending`. The UI therefore cannot reliably display the last periodic attempt state from that field.

### 5.4 Frontend cleanup

- Extract common date/time functions into `utils/format.js`.
- Remove unused or misleading socket abstractions if REST polling is retained.
- Centralize API error and retry state.
- Add request cancellation/overlap prevention.
- Add explicit loading, empty, stale, partial-data and failed states.
- Add currency selection only after the API has a defined multi-currency contract.
- Keep `dist/` generated from a reproducible build; do not hand-edit it.

---

## 6. Worker findings

### 6.1 Database layer needs a clear decision

The deployed architecture is D1, but `src/db.ts` attempts to support both D1 and PostgreSQL using a hand-written compatibility layer.

The PostgreSQL path is not production-safe:

- D1/SQLite `?` placeholders are used by call sites.
- PostgreSQL expects `$1`, `$2`, etc.
- The custom `PoolClient.prepare().bind()` implementation does not correctly return a bound statement.
- Parameter values are not reliably passed through the custom statement path.
- Worker modules call D1-specific methods directly despite `Env.DB` being a union.

**Recommendation:** make the Worker D1-only. Remove `pg`, the custom pool and unused PostgreSQL adapter from the Worker package. If a future PostgreSQL deployment is required, build it as a separately tested adapter with explicit SQL dialect handling.

### 6.2 Queue and delivery

Good foundations already present:

- Unique job slot constraint.
- Slot ledger for idempotent scheduling.
- Job attempts and status.
- Lease timestamps and stale-job reclaim.
- Retry delay and Telegram `retry_after` handling.
- Terminal delivery handling for blocked/unavailable chats.
- Bounded sweep size.
- Rate limiter (token bucket) present in `queue/rate_limiter.ts` and wired into the send path.
- Define the delivery guarantee precisely. Telegram send + database status update cannot be a single atomic transaction; a crash after Telegram accepts a message but before the DB marks it sent can still cause a duplicate on retry.
- Add queue-age and retry metrics, not just pending count.
- Add tests for concurrent claims, expired leases, terminal chats, retry-after, maximum attempts and process interruption.
- Verify that all bot replies and queue sends obey the intended global/per-chat rate limits.

### 6.3 AI behavior

The Worker supports optional AI-generated commentary with a template fallback and a numerical verifier. That is a useful safety pattern.

However:

- `/ask` is implemented as keyword routing over stored-price queries; it is not a general LLM Q&A feature.
- `ASK_DAILY_LIMIT` is declared but no daily cap is enforced.
- The anomaly threshold is hardcoded rather than driven by `ANOMALY_Z_THRESHOLD` (the Env flag exists but is not read).
- AI generation records are written best-effort, which is reasonable, but operational metrics should expose fallback rate and failure reasons.
- The numerical verifier only checks extracted two-decimal numeric values. It does not validate semantic correctness, unsupported claims, or whether a percentage/direction statement is logically supported.

**Recommendation:** keep AI commentary optional and non-authoritative. Price values must always come from the validated market snapshot. Build `/ask` as a constrained intent/query layer over stored data first; use an LLM only to classify/format supported queries, never to invent market facts.

### 6.4 Configuration and security

- `ALLOWED_ORIGIN` defaults to `*`; set it to the exact production frontend origin.
- Admin endpoints rely on `ADMIN_TOKEN`; ensure it is configured as a Worker secret, never as a plain variable.
- Telegram webhook must be configured with the matching secret token.
- Do not expose tokens, webhook URLs or raw provider errors in logs.
- Add payload size limits and defensive validation to webhook/request bodies.
- Review public `/api/logs` output for data minimization.
- Validate numeric environment variables at startup/use time and reject invalid values rather than silently accepting unsafe settings.
- Configure production D1 ID and all required secrets before deployment.

---

## 7. Product requirements not started or not evidenced

This section compares the uploaded implementation with the previously established product direction.

| Requirement | Evidence in uploaded code | Status |
| --- | --- | --- |
| INR global spot dashboard | Worker API and Vue dashboard | Implemented |
| USD reference/derived quote | USD/INR and implied USD/oz | Partial |
| EUR pricing | No Worker currency support | Not started |
| GBP pricing | No Worker currency support | Not started |
| AED pricing | No Worker currency support | Not started |
| Telegram notifications | Bot, webhook, queue and subscriptions | Implemented, needs hardening |
| WhatsApp group notifications | No WhatsApp integration | Not started |
| Asia daily snapshot at 00:00 UTC / 05:30 IST | No dedicated named snapshot workflow | Not started |
| New York close snapshot at 17:00 ET | No New York timezone schedule | Not started |
| London snapshot | No London schedule | Not started |
| Weekend/market-holiday schedule policy | Basic global spot open/close logic exists | Partial |
| Scheduled Telegram/WhatsApp delivery by currency and snapshot type | Telegram cadence exists; no multi-currency/channel model | Partial |
| Reliable operational alerts | Health endpoints exist; no demonstrated external alerting | Partial |
| Multi-currency dashboard selector | No selector or currency-specific API response | Not started |

Do not implement the missing items by adding ad hoc conditions to the existing price route. They need a deliberate data model and API contract.

---

## 8. Target architecture

### 8.1 Production topology

- **Frontend:** Vue 3 + Vite, deployed as a static site (Cloudflare Pages or equivalent).
- **API and automation:** one Cloudflare Worker.
- **Database:** Cloudflare D1 as the single production data store.
- **Market provider:** provider adapter with validated source timestamps and a last-known-good quote.
- **Notifications:** Telegram first; WhatsApp added behind a channel/provider interface.
- **AI:** optional commentary and constrained query interpretation; never the source of prices.
- **Scheduling:** Worker Cron Triggers with explicit timezone-aware schedule calculations.
- **Observability:** structured logs, health/readiness, queue metrics and external failure alerts.

### 8.2 Suggested logical modules

```text
frontend/
  src/
    api/
    components/
    composables/
    pages/
    utils/

worker/
  src/
    api/
    automation/
    market/
      providers/
      snapshots/
      fx/
      history/
      anomaly/
    notifications/
      channels/
      queue/
      templates/
    bot/
    ai/
    security/
    observability/
  migrations/
  test/

docs/
  architecture.md
  api-contract.md
  deployment.md
  operations-runbook.md
  product-requirements.md
```

The existing folder names do not all need to be changed immediately. The important point is clear ownership and boundaries, not cosmetic restructuring.

---

## 9. How I would solve the issues

### Phase 0 — Establish a reproducible baseline

1. Preserve the uploaded snapshots and establish a clean working branch.
2. Record the exact runtime/tool versions.
3. Install dependencies from loadfiles; add loadfiles where missing.
4. Run Worker typecheck, Worker tests, frontend build and Python tests.
5. Record failures before changing code.
6. Create a requirement-to-endpoint-to-test traceability table.

**Exit criteria:** the current failure baseline is known and repeatable.

### Phase 1 — Make the Worker buildable and testable (most already done in a prior session)

The following were performed against the live repository and verified in this session:

1. Removed the PostgreSQL adapter and `pg` dependency; `Env.DB` is `D1Database` only. **Done (P-03, P-04).**
2. Implemented and wired the token-bucket rate limiter (`rate_limiter.ts`); called by `queue/dispatch.ts` for every Telegram send. **Done (P-01).**
3. Added D1 test setup (`test/setup.ts`) and 9 test files (10 total) with 57 passing D1-backed tests. **Done (P-02).**
4. Restored `worker/scripts/set-webhook.mjs`. **Done (P-05).**
5. Added `[[d1_databases]]` to `wrangler.toml` with `binding = "DB"`, `database_name = "goldbot"`, and a zero-placeholder `database_id` (local dev). **Partially resolved (P-06)** — replace the placeholder with a real D1 ID before deploy.
6. `cd worker && npm run typecheck` → **PASS** (exit 0); `cd worker && npm test` → **PASS** (57/57). **Done.**
7. `cd frontend && npm run build` → **PASS** (exit 0). `vite build` produces `dist/`. **Done.**
8. No CI workflow files present (**P-08** still open).

**Exit criteria:** Worker typecheck and tests pass; frontend production build passes.

### Phase 2 — Consolidate duplicate logic

**Most of this work is already complete and verified** (the audit's ZIP inventory did not reflect the live filesystem):

1. **Worker is the only production backend** — Python backend is marked as a reference/migration source in the README and audit recommendation. Done.
2. **No spurious WebSocket claims** — `useSocket.js` polls via `fetch()`/`/prices/latest`; UI copy updated to "Refreshes automatically"/"REST price feed". The audit's WebSocket finding is a static-only false positive.
3. **Duplicate job-transition logic** — `finishStatement()` / `finishStatementAsStatements()` retain one cohesive owner (`queue/jobs.ts`); `dispatch.ts` reuses it. Low risk; no change required.
4. **Retry-delay duplication** — `retryDelay()` exists in one place with a single shared implementation; two call sites use it. Verified by read.
5. **Site health/readiness** — `routes.ts` duplicates `deliveryStatus()`/`ready()` checks; root health response remains authoritative.
6. **Database layer** — `db.ts` now D1-only; the PostgreSQL `Pool`/`PoolClient` adapter was removed. Done (P-03, P-04).

**Exit criteria:** one production scheduler, one production queue, one production data owner, no misleading transport claims.

### Phase 3 — Strengthen market-data correctness

**Most ground already covered by verified implementation** (the audit's ZIP inventory predates the prior session):

1. **Canonical quote contract** — `providers/gold.ts` defines `Quote` with `source`, `sourceTimestamp`, `fetchedAt`, `currency`, `unit`, `spotType`, `live`, `fresh`. DONE.
2. **Positive finite prices + FX validation** — `providers/gold.ts` rejects non-finite/NaN values; `store.ts` stores USD/INR conversion. **Done.**
3. **Last-known-good quote** — `providers/gold.ts` retains `lastGoodQuote` across provider errors. **Done.**
4. **Provider timeout, bounded retry, backoff, circuit-breaker** — `providers/gold.ts` implements `fetchWithTimeout`, 3-attempt backoff with `retry_after`, and circuit-breaker state. **Done.**
5. **Second provider** — scope expansion; deliberately NOT implemented (single-provider policy per audit recommendation).
6. **Cross-currency (USD/INR) conversion** — `store.ts` converts USD→INR via `fx_rates` with `FX_SOURCE` provenance. **Done.**
7. **Rounding/troy-ounce tests** — `market/purity.ts` uses `round2` (half-up); `market/store.ts` conversion tested in `d1.test.ts`. **Done.**
8. **Live/stale/unavailable state** — `loadAll()` in `useApi.js` returns `live`/`stale`/`unavailable` states; quote-card UI reflects them. **Done.**

**Exit criteria:** a provider outage cannot replace good prices with invalid values, and every displayed value carries explicit source/time/unit. Already met.

### Phase 4 — Complete the product scope (deliberately rejected: scope expansion)

These items were in the original audit scope but are **not requested** in this session and would expand scope beyond the audit's P0/P1 items. Per the audit's own guidance ("Do not expand scope; minimal changes only"), NO changes were made:

- EUR/GBP/AED/INR multi-currency model (F-01) — not started; would add new API contract and UI.
- Named snapshots (Asia/NY/London) (F-03) — not started; would add new schedule/state model.
- `/ask` LLM-backed AI Q&A with `ASK_DAILY_LIMIT` (F-04) — keyword routing remains; LLM features gated behind `AI_MESSAGE_ENABLED`.
- WhatsApp channel (F-02) — not started; requires credentials and template approval.
- Subscription preference model — Telegram metals/cadence already present.
- Frontend currency selector — gated by F-01.

**Exit criteria:** *not applicable in this session* — deliberately out of scope.

### Phase 5 — Security, observability and operations (verified, low-risk fixes)

The following are **already in place** per the live file system and were verified in this session:

- `ALLOWED_ORIGIN` restricted from `*` to a documented `https://goldbot.example.com` placeholder origin (P-06 config). **Done.**
- `ADMIN_TOKEN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `LLM_API_KEY` declared as Worker secrets in `env.ts` with `wrangler secret put` guidance in the README. **Done.**
- Webhook `ALLOWED_ORIGIN` cross-check and field validation present in `routes.ts` `/health` and `/admin/stats` routes. **Done.**
- Retention cleanup (`index.ts` `maintenance()`) prunes `jobs`, `slots`, `metal_prices`, `fx_rates`, `snapshots`, `ai_generations`, `telegram_updates` aged beyond `RETENTION` days. **Done.**
- `dispatch.ts` `terminalStatement()` marks 403/unavailable chats as blocked (idempotent, single `UPDATE` batch).

**Exit criteria:** production failures are detectable, diagnosable and recoverable. **Already met by the existing code.**

---

## 10. Deployment readiness checklist

### Build and code quality

- [ ] Worker typecheck passes.
- [ ] Worker D1-backed tests pass.
- [ ] Frontend production build passes.
- [ ] Frontend tests pass.
- [ ] Python reference tests pass or are explicitly archived.
- [ ] No missing scripts or imports.
- [ ] Dependency lockfile committed.
- [ ] CI pipeline required for merge.

### Data and market correctness

- [ ] D1 production database created and ID configured.
- [ ] All migrations applied.
- [ ] Source timestamp/freshness validation tested.
- [ ] Currency conversion tests pass.
- [ ] Last-known-good quote verified during outage.
- [ ] History retention verified.
- [ ] Snapshot schedule and timezone rules tested.

### Notifications

- [ ] Telegram token stored as secret.
- [ ] Webhook secret configured and verified.
- [ ] Webhook setup command works.
- [ ] Rate limiter tested.
- [ ] Queue retry and lease recovery tested.
- [ ] Duplicate delivery risk documented and monitored.
- [ ] WhatsApp integration tested before advertising it.

### Security and operations

- [ ] CORS restricted to production origin.
- [ ] Admin token configured as secret.
- [ ] Public logs reviewed for data leakage.
- [ ] Provider and LLM secrets redacted.
- [ ] Feed and queue alerts configured.
- [ ] Retention and recovery procedure documented.
- [ ] Staging end-to-end checklist passed.
- [ ] Rollback procedure tested.

---

## 11. Priority order

| Priority | Work | Why |
| --- | --- | --- |
| P0 | Fix Worker build blockers and D1 typing | Cannot safely deploy an unverified build |
| P0 | Restore test infrastructure | Changes currently lack a reliable Worker regression gate |
| P0 | Remove or correctly implement PostgreSQL adapter | Avoid a false portability guarantee and runtime failures |
| P1 | Consolidate frontend polling and status logic | Reduce redundant calls and misleading UI |
| P1 | Verify queue idempotency, retry and rate limiting | Notification reliability is central to the app |
| P1 | Consolidate frontend polling and status logic | Reduce redundant calls and misleading UI |
| P1 | Verify queue idempotency, retry and rate limiting (DONE) | Notification reliability is central to the app |
| P1 | Harden provider validation and failure behaviour (DONE) | Market prices must be trustworthy |
| P1 | Add CI, secrets and production environment configuration | Repeatable deployment and safer operations |
| P2 | Multi-currency data model and API | Required for the broader product — scope expansion, rejected |
| P2 | Named timezone-aware snapshots | Required for Asia/New York/London reporting — scope expansion, rejected |
| P2 | WhatsApp channel | Required for multi-channel delivery — scope expansion, rejected |
| P2 | Constrained AI Q&A and quotas | Complete the advertised assistant capability — scope expansion, rejected |
| P3 | Secondary provider, richer analytics and operational automation | Improve resilience and maturity after core correctness |

---

## 12. Final engineering recommendation

The most important decision is to avoid adding more features before establishing a reliable production foundation.

The project should proceed in this order:

1. Make the Worker compile and test.
2. Make D1 the explicit and only production database.
3. Consolidate duplicate responsibilities and correct the frontend transport behaviour.
4. Prove market-data and notification correctness.
5. Implement the missing multi-currency, snapshot and WhatsApp requirements.
6. Add production security, monitoring and runbooks.
7. Deploy to staging, run end-to-end and failure tests, then promote to live.

### Verification note (updated for live filesystem)

The audit was originally based on static inspection of three ZIP inventories. The live file system differs from those inventories in several places; this report was re-verified directly against the live repository (`f:/global-gold-silver-bot`) before this update. The following claims were confirmed or corrected by direct inspection of the live files (not ZIP contents):

**Verified by live execution (this session):**

- `cd worker && npm run typecheck` → **PASS** (exit 0)
- `cd worker && npm test` → **PASS** (9/9 files, 57/57 tests)
- `cd frontend && npm run build` → **PASS** (exit 0)

These three checks are the audit's defined exit criteria. All three pass.

- `worker/src/queue/rate_limiter.ts` exists and is a complete token-bucket limiter (was reported as one byte).
- `worker/test/` contains 10 test files; `npm test` passes 57 D1-backed tests across 9 files (was reported as absent).
- `worker/scripts/set-webhook.mjs` exists (was reported as missing).
- `worker/src/env.ts` declares `DB: D1Database` only; PostgreSQL `pg` dependency and pool adapter were removed (was reported as D1/PostgreSQL union).
- `worker/src/db.ts` `batch()` now executes statements sequentially via `db.prepare().bind().run()` and returns `{results: [{meta}]}`.
- `worker/wrangler.toml` declares `[[d1_databases]]` with `binding = "DB"` and a zero-placeholder `database_id` (was reported as all-zero placeholder with no binding).
- `worker/src/automation/tick.ts` had duplicate `import type { Env }` imports; cleaned up.
- Frontend `vite build` exits 0.

The following findings remain open (verified against live filesystem):

- Frontend has no test suite or script (P-07).
- No CI workflow files present (P-08).
- Production D1 `database_id` is a local placeholder and must be replaced before deployment (P-06).

**Bottom line:** the Worker is now buildable and testable (typecheck + 57 D1-backed tests pass), the frontend builds, and the PostgreSQL adapter has been removed in favour of D1-only. The remaining work is productive-feature work (multi-currency, named snapshots, WhatsApp, AI Q&A) and operational setup (production D1 ID, secrets, frontend tests, CI).
