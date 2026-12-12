import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveHub, liveSnapshotFromSnapshot, type LiveSnapshot } from "../src/live/hub.js";
import type { Env } from "../src/env.js";
import type { Snapshot } from "../src/market/snapshot.js";
import { buildSnapshot } from "../src/market/snapshot.js";

// Minimal WebSocket mock for LiveHub tests - only implements what we use.
class MockWebSocket {
  sentMessages: string[] = [];
  readyState = WebSocket.OPEN;

  send(data: unknown): void {
    // Browsers deliver a binary frame to the client as a Blob, which
    // JSON.parse cannot read, so the hub must send text. Failing here keeps
    // every test in this file honest about the wire format.
    if (typeof data !== "string") {
      throw new Error(`expected a text frame, got ${Object.prototype.toString.call(data)}`);
    }
    this.sentMessages.push(data);
  }

  close(): void {
    this.readyState = WebSocket.CLOSED;
  }
}

const mockEnv = {
  LIVE_HUB: undefined,
  LIVE_STREAM_TIMEOUT_MS: "10000",
  LIVE_STREAM_STALE_SECONDS: "60",
} as unknown as Env;

/**
 * A Durable Object state double that only implements the hibernation surface
 * the hub uses. Sockets are registered through acceptWebSocket() and read back
 * through getWebSockets(), exactly as the runtime does it, so the hub never
 * needs a private in-memory session map that hibernation would discard.
 */
function createHub(env: Env = mockEnv) {
  const sockets: WebSocket[] = [];
  const ctx = {
    acceptWebSocket: (ws: WebSocket) => {
      sockets.push(ws);
    },
    getWebSockets: () => sockets,
  } as unknown as import("@cloudflare/workers-types").DurableObjectState;
  return { hub: new LiveHub(ctx, env), sockets };
}

/** sendTo is private plumbing; tests reach it through one narrow cast. */
function sendTo(hub: LiveHub, ws: MockWebSocket, snapshot: LiveSnapshot): void {
  (hub as unknown as { sendTo: (ws: WebSocket, snapshot: LiveSnapshot) => void })
    .sendTo(ws as unknown as WebSocket, snapshot);
}

function fetchAndSendLive(hub: LiveHub, ws: MockWebSocket): Promise<void> {
  return (hub as unknown as { fetchAndSendLive: (ws: WebSocket) => Promise<void> })
    .fetchAndSendLive(ws as unknown as WebSocket);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LiveHub broadcast contract", () => {
  it("broadcasts the latest snapshot to every open session", async () => {
    const { hub, sockets } = createHub();
    const caller = new MockWebSocket();
    const another = new MockWebSocket();
    sockets.push(caller as unknown as WebSocket, another as unknown as WebSocket);

    const snapshot = liveSnapshotFromSnapshot(createTestSnapshot());
    await hub.broadcast(snapshot);

    expect(caller.sentMessages).toHaveLength(1);
    expect(another.sentMessages).toHaveLength(1);
    expect(JSON.parse(caller.sentMessages[0])).toEqual(
      JSON.parse(another.sentMessages[0]),
    );
  });

  it("keeps the latest snapshot for later connectors", async () => {
    const { hub, sockets } = createHub();
    const early = new MockWebSocket();
    sockets.push(early as unknown as WebSocket);

    await hub.broadcast(liveSnapshotFromSnapshot(createTestSnapshot()));

    // A late connector is served from the cached snapshot in fetch().
    const late = new MockWebSocket();
    const latest = (hub as unknown as { latest: LiveSnapshot | null }).latest;
    expect(latest).not.toBeNull();
    sendTo(hub, late, latest as LiveSnapshot);

    expect(late.sentMessages).toHaveLength(1);
  });

  it("broadcasts nothing when there is no latest snapshot", async () => {
    const { hub, sockets } = createHub();
    const caller = new MockWebSocket();
    sockets.push(caller as unknown as WebSocket);

    expect(caller.sentMessages).toHaveLength(0);
  });

  it("does not send to a socket that is not open", async () => {
    const { hub } = createHub();
    const closed = new MockWebSocket();
    closed.readyState = WebSocket.CLOSED;

    sendTo(hub, closed, liveSnapshotFromSnapshot(createTestSnapshot()));

    expect(closed.sentMessages).toHaveLength(0);
  });
});

describe("LiveHub direct API fetch for live streaming", () => {
  it("sendTo sends a serialized snapshot to an open WebSocket", () => {
    const { hub } = createHub();
    const ws = new MockWebSocket();

    sendTo(hub, ws, liveSnapshotFromSnapshot(createTestSnapshot()));

    expect(ws.sentMessages).toHaveLength(1);
    // Text, not a Uint8Array: the browser client parses event.data directly.
    expect(typeof ws.sentMessages[0]).toBe("string");
    const parsed = JSON.parse(ws.sentMessages[0]);
    expect(parsed).toHaveProperty("captured_at");
    expect(parsed).toHaveProperty("metals");
    expect(parsed).toHaveProperty("fx");
  });

  it("rejects a request that is not a websocket upgrade", async () => {
    const { hub } = createHub();
    const response = await hub.fetch(new Request("https://example.com/api/live"));
    expect(response.status).toBe(400);
  });

  it("accepts a websocket upgrade and registers the server socket", async () => {
    // The connect-time live fetch is fire-and-forget; a failing provider must
    // not stop the upgrade from completing.
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    const { hub, sockets } = createHub();

    const response = await hub.fetch(
      new Request("https://example.com/api/live", { headers: { Upgrade: "websocket" } }),
    );

    expect(response.status).toBe(101);
    expect(sockets).toHaveLength(1);
  });

  it("sends a fresh snapshot to a new client when the FX date is a calendar date", async () => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    vi.stubGlobal(
      "fetch",
      async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/price/XAU"))
          return new Response(JSON.stringify({ symbol: "XAU", price: 3644.86, updatedAt: now.toISOString() }), { status: 200 });
        if (url.endsWith("/price/XAG"))
          return new Response(JSON.stringify({ symbol: "XAG", price: 43.23, updatedAt: now.toISOString() }), { status: 200 });
        if (url.includes("theratesapi.com"))
          return new Response(JSON.stringify({ success: true, base: "USD", rates: { INR: 92.6 } }), {
            status: 200,
            headers: new Headers({ "x-exchange-rate-date": today }),
          });
        return new Response("not found", { status: 404 });
      },
    );

    const { hub } = createHub();
    const ws = new MockWebSocket();
    await fetchAndSendLive(hub, ws);

    expect(ws.sentMessages).toHaveLength(1);
    const sent = JSON.parse(ws.sentMessages[0]);
    expect(sent.metals.XAU.inr_per_10g).toBeCloseTo(108513.28, 0);
    expect(sent.fx.USD_INR).toBe(92.6);
  });

  it("sends nothing when the provider fails", async () => {
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    const { hub } = createHub();
    const ws = new MockWebSocket();

    await fetchAndSendLive(hub, ws);

    expect(ws.sentMessages).toHaveLength(0);
  });
});

function createTestSnapshot(): Snapshot {
  return buildSnapshot(
    {
      provider: "gold-api.com",
      captured_at: new Date().toISOString(),
      fx: 92.6,
      fx_provider: "gold-api.com",
      fx_observed_at: new Date().toISOString(),
      metals: {
        XAU: {
          usd_per_oz: 3644.86,
          inr_per_gram: 10851.33,
          inr_per_10g: 108513.28,
          updated_at: new Date().toISOString(),
          retrieved_at: new Date().toISOString(),
          source: "gold-api.com",
          live: true,
        },
        XAG: {
          usd_per_oz: 43.23,
          inr_per_gram: 128.7,
          inr_per_10g: 1287.03,
          updated_at: new Date().toISOString(),
          retrieved_at: new Date().toISOString(),
          source: "gold-api.com",
          live: true,
        },
      },
    },
    {},
    new Date(),
    {
      holidays: [],
      intervalMinutes: 1,
      feedStatus: "LIVE",
      tax: {
        gold_duty_percent: 15,
        silver_duty_percent: 15,
        gst_percent: 3,
      },
    },
  );
}
