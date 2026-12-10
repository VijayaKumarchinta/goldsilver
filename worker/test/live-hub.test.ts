import { describe, it, expect } from "vitest";
import { LiveHub } from "../src/live/hub.js";
import type { Env } from "../src/env.js";
import type { Snapshot } from "../src/market/snapshot.js";
import { buildSnapshot } from "../src/market/snapshot.js";
import { type LiveSnapshot } from "../src/live/hub.js";

// Minimal WebSocket mock for LiveHub tests - only implements what we use.
class MockWebSocket {
  sentMessages: string[] = [];
  readyState = WebSocket.OPEN;

  constructor() {}

  send(data: unknown): void {
    if (typeof data === "string") {
      this.sentMessages.push(data);
    } else if (data instanceof Uint8Array) {
      // LiveHub sends Uint8Array from TextEncoder.encode()
      this.sentMessages.push(new TextDecoder().decode(data));
    } else if (data instanceof ArrayBuffer) {
      this.sentMessages.push(new TextDecoder().decode(new Uint8Array(data)));
    } else if (data instanceof Blob) {
      // Convert Blob to ArrayBuffer then decode
      data.arrayBuffer().then(buf => {
        this.sentMessages.push(new TextDecoder().decode(new Uint8Array(buf)));
      });
    } else {
      this.sentMessages.push(String(data));
    }
  }

  addEventListener(_type: string, _handler: () => void): void {}
  close(): void {}
}

// Test doubles for LiveHub constructor dependencies
// DurableObjectState has acceptWebSocket method
const mockDurableObjectState = {
  acceptWebSocket: () => {},
} as unknown as import("@cloudflare/workers-types").DurableObjectState;

const mockEnv = {
  LIVE_HUB: undefined,
  LIVE_STREAM_TIMEOUT_MS: "10000",
  LIVE_STREAM_STALE_SECONDS: "60",
} as unknown as Env;

describe("LiveHub broadcast contract", () => {
  it("broadcasts the latest snapshot to every open session", async () => {
    const hub = new LiveHub(mockDurableObjectState, mockEnv);
    const caller = new MockWebSocket();
    const another = new MockWebSocket();

    // Simulate connection behavior that happens in fetch()
    hub.sessions.set(caller as unknown as WebSocket, true);
    hub.sessions.set(another as unknown as WebSocket, true);

    // Create a test snapshot
    const snapshot = createTestSnapshot();
    await hub.broadcast(snapshot);

    expect(caller.sentMessages).toHaveLength(1);
    expect(another.sentMessages).toHaveLength(1);
    expect(JSON.parse(caller.sentMessages[0])).toEqual(
      JSON.parse(another.sentMessages[0])
    );
  });

  it("keeps the latest snapshot for later connectors", () => {
    const hub = new LiveHub(mockDurableObjectState, mockEnv);
    const early = new MockWebSocket();
    hub.sessions.set(early as unknown as WebSocket, true);

    const snapshot = createTestSnapshot();
    hub.broadcast(snapshot);

    // Simulate late connector - in fetch(), if this.latest exists, sendTo is called
    const late = new MockWebSocket();
    hub.sessions.set(late as unknown as WebSocket, true);
    // Manually trigger the sendTo for late connector (simulating what fetch() does)
    if (hub['latest']) {
      (hub as unknown as { sendTo: (ws: MockWebSocket, snapshot: LiveSnapshot) => void }).sendTo(late, hub['latest'] as LiveSnapshot);
    }

    // late connector should receive the cached snapshot
    expect(late.sentMessages).toHaveLength(1);
  });

  it("broadcasts nothing when there is no latest snapshot", () => {
    const hub = new LiveHub(mockDurableObjectState, mockEnv);
    const caller = new MockWebSocket();
    hub.sessions.set(caller as unknown as WebSocket, true);

    expect(caller.sentMessages).toHaveLength(0);
  });
});

describe("LiveHub direct API fetch for live streaming", () => {
  // Note: This test verifies the LiveHub can send snapshots to WebSocket clients.
  // In real usage, the LiveHub.fetchAndSendLive() method fetches directly
  // from gold-api.com on client connection, bypassing the DB for minimal latency.
  it("sendTo sends serialized snapshot to open WebSocket", () => {
    const hub = new LiveHub(mockDurableObjectState, mockEnv);
    const ws = new MockWebSocket();

    const snapshot = createTestSnapshot();
    // Access private sendTo via type assertion for testing
    (hub as unknown as { sendTo: (ws: MockWebSocket, snapshot: LiveSnapshot) => void }).sendTo(ws, snapshot as LiveSnapshot);

    expect(ws.sentMessages).toHaveLength(1);
    const parsed = JSON.parse(ws.sentMessages[0]);
    expect(parsed).toHaveProperty("captured_at");
    expect(parsed).toHaveProperty("metals");
    expect(parsed).toHaveProperty("fx");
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
