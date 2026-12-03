import { describe, expect, it } from "vitest";
import { marketState, nextUpdateAt, parseHolidays } from "../src/market/calendar.js";

// December is EST (UTC-5); July is EDT (UTC-4).
const iso = (value: string) => new Date(value);

describe("market state", () => {
  it("is open during the New York day session", () => {
    const state = marketState(iso("2026-12-03T15:00:00Z")); // Thu 10:00 EST
    expect(state.status).toBe("OPEN");
    expect(state.next_open_at).toBeNull();
    expect(state.closed_since).toBeNull();
  });

  it("recognises the daily settlement break and its end", () => {
    const state = marketState(iso("2026-12-02T22:00:00Z")); // Wed 17:00 EST
    expect(state.status).toBe("BREAK");
    expect(state.closed_reason).toBe("BREAK");
    expect(state.next_open_at).toBe("2026-12-02T23:00:00.000Z");
    expect(state.closed_since).toBe("2026-12-02T22:00:00.000Z");
  });

  it("closes for the weekend after Friday 17:00 New York time", () => {
    const friday = marketState(iso("2026-12-04T22:00:00Z"));
    expect(friday.status).toBe("CLOSED");
    expect(friday.closed_reason).toBe("WEEKEND");
    expect(friday.next_open_at).toBe("2026-12-06T23:00:00.000Z"); // Sun 18:00 EST
    expect(friday.closed_since).toBe("2026-12-04T22:00:00.000Z");

    expect(marketState(iso("2026-12-05T12:00:00Z")).status).toBe("CLOSED"); // Saturday
    expect(marketState(iso("2026-12-06T22:59:00Z")).status).toBe("CLOSED"); // Sunday before open
    expect(marketState(iso("2026-12-06T23:00:00Z")).status).toBe("OPEN"); // Sunday open
  });

  it("tracks daylight saving automatically", () => {
    // Monday 17:00 EDT is 21:00 UTC, an hour earlier than in winter.
    const breakState = marketState(iso("2026-07-06T21:30:00Z"));
    expect(breakState.status).toBe("BREAK");
    expect(breakState.next_open_at).toBe("2026-07-06T22:00:00.000Z");
    expect(marketState(iso("2026-07-06T20:59:00Z")).status).toBe("OPEN");
  });

  it("treats a listed holiday as closed and reopens after it", () => {
    const christmas = marketState(iso("2026-12-25T15:00:00Z")); // Friday holiday
    expect(christmas.status).toBe("CLOSED");
    expect(christmas.closed_reason).toBe("HOLIDAY");
    expect(christmas.next_open_at).toBe("2026-12-27T23:00:00.000Z"); // Sun 18:00 EST
  });

  it("accepts an edited holiday list", () => {
    const holidays = parseHolidays("2026-12-03");
    expect(marketState(iso("2026-12-03T15:00:00Z"), holidays).closed_reason).toBe("HOLIDAY");
    expect(parseHolidays(undefined).length).toBeGreaterThan(0);
  });
});

describe("next update", () => {
  it("rounds up to the next interval while open", () => {
    const now = iso("2026-12-03T15:03:00Z");
    const state = marketState(now);
    expect(nextUpdateAt(now, 10, state)).toBe("2026-12-03T15:10:00.000Z");
  });

  it("moves the next check to the first slot after the next open", () => {
    const now = iso("2026-12-04T22:05:00Z"); // Friday night
    const state = marketState(now);
    expect(nextUpdateAt(now, 10, state)).toBe("2026-12-06T23:00:00.000Z");
  });

  it("keeps the same boundary during a break", () => {
    const now = iso("2026-12-02T22:07:00Z");
    const state = marketState(now);
    expect(nextUpdateAt(now, 10, state)).toBe("2026-12-02T23:00:00.000Z");
  });
});
