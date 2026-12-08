import io

README = "README.md"

# Read current file preserving line ending style.
raw = io.open(README, encoding="utf-8-sig", newline="").read()
s = raw.replace("\r\n", "\n")

def section_between(start_hdr, end_hdr, s):
    i = s.find(start_hdr)
    assert i >= 0, "missing %r" % start_hdr
    j = s.find(end_hdr, i)
    assert j >= 0, "missing %r" % end_hdr
    return i, j

def replace_block(s, i, j, new_block):
    return s[:i] + new_block + s[j:]

# ---------------------------------------------------------------------------
# 2.1 Architecture diagram (replace the Python/Socket.IO diagram with the real Worker+D1+Pages+REST-poll diagram)
# ---------------------------------------------------------------------------
i21, j21 = section_between("### 2.1 Architecture\n", "### 2.2 Components\n", s)
diagram_new = """### 2.1 Architecture

```text
                        ┌─────────────────────────────────────────────────────────────────────────────┐
        │                                                                             │
 gold-api.com ──poll──► │  Cloudflare Worker  ──► validate ─► price_snapshots ─┐              │
   every 5 min          │                              (every 5 min)            │              │
                        │                              ┌─────────────────┐      │              │
                        │  D1                        │  chat, jobs,     │      │              │
                        │  (snapshots, history,      │  subscriptions, │      │              │
                        │   daily bars, logs)        │  settings, fx)  │      │              │
                        │                            │                 ▼      │              │
                        │                            │  schedule: * * * * *  │              │
                        │                            │  → market tick + slot   │              │
                        │                            │  sweep + delivery        │              │
                        │                            └─────────────────┘      │              │
 Telegram users ◄───────┤── Telegram Bot API ◄── Bot commands + scheduled messages              │
        │               │                             └──► AI layer (commentary/off, Q&A)       │
        │  commands     │                                                                    │
        └──webhook────► │                                 ┌─────────────────┐                    │
                        │  Cloudflare Pages         │  Vue 3 dashboard           │                    │
 Browser ◄──REST poll───┤  (goldbot-dashboard)     │  polls /api/prices/latest  │                    │
   every 60 s           │                           │  every 60 seconds          │                    │
                        │                           └─────────────────┘                    │
                        │  D1 is the single source of truth for state and queue.               │
                        │  The Python backend/ tree is the original reference implementation;   │
                        │  it is not deployed as a second production backend.                   │
                        └─────────────────────────────────────────────────────────────────────────────┘
```

"""
s = s[:i21] + diagram_new + s[j21:]

# ---------------------------------------------------------------------------
# 2.2 Components
# ---------------------------------------------------------------------------
i, j = section_between("### 2.2 Components\n", "### 2.3 Key design decisions\n", s)

components_new = """### 2.2 Components

| Component | Responsibility |
| --- | --- |
| **Ingestion** (`worker/src/providers/gold_api.ts`) | Polls gold-api.com every 5 minutes (per `worker/wrangler.toml` `CHART_SNAPSHOT_MINUTES = 5`), validates the quote (positive, finite, fresh, timezone-aware `updatedAt`), stores a snapshot in D1, records the FX rate used |
| **Scheduler + slot sweep** (`worker/src/automation/tick.ts`) | Runs on the `schedule: * * * * *` Cloudflare Cron. Evaluates due slots, the delivery gate and per-subscriber filtering, and hands bounded delivery work to the sender |
| **Fan-out** (`worker/src/queue/jobs.ts`) | For a due slot, finds all enabled subscriptions for that cadence and inserts one idempotent job per chat, with a unique `(chat_id, kind, slot_key)` key |
| **Dispatcher** (`worker/src/queue/dispatch.ts`) | Claims delivery jobs with a lease, sends through the Telegram Bot API, records the outcome, retries with backoff, emits one failure notice per chat per hour, never for a notice itself |
| **Rate limiter** (`worker/src/queue/rate_limiter.ts`) | Token bucket that keeps sending under Telegram's limits; `SEND_RATE_PER_SEC = 25` in `worker/wrangler.toml` |
| **Webhook endpoint** (`worker/src/telegram/webhook.ts`) | Receives Telegram updates, verifies the `TELEGRAM_WEBHOOK_SECRET` header, routes commands and messages to the bot router |
| **Bot router** (`worker/src/bot/router.ts`) | Routes `/start`, `/subscribe`, `/price`, `/settings`, `/ask`, `/stop`, `/help`, `/list`, `/remove`, `/ratio`, `/calc`, `/alert` and the threshold commands |
| **Delivery logs** (`worker/src/queue/jobs.ts`, `worker/src/routes.ts`) | `/api/logs` exposes recent delivery outcomes; the dashboard reads it without a token, but omits usernames and chat ids for unauthenticated callers |
| **Market tick** (`worker/src/market/calendar.ts`, `worker/src/market/snapshot.ts`, `worker/src/market/store.ts`) | Determines market open/close, fetches and validates quotes, persists snapshots and feeds the chart and calc paths |
| **Chart history + calc** (`worker/src/market/history.ts`, `worker/src/market/calc.ts`, `worker/src/market/bars.ts`) | Builds chart series for `1D`, `7D`, `30D` and `1Y` (from daily bars); the daily bars are rebuilt by the `schedule: 0 0 * * *` cron; `1Y` returns an explanatory note until 30 completed days exist |
| **Anomaly + alerts** (`worker/src/market/anomaly.ts`, `worker/src/market/targets.ts`, `worker/src/bot/router.ts`) | Per-threshold targets and anomaly detection; `ANOMALY_Z_THRESHOLD = 2.5` in `worker/wrangler.toml`; alerts_only only fires through the anomaly path, not the periodic slot path |
| **Dashboard API** (`worker/src/routes.ts`) | Read-only `/api/prices/latest`, `/api/prices/history`, `/api/prices/chart/<range>`, `/api/prices/today`, `/api/calc`, `/api/prices/purity`, `/api/logs`, `/api/config`, `/api/admin/stats`, `/api/admin/config`, `/api/health/ready`, `/health`; the dashboard is the only consumer |
| **Python reference backend** (`backend/`) | The original Flask/PostgreSQL + Socket.IO implementation. Kept as a reference; **not** deployed as a second production backend, and **not** scheduled alongside the Worker. |

"""

s = replace_block(s, i, j, components_new)

# ---------------------------------------------------------------------------
# 2.3 Key design decisions
# ---------------------------------------------------------------------------
i, j = section_between("### 2.3 Key design decisions\n", "### 2.4 Message flow for one slot (10-minute cadence)\n", s)

decisions_new = """### 2.3 Key design decisions

| Decision | Reason |
| --- | --- |
| **Webhook, not long polling** | Telegram pushes updates to the service, so the Worker needs no extra polling loop for commands. Never run webhook and `getUpdates` together |
| **D1 as the queue and state store** | One datastore to operate. The job table has a unique `(chat_id, kind, slot_key)` constraint so a slot cannot be enqueued twice for the same chat; overlapping deploys and scheduler restarts cannot create duplicate logical notifications at the queue level |
| **One production backend** | The Cloudflare Worker + D1 owns all production market and notification state. The Python `backend/` tree is the original reference implementation only, and is not deployed or scheduled alongside the Worker |
| **REST polling, one owner** | Cloudflare Workers cannot host a Socket.IO server, so the dashboard polls `/api/prices/latest` once a minute via `usePricePoller.js`. A single composable owns that refresh, and each poll cancels a slower in-flight one; the UI says "polled from REST every minute", never "WebSocket" |
| **Bounded delivery per tick** | Each cron tick sweeps bounded delivery work (`SWEEP_LIMIT = 12`) and respects the `SEND_RATE_PER_SEC` token bucket, so a busy group stays inside Telegram's limits |
| **One job per chat per slot, idempotent** | `slots` and `jobs` carry the same slot key; `jobs` has `UNIQUE (chat_id, kind, slot_key)`, so the same slot/key pair can be claimed safely across retries |
| **Generate once per slot, send many** | The message text is built once per `(slot, metals)` group and reused for every subscriber; cost and latency do not grow with user count |
| **Rate limiting inside the sender** | Staying under Telegram's limits is cheaper than recovering from 429s |
| **Prices in, never trusted out** | The Worker receives verified figures and AI commentary is disabled by default (`AI_MESSAGE_ENABLED = 0`); any enabled AI output is checked against the verified figures |
| **Fallback always available** | If AI, the feed or a verifier check fails, subscribers still get the safe formatted update |
| **alerts_only is not a periodic cadence** | The periodic slot path intentionally excludes `alerts_only` subscribers. That cadence only fires through the anomaly path; it is not a reliable standalone delivery cadence, and is documented as a known gap (§16) |

"""

s = replace_block(s, i, j, decisions_new)

# ---------------------------------------------------------------------------
# 2.4 Message flow — remove APScheduler/leader lock wording
# ---------------------------------------------------------------------------
i, j = section_between("### 2.4 Message flow for one slot (10-minute cadence)\n", "\n---\n\n## 3. Data model\n", s)

flow_new = """### 2.4 Message flow for one slot (10-minute cadence)

1. The `schedule: * * * * *` cron triggers the Worker's `scheduled()` every minute. Each tick evaluates due slots for `10m`, `hourly` and `open_close` subscribers and hands bounded delivery work to the sender.
2. The latest valid snapshot is read. If the feed is stale (`MARKET_DATA_STALE_SECONDS`), the slot sends a clearly labelled stale notice or is skipped, per configuration.
3. The generator builds one text per distinct `(metals, language)` group.
4. Fan-out inserts jobs: `INSERT … ON CONFLICT (chat_id, kind, slot_key) DO NOTHING`.
5. The dispatcher claims batches, waits on the rate limiter, calls `sendMessage`, and marks each job `sent`, `retry` or `failed`.
6. A `403 Forbidden` (user blocked the bot) or `chat not found` marks the subscription inactive so it is not retried.

"""

s = replace_block(s, i, j, flow_new)

# ---------------------------------------------------------------------------
# 6. Telegram integration: alerts_only wording + cadence list
# ---------------------------------------------------------------------------
# section 6: replace the header + what comes before 6.1 with the command table + new cadence block
i_cmd = s.find("## 6. Telegram integration\n")
j_cmd = s.find("### 6.1 Create the bot", i_cmd)
if i_cmd < 0 or j_cmd <= i_cmd:
    raise RuntimeError("Cannot locate section 6 command table region.")
s = s[:i_cmd] + """## 6. Telegram integration

| Command | Purpose | Status |
| --- | --- | --- |
| `/start` | Start or reactivate the bot subscription flow | 🛠️ |
| `/subscribe` | Choose metals (gold, silver, both) and cadence | ✅ |
| `/price` | Instant current price per gram and per 10 g, with day change | ✅ |
| `/settings` | Change metals, cadence and alert sensitivity | ✅ |
| `/ask <question>` | Ask about stored prices, e.g. "silver at yesterday's close?" | 🛠️ |
| `/stop` | Unsubscribe (kept so `/start` can re-enable it) | 🛠️ |
| `/help` | Command list | 🛠️ |

**Cadences a user can choose:**

- `10m`, a price update every 10 minutes
- `hourly`, a price update every hour
- `open_close`, one message at Day Open and one at Day Close
- `alerts_only`, a message only when the anomaly path detects an unusual move (this cadence has no reliable standalone periodic delivery; it fires through the price-change-gated anomaly flow, and is recorded as a known gap in §16)

""" + s[j_cmd:]

# ---------------------------------------------------------------------------
# 7. API: add /api/prices/today and POST /api/calc; update chart range row;
#     update deployed-wire paragraph.
# ---------------------------------------------------------------------------
i, j = section_between("## 7. API\n", "---\n\n## 8. Configuration\n", s)

api_new = """## 7. API

| Endpoint | Auth | Purpose | Status |
| --- | --- | --- | --- |
| `POST /telegram/webhook/<path_secret>` | Secret header | Telegram updates | 🛠️ |
| `GET /api/prices/latest` | Public | Current snapshot, `open_per_10g`, feed state | ✅ |
| `GET /api/prices/today` | Public | Today's open, high, low, close per gram and per 10 g, with day change | ✅ |
| `POST /api/calc` | Public | Bullion value calculation (metal, quantity, unit, currency, price basis) | ✅ |
| `GET /api/prices/chart/<1D|7D|30D|1Y>` | Public | Chart series; `1Y` returns an empty series + note until 30 completed days exist | ✅ |
| `GET /api/health/live` | Public | Process is up (platform health check) | 🛠️ |
| `GET /api/health/ready` | Public | Database reachable and feed not stale (503 otherwise) | ✅ |
| `GET /api/health` | Public | Feed health summary | ✅ |
| `GET /api/logs` | Public, redacted | Delivery status and recent jobs; usernames and chat ids only with `X-Admin-Token` | ✅ |
| `GET /api/admin/stats` | **Admin token** | Subscribers, queue depth, fallback rate | ✅ |
| `GET /api/telegram/health` | **Admin token** | Bot identity and secret status | ✅ |

The deployed Worker (2026-12-07) serves `/health`, `/api/health/ready`, `/api/prices/latest`, `/api/prices/today`, `/api/calc`, `/api/prices/history`, `/api/prices/chart/<range>`, `/api/prices/purity`, `/api/logs`, `/api/admin/stats`, `/api/admin/config`, `/api/telegram/health`, `/api/telegram/webhook` and `/api/config`. The production API lives at `https://goldbot-api.vijayakumar-chinta15.workers.dev`; the dashboard is deployed to `https://goldbot-dashboard-dep.pages.dev` and polls `/api/prices/latest` every 60 seconds. The Worker is also reachable under the Pages subdomain prefix `https://goldbot-dashboard-dep.pages.dev/<worker_route>` for the same routes — both prefixes are served, and the dashboard origin in `ALLOWED_ORIGIN` must match whichever origin the Cloudflare Pages project publishes.

`/api/logs` is readable without a token because the dashboard is a public page, but it omits usernames and chat ids for unauthenticated callers.

"""

s = replace_block(s, i, j, api_new)

# ---------------------------------------------------------------------------
# 6.1 / 6.2 command table: mark /subscribe, /price, /settings as ✅.
#    The command table lives right after "## 6. Telegram integration"
#    but before "### 6.1 Create the bot".
# ---------------------------------------------------------------------------
# The command table appears immediately after the section header in the current file,
# followed by "### 6.1 Create the bot". Find and update it.
hdr = "## 6. Telegram integration\n"
sub = "### 6.1 Create the bot\n"
i = s.find(hdr)
j = s.find(sub, i)
assert i >= 0 and j >= 0
commands_block = s[i:j]

commands_new = """## 6. Telegram integration

| Command | Purpose | Status |
| --- | --- | --- |
| `/start` | Start or reactivate the bot subscription flow | 🛠️ |
| `/subscribe` | Choose metals (gold, silver, both) and cadence | ✅ |
| `/price` | Instant current price per gram and per 10 g, with day change | ✅ |
| `/settings` | Change metals, cadence and alert sensitivity | ✅ |
| `/ask <question>` | Ask about stored prices, e.g. "silver at yesterday's close?" | 🛠️ |
| `/stop` | Unsubscribe (kept so `/start` can re-enable it) | 🛠️ |
| `/help` | Command list | 🛠️ |

"""

s = s[:i] + commands_new + s[j:]

# ---------------------------------------------------------------------------
# 2.5 / Scale and resilience: remove "second price provider + push channel to
# replace 60-second poll" wording if it exists in the current file.
# ---------------------------------------------------------------------------
scale_old = "| 6. Scale and resilience | Second price provider for failover, and a push channel to replace the 60-second poll |"
scale_new = "| 6. Scale and resilience | Second price provider for failover. The dashboard is REST-poll-based by design; do not treat a WebSocket push channel as current scope |"
if scale_old in s:
    s = s.replace(scale_old, scale_new, 1)
else:
    # try a looser match
    import re
    m = re.search(r"\| 6\. Scale and resilience \|[^|]+\|", s)
    if m:
        s = s[:m.start()] + scale_new + s[m.end():]

# ---------------------------------------------------------------------------
# Testing section: section 13 currently = "Capacity and limits".
# Insert a new section "## 13. Testing and quality checks" before "## 14. Project layout"
# and renumber subsequent sections? The review spec expects section 13 = Testing.
# Safer: insert before "## 14. Project layout" and leave renumbering to the user
# (or do it). We will insert before 14, and adjust the Contents list too if present.
# ---------------------------------------------------------------------------
testing_new = """## 13. Testing and quality checks

Worker

cd worker
npm install
npm test
npm run typecheck

The Worker test suite uses Vitest and the Cloudflare Workers test pool, running against a real D1 seeded from the migrations. Tests cover D1-backed behaviour, not only mocked repository calls.

Frontend

cd frontend
npm install
npm run build
npm test

The frontend now has a test script (`npm test` runs `node --test test/*.test.js`) with format helpers, money/pct/date formatting and the extracted spot-estimate helpers covered. There is still no component test suite (Vitest + Vue Test Utils) — that remains an open item.

Build-artifact policy

`frontend/dist` is committed as a built artifact, rebuilt on each source change and verified reproducible; it is not regenerated by Cloudflare Pages at deploy time, so the committed copy is what was last built locally.

"""

insert_before = "## 14. Project layout\n"
k = s.find(insert_before)
assert k >= 0, "section 14 missing"
s = s[:k] + testing_new + s[k:]

# ---------------------------------------------------------------------------
# Optionally renumber 14..16 -> 15..17 and update Contents list.
# The review spec uses 1..19 numbering with 13=Testing. Current file uses
# 1..16 with 13=Capacity. To match the spec we renumber.
# ---------------------------------------------------------------------------
renumber = [
    ("## 14. Project layout", "## 15. Project layout"),
    ("## 15. Known limitations", "## 16. Known limitations"),
    ("## 16. Roadmap", "## 17. Roadmap"),
]
for old, new in renumber:
    if old in s:
        s = s.replace(old, new, 1)

# Update Contents list if present (### or ## Contents)
contents_old_entries = [
    "## 14. Project layout",
    "## 15. Known limitations",
    "## 16. Roadmap",
]
contents_new_entries = [
    "## 15. Project layout",
    "## 16. Known limitations",
    "## 17. Roadmap",
]
for o, n in zip(contents_old_entries, contents_new_entries):
    s = s.replace("\n" + o, "\n" + n, 1)
    s = s.replace("\n" + o + "\n", "\n" + n + "\n", 1)

# Also handle "14. Project layout" dotted entries in a Contents list if they exist
s = s.replace("14. Project layout", "15. Project layout", 1)
s = s.replace("15. Known limitations", "16. Known limitations", 1)
s = s.replace("16. Roadmap", "17. Roadmap", 1)

# Remove the stray "13. Capacity and limits" section header we are replacing.
# (Testing section was inserted before 14, so 13 Capacity is still present as 13.)
# The spec wants 13 = Testing; so rename old 13 Capacity to 13 Testing.
cap_i = s.find("## 13. Capacity and limits\n")
if cap_i >= 0:
    cap_j = s.find("\n## 14", cap_i)
    if cap_j < 0:
        cap_j = s.find("\n## 15", cap_i)
    if cap_j < 0:
        cap_j = s.find("\n## 16", cap_i)
    if cap_j < 0:
        cap_j = s.find("\n## 17", cap_i)
    if cap_j >= 0:
        s = s[:cap_i] + s[cap_j:]
    else:
        pass

# (Repeat the removal in case the earlier Contents-entry replacements reintroduced a stray header)
cap_i = s.find("## 13. Capacity and limits\n")
if cap_i >= 0:
    cap_j = s.find("\n## 14", cap_i)
    if cap_j < 0:
        cap_j = s.find("\n## 15", cap_i)
    if cap_j < 0:
        cap_j = s.find("\n## 16", cap_i)
    if cap_j < 0:
        cap_j = s.find("\n## 17", cap_i)
    if cap_j >= 0:
        s = s[:cap_i] + s[cap_j:]
    else:
        pass

# ---------------------------------------------------------------------------
# Write back, preserving original line endings.
# ---------------------------------------------------------------------------
if "\r\n" in raw:
    out = s.replace("\n", "\r\n")
else:
    out = s
io.open(README, "w", encoding="utf-8", newline="").write(out)
print("README.md rewritten.")
print("bytes:", len(out))
print("CRLF preserved:", "\r\n" in out)
