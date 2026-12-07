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
    expect(body.supported).toContain("7D");
  });

  it("still serves a supported range", async () => {
    const response = await handleRequest(
      new Request("https://example.com/api/prices/chart/7D"),
      workerEnv,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { labels: unknown[] };
    expect(Array.isArray(body.labels)).toBe(true);
  });
});

describe("S5.2 /api/calc uses the same arithmetic as the bot", () => {
  it("values a weight with purity, making and GST", async () => {
    const response = await handleRequest(
      new Request(
        "https://example.com/api/calc?price=1000&qty=10&unit=g&purity=22K&making=10&gst=3",
      ),
      workerEnv,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { metalInr: number; totalInr: number };
    // 1000 * 10 * 0.916 = 9160; making 10% = 916; GST 3% of 10076 = 302.28
    expect(body.metalInr).toBeCloseTo(9160, 2);
    expect(body.totalInr).toBeCloseTo(10378.28, 2);
  });

  it("returns 400 for an unknown unit rather than guessing grams", async () => {
    const response = await handleRequest(
      new Request("https://example.com/api/calc?price=1000&qty=1&unit=pound"),
      workerEnv,
    );
    expect(response.status).toBe(400);
  });
});
