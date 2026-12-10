// WebSocket live hub using the Durable Object hibernation API.
//
// One singleton DO instance coordinates every browser that opens
// wss://goldbot-api.../api/live. The Worker forwards the HTTP upgrade to the DO
// and lets the DO own the socket; the DO then broadcasts every tick and keeps
// the latest snapshot so reconnecters can read the most recent price without
// waiting for the next poll.
//
// For truly live streaming, the hub fetches fresh data directly from the API
// on client connection, bypassing the stored DB snapshot to eliminate delay.

import type { Env } from "../env.js";
import type { Snapshot, SnapshotMetal } from "../market/snapshot.js";
import { fetchQuote } from "../providers/gold.js";
import { marketState } from "../market/calendar.js";
import { taxRates } from "../market/tax.js";
import { buildSnapshot } from "../market/snapshot.js";

// Re-export LiveSnapshot so other modules (publish, stub, tests) can import
// from one place instead of duplicating the interface.
export interface LiveSnapshot {
  captured_at: string;
  base_currency: string;
  output_currency: string;
  market_open: boolean;
  market: {
    status: string;
    closed_reason: string | null;
    next_open_at: string | null;
    closed_since: string | null;
    next_update_at: string;
  };
  feed_status: string;
  metals: Record<string, {
    usd_per_oz: number;
    inr_per_gram: number;
    inr_per_10g: number;
    updated_at: string;
    source: string;
    live: boolean;
    feed_status: string;
    tax_inr_per_gram: number;
    tax_inr_per_10g: number;
    tax_percent: number;
    open_per_10g: number | null;
  }>;
  fx: {
    USD_INR: number;
    FX_SOURCE: string;
    FX_PROVIDER: string;
    FX_OBSERVED_AT: string;
  };
}

const LIVE_STREAM_TIMEOUT_MS = 10_000;
const LIVE_STREAM_STALE_SECONDS = 60;

export class LiveHub {
  private sessions = new Map<WebSocket, true>();
  private latest: LiveSnapshot | null = null;

  constructor(
    private readonly ctx: import("@cloudflare/workers-types").DurableObjectState,
    private readonly env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("expected websocket", { status: 400 });
    }
    // Create a WebSocket pair: client (returned to browser) and server (owned by DO).
    // acceptWebSocket() registers the server end with the Durable Object for hibernation.
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);

    // Manage sessions on the server side.
    this.sessions.set(server, true);
    server.addEventListener("close", () => this.sessions.delete(server));
    server.addEventListener("error", () => this.sessions.delete(server));

    // Send the latest cached snapshot immediately if available,
    // then fetch fresh data from the API for truly live streaming.
    if (this.latest) {
      this.sendTo(server, this.latest);
    }
    this.fetchAndSendLive(server);

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  // Durable Object lifecycle methods (required for the class but not used).
  // Connections are managed in fetch() using the WebSocket Hibernation API.
  // These stub methods satisfy the DurableObject interface.
  onConnection(_ws: WebSocket): void {}
  onMessage(_event: MessageEvent): void {}
  onClose(_closeEvent: CloseEvent): void {}
  onWake(): void {}
  onHibernate(): void {}

  /** Fetch fresh quote directly from gold-api.com and send to a specific client.
   * This bypasses the stored DB snapshot for minimal latency. */
  private async fetchAndSendLive(ws: WebSocket): Promise<void> {
    try {
      // Wait for the WebSocket to be fully open before sending
      await new Promise<void>((resolve) => {
        if (ws.readyState === WebSocket.OPEN) {
          resolve();
        } else {
          ws.addEventListener("open", resolve, { once: true });
          ws.addEventListener("error", resolve, { once: true });
          ws.addEventListener("close", resolve, { once: true });
        }
      });

      const now = new Date();
      const staleSeconds = Math.max(
        Number(this.env.LIVE_STREAM_STALE_SECONDS ?? LIVE_STREAM_STALE_SECONDS),
        30
      );
      const timeoutMs = Math.max(
        Number(this.env.LIVE_STREAM_TIMEOUT_MS ?? LIVE_STREAM_TIMEOUT_MS),
        5000
      );
      console.log("live_fetch_starting", { staleSeconds, timeoutMs });
      const quote = await fetchQuote(fetch, staleSeconds, 300, timeoutMs, now);
      console.log("live_fetch_success", { gold: quote.metals.XAU.inr_10g });
      const market = marketState(now);
      const rates = taxRates(this.env);
      const snapshot = buildSnapshot(quote, {}, now, {
        holidays: [],
        intervalMinutes: 1,
        feedStatus: "LIVE",
        tax: rates,
      });
      const liveSnapshot: LiveSnapshot = liveSnapshotFromSnapshot(snapshot);
      this.latest = liveSnapshot;
      console.log("live_sending_snapshot");
      this.sendTo(ws, liveSnapshot);
      console.log("live_sent_snapshot");
    } catch (error) {
      // If fresh fetch fails, client will use the cached snapshot or retry
      console.error("live_stream_fetch_failed", (error as Error).message);
    }
  }

  /** Broadcast a snapshot to every session and keep the latest for reconnecting clients. */
  async broadcast(snapshot: Snapshot): Promise<void> {
    this.latest = snapshot as unknown as LiveSnapshot;
    const payload = JSON.stringify(this.latest);
    const encoder = new TextEncoder();
    const data = encoder.encode(payload);
    for (const ws of this.sessions.keys()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    }
  }

  private sendTo(ws: WebSocket, snapshot: LiveSnapshot): void {
    if (ws.readyState !== WebSocket.OPEN) {
      console.warn("sendTo: WebSocket not OPEN, readyState:", ws.readyState);
      return;
    }
    const payload = JSON.stringify(snapshot);
    const encoder = new TextEncoder();
    try {
      ws.send(encoder.encode(payload));
      console.log("sendTo: sent", payload.length, "bytes");
    } catch (error) {
      console.error("sendTo: send failed", (error as Error).message);
    }
  }
}

export function liveSnapshotFromSnapshot(snapshot: Snapshot): LiveSnapshot {
  const metals: Record<string, NonNullable<LiveSnapshot["metals"][string]>> = {};

  for (const [symbol, metal] of Object.entries(snapshot.metals)) {
    const m = metal as SnapshotMetal | undefined;
    if (!m) continue;
    metals[symbol] = {
      usd_per_oz: m.usd_per_oz,
      inr_per_gram: m.inr_per_gram,
      inr_per_10g: m.inr_per_10g,
      updated_at: m.updated_at,
      source: m.source,
      live: m.live,
      feed_status: m.feed_status,
      tax_inr_per_gram: m.tax_inr_per_gram,
      tax_inr_per_10g: m.tax_inr_per_10g,
      tax_percent: m.tax_percent,
      open_per_10g: m.open_per_10g ?? null,
    };
  }

  return {
    captured_at: snapshot.captured_at,
    base_currency: snapshot.base_currency,
    output_currency: snapshot.output_currency,
    market_open: snapshot.market_open,
    market: {
      status: snapshot.market.status,
      closed_reason: snapshot.market.closed_reason,
      next_open_at: snapshot.market.next_open_at,
      closed_since: snapshot.market.closed_since,
      next_update_at: snapshot.market.next_update_at,
    },
    feed_status: snapshot.feed_status,
    metals,
    fx: {
      USD_INR: snapshot.fx.USD_INR,
      FX_SOURCE: snapshot.fx.FX_SOURCE ?? "",
      FX_PROVIDER: snapshot.fx.FX_PROVIDER ?? "",
      FX_OBSERVED_AT: snapshot.fx.FX_OBSERVED_AT ?? "",
    },
  };
}
