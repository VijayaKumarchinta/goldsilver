import { describe, expect, it } from "vitest";
import { formatAlertMessage, formatPriceMessage } from "../src/format/message.js";
import { messageSafe } from "../src/market/snapshot.js";
import { snapshot } from "./fixtures.js";

describe("formatPriceMessage", () => {
  it("includes both metals, the FX rate and the next slot", () => {
    const text = formatPriceMessage(snapshot, "periodic_update", {
      now: new Date("2026-12-02T05:12:00.000Z"),
      intervalMinutes: 10,
    });

    expect(text).toContain("Gold & Silver Update");
    expect(text).toContain("Gold 24K");
    expect(text).toContain("Silver 999");
    expect(text).toContain("USD/INR");
    expect(text).toContain("Next update at:");
    expect(text).toContain("Market state");
  });

  it("escapes MarkdownV2 reserved characters exactly once", () => {
    const text = formatPriceMessage(snapshot, "market_open");
    expect(text).toContain("Market Open");
    // MarkdownV2 only defines escaping for ASCII 1-126, so the rupee sign is
    // left alone while the decimal point is escaped.
    expect(text).toContain("₹8,200\\.50");
  });

  it("omits the next-update line for boundary messages", () => {
    const text = formatPriceMessage(snapshot, "market_close");
    expect(text).not.toContain("Next update at:");
  });

  it("refuses a snapshot without both metals", () => {
    const broken = { ...snapshot, metals: { ...snapshot.metals, XAG: undefined } };
    expect(() => formatPriceMessage(broken, "periodic_update")).toThrow("snapshot_not_formattable");
  });
});

describe("formatAlertMessage", () => {
  it("carries the reason and the current figures", () => {
    const text = formatAlertMessage("gold shifted 2.6 standard deviations", snapshot);
    expect(text).toContain("Price Alert");
    expect(text).toContain("standard deviations");
    expect(text).toContain("Gold 24K");
  });
});

describe("messageSafe", () => {
  it("accepts a complete snapshot", () => {
    expect(messageSafe(snapshot)).toBe(true);
  });

  it("rejects a zero or missing FX rate", () => {
    expect(messageSafe({ ...snapshot, fx: { USD_INR: 0 } })).toBe(false);
  });

  it("rejects a missing metal", () => {
    expect(messageSafe({ ...snapshot, metals: {} })).toBe(false);
  });
});
