# Review state: live streaming with direct API fetch

## What I verified

- Worker source is rebased to the real Cloudflare Durable Object / WebSocket hibernation
  contract in `worker/src/live/hub.ts` and `worker/src/live/publish.ts`.
- **Live streaming now fetches fresh data directly from gold-api.com** on client connection,
  bypassing the stored DB snapshot for minimal latency.
- Snapshot contract now matches the shared `worker/src/market/snapshot.ts` shape, with
  separate `LiveSnapshot` kept for the hub broadcast.
- Worker env, wrangler binding, and migration tag are in place.
- New env vars added for live stream config: `LIVE_STREAM_TIMEOUT_MS`, `LIVE_STREAM_STALE_SECONDS`.
- TypeScript compiles cleanly: `cd worker && npx tsc --noEmit --project tsconfig.json`.
- All 112 tests pass including 4 new LiveHub tests.
- Fixed duplicate early return bug in `fanOutAlerts` (tick.ts).
- Fixed MockWebSocket to properly handle Uint8Array from TextEncoder.

## Current Phase 1 shape

- `worker/src/live/hub.ts`: singleton DO, accepts WebSocket upgrade, keeps latest snapshot,
  broadcasts on tick.
  - **New**: `fetchAndSendLive()` method fetches fresh quote directly from gold-api.com
    when a client connects, sending it immediately without DB delay.
  - Uses configurable `LIVE_STREAM_TIMEOUT_MS` and `LIVE_STREAM_STALE_SECONDS` env vars.
  - Falls back gracefully if API fetch fails (client uses cached snapshot or retries).
- `worker/src/live/publish.ts`: broadcasts tick snapshots to the hub; hub handles direct
  API fetch on client connection.
- `worker/src/index.ts`: publishes after each tick; REST fallback remains.

## Verified behavior

- **Live streaming is now truly live**: When a WebSocket client connects, the LiveHub
  immediately fetches the latest quote from gold-api.com and sends it to the client.
  This eliminates the delay from reading stored DB snapshots.
- **Cached fallback**: If a client connects while a previous snapshot is cached, it sends
  that first, then fetches fresh data.
- **Graceful degradation**: If the API fetch fails, the client can still use the cached
  snapshot or retry the connection.

## Next safe step

- Tests pass locally; ready for deploy.
- Monitor live streaming latency in production.
- Consider adding periodic refresh (e.g., every 30 seconds) for connected clients
  to keep prices fresh without reconnection.

## Frontend visual review

- Earlier visual review was completed and then cleaned up; the temporary review harness and
  screenshots were removed.
- The dashboard design problem was documented as a separate polished plan; that is a
  frontend milestone, not part of the worker WebSocket change.
