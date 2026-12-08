import { describe, expect, it } from "vitest";
import { nextSendLabel } from "../src/config.js";

// 2026-12-09 is a Wednesday, 2026-12-12 a Saturday (IST).
const at = (iso: string) => new Date(iso);

describe("nextSendLabel", () => {
  it("labels the evening daily slot after the morning send", () => {
    expect(nextSendLabel("daily", at("2026-12-09T08:50:00Z"))).toBe("23:00 IST");
  });

  it("moves the daily label to tomorrow morning with a weekday prefix", () => {
    expect(nextSendLabel("daily", at("2026-12-09T17:30:00Z"))).toBe("Thu 09:00 IST");
  });

  it("skips the weekend for the daily cadence", () => {
    expect(nextSendLabel("daily", at("2026-12-12T04:30:00Z"))).toBe("Mon 09:00 IST");
  });

  it("labels the next open hour for hourly", () => {
    expect(nextSendLabel("hourly", at("2026-12-09T08:50:00Z"))).toBe("15:00 IST");
  });

  it("rolls hourly over to 08:00 the next day after the window", () => {
    expect(nextSendLabel("hourly", at("2026-12-09T17:00:00Z"))).toBe("Thu 08:00 IST");
  });

  it("uses plain labels for alerts-only, paused and unknown cadences", () => {
    expect(nextSendLabel("alerts_only", at("2026-12-09T08:50:00Z"))).toBe("on the next alert");
    expect(nextSendLabel("daily", at("2026-12-09T08:50:00Z"), { paused: true })).toBe("paused");
    expect(nextSendLabel("10m", at("2026-12-09T08:50:00Z"))).toBe("");
  });
});
