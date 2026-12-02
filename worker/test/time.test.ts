import { describe, expect, it } from "vitest";
import {
  formatIst,
  istParts,
  marketBoundary,
  marketOpen,
  nextSlotLabel,
  slotStart,
} from "../src/time.js";

describe("marketOpen", () => {
  // 2026-12-02 is a Wednesday, 2026-12-05 a Saturday.
  const at = (iso: string) => new Date(iso);

  it("is open during the weekday session", () => {
    expect(marketOpen(at("2026-12-02T10:00:00Z"))).toBe(true);
  });

  it("is closed during the daily settlement break", () => {
    expect(marketOpen(at("2026-12-02T21:30:00Z"))).toBe(false);
  });

  it("reopens at 22:00 UTC on a weekday", () => {
    expect(marketOpen(at("2026-12-02T22:00:00Z"))).toBe(true);
  });

  it("closes for the weekend on Friday 21:00 UTC", () => {
    expect(marketOpen(at("2026-12-04T20:59:00Z"))).toBe(true);
    expect(marketOpen(at("2026-12-04T21:00:00Z"))).toBe(false);
  });

  it("stays closed all Saturday", () => {
    expect(marketOpen(at("2026-12-05T12:00:00Z"))).toBe(false);
  });

  it("reopens on Sunday 22:00 UTC", () => {
    expect(marketOpen(at("2026-12-06T21:59:00Z"))).toBe(false);
    expect(marketOpen(at("2026-12-06T22:00:00Z"))).toBe(true);
  });
});

describe("marketBoundary", () => {
  it("recognises the two boundary minutes only", () => {
    expect(marketBoundary(new Date("2026-12-02T21:00:00Z"))).toBe("close");
    expect(marketBoundary(new Date("2026-12-02T22:00:00Z"))).toBe("open");
    expect(marketBoundary(new Date("2026-12-02T21:01:00Z"))).toBeNull();
  });
});

describe("slots", () => {
  it("aligns to the cadence start", () => {
    const start = slotStart(new Date("2026-12-02T05:17:43Z"), 10);
    expect(start.toISOString()).toBe("2026-12-02T05:10:00.000Z");
  });

  it("is stable for every minute inside the same slot", () => {
    const first = slotStart(new Date("2026-12-02T05:10:00Z"), 10).toISOString();
    const last = slotStart(new Date("2026-12-02T05:19:59Z"), 10).toISOString();
    expect(first).toBe(last);
  });

  it("rounds the advertised next slot up, never down", () => {
    const label = nextSlotLabel(new Date("2026-12-02T05:10:30Z"), 10);
    expect(label).toBe("02 Dec 2026, 10:50 AM IST");
  });
});

describe("IST display", () => {
  it("formats a UTC instant on the IST clock", () => {
    expect(formatIst("2026-12-02T05:10:00.000Z")).toBe("02 Dec 2026, 10:40 AM IST");
  });

  it("reports the IST calendar date", () => {
    expect(istParts(new Date("2026-12-01T20:00:00Z")).date).toBe("2026-12-02");
  });

  it("passes an unparseable value through unchanged", () => {
    expect(formatIst("not-a-date")).toBe("not-a-date");
  });
});
