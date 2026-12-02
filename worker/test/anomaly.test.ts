import { describe, expect, it } from "vitest";
import { zScore } from "../src/market/anomaly.js";
import { retryDelay } from "../src/queue/jobs.js";

describe("zScore", () => {
  it("needs at least ten readings", () => {
    expect(zScore(100, [100, 101, 99])).toBe(0);
  });

  it("returns zero when the window has no variance", () => {
    expect(zScore(100, Array(12).fill(100))).toBe(0);
  });

  it("is positive for a reading above the window", () => {
    const history = Array.from({ length: 40 }, (_, i) => 100 + (i % 5) * 0.1);
    expect(zScore(110, history)).toBeGreaterThan(2.5);
  });

  it("is symmetric around the mean", () => {
    const history = Array.from({ length: 40 }, (_, i) => 100 + (i % 5) * 0.1);
    expect(zScore(90, history)).toBeLessThan(-2.5);
  });
});

describe("retryDelay", () => {
  it("backs off 30s, 120s then 480s", () => {
    expect(retryDelay(1)).toBe(30);
    expect(retryDelay(2)).toBe(120);
    expect(retryDelay(3)).toBe(480);
  });

  it("honours Telegram's retry_after inside sane bounds", () => {
    expect(retryDelay(1, 12)).toBe(12);
    expect(retryDelay(1, 0)).toBe(5);
    expect(retryDelay(1, 99_999)).toBe(3600);
  });
});
