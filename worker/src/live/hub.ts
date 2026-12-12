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
import { num } from "../env.js";
import type { Snapshot, SnapshotMetal } from "../market/snapshot.js";
import { fetchQuote } from "../providers/gold.js";
import { taxRates } from "../market/tax.js";
import { buildSnapshot } from "../market/snapshot.js";
import { fxStaleSeconds, holidaysFor } from "../market/store.js";

// LiveSnapshot is the wire shape clients receive. publish and the tests import
// it from here so the interface has one definition.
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

    // Send the latest cached snapshot immediately if available,
    // then fetch fresh data from the API for truly live streaming.
    if (this.latest) {
      this.sendTo(server, this.latest);
    }
    // The fresh fetch is deliberately not awaited: the socket is already open
    // and the snapshot arrives as soon as the provider answers.
    void this.fetchAndSendLive(server);

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  /** Fetch a fresh quote directly from the provider and send it to one client.
   * This bypasses the stored DB snapshot for minimal latency. */
  private async fetchAndSendLive(ws: WebSocket): Promise<void> {
    if (ws.readyState !== WebSocket.OPEN) return;

    try {
      const now = new Date();
      const staleSeconds = Math.max(
        num(this.env.LIVE_STREAM_STALE_SECONDS, LIVE_STREAM_STALE_SECONDS),
        30,
      );
      const timeoutMs = Math.max(
        num(this.env.LIVE_STREAM_TIMEOUT_MS, LIVE_STREAM_TIMEOUT_MS),
        5_000,
      );
      const quote = await fetchQuote(fetch, staleSeconds, fxStaleSeconds(this.env), timeoutMs, now);
      const rates = taxRates(this.env);
      const snapshot = buildSnapshot(quote, {}, now, {
        // The live snapshot must use the same holiday calendar as the tick, or
        // it reports the market open on a day the tick knows is closed.
        holidays: holidaysFor(this.env),
        intervalMinutes: 1,
        feedStatus: "LIVE",
        tax: rates,
      });
      this.latest = liveSnapshotFromSnapshot(snapshot);
      this.sendTo(ws, this.latest);
    } catch (error) {
      // If fresh fetch fails, client will use the cached snapshot or retry
      console.error("live_stream_fetch_failed", (error as Error).message);
    }
  }

  /** Broadcast a snapshot to every live client and keep the latest for reconnectors. */
  async broadcast(snapshot: LiveSnapshot): Promise<void> {
    this.latest = snapshot;
    for (const ws of this.ctx.getWebSockets()) {
      this.sendTo(ws, snapshot);
    }
  }

  private sendTo(ws: WebSocket, snapshot: LiveSnapshot): void {
    if (ws.readyState !== WebSocket.OPEN) {
      console.warn("live_hub_socket_not_open", ws.readyState);
      return;
    }
    // Send a text frame: browsers hand binary frames to the client as a Blob,
    // and JSON.parse cannot read a Blob, so the dashboard would drop every
    // update. JSON is text, so keep it on the wire as text.
    const data = JSON.stringify(snapshot);
    try {
      ws.send(data);
    } catch (error) {
      console.error("live_hub_send_failed", (error as Error).message);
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
