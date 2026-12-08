import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { handleRequest } from "../src/routes.js";
import type { Env } from "../src/env.js";

const workerEnv = env as unknown as Env;
const db = workerEnv.DB;

async function reset(): Promise<void> {
  for (const table of ["snapshots", "metal_prices", "live_quote"]) {
    await db.prepare(`DELETE FROM ${table}`).run();
  }
}

beforeEach(async () => {
  await reset();
  (workerEnv as unknown as { ADMIN_TOKEN?: string }).ADMIN_TOKEN = "secret";
});

describe("S5.3 the chart endpoint refuses an unsupported range", () => {
  it("returns 400 for an unsupported range instead of silently serving 7D", async () => {
    const response = await handleRequest(
      new Request("https://example.com/api/prices/chart/2Y"),
      workerEnv,
    );
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; supported: string[] };
    expect(body.error).toBe("unsupported_range");
    expect(body.supported).toEqual(["1D", "7D", "30D"]);
  });

  it("serves a supported range", async () => {
    for (const range of ["1D", "7D", "30D"]) {
      const response = await handleRequest(
        new Request(`https://example.com/api/prices/chart/${range}`),
        workerEnv,
      );
      expect(response.status).toBe(200);
      const body = (await response.json()) as { labels: unknown[] };
      expect(Array.isArray(body.labels)).toBe(true);
    }
  });

  it("no longer serves the duplicate unprefixed route", async () => {
    const response = await handleRequest(
      new Request("https://example.com/prices/chart/1D"),
      workerEnv,
    );
    expect(response.status).toBe(404);
  });
});

describe("S5.1 trimmed and guarded routes", () => {
  it("removes /api/calc", async () => {
    const response = await handleRequest(
      new Request("https://example.com/api/calc?price=1000&qty=1&unit=g"),
      workerEnv,
    );
    expect(response.status).toBe(404);
  });

  it("requires the admin token for the delivery log", async () => {
    const refused = await handleRequest(new Request("https://example.com/api/logs"), workerEnv);
    expect(refused.status).toBe(403);

    const allowed = await handleRequest(
      new Request("https://example.com/api/logs", { headers: { "X-Admin-Token": "secret" } }),
      workerEnv,
    );
    expect(allowed.status).toBe(200);
  });

  it("publishes three cadences and the two send hours", async () => {
    const response = await handleRequest(new Request("https://example.com/api/config"), workerEnv);
    const body = (await response.json()) as {
      cadences: Array<{ id: string }>;
      send_hours_ist: number[];
    };
    expect(body.cadences.map((entry) => entry.id)).toEqual(["daily", "hourly", "alerts_only"]);
    expect(body.send_hours_ist).toEqual([9, 23]);
  });
});
