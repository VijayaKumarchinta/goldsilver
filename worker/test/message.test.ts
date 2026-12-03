import { describe, expect, it } from "vitest";
import { formatAlertMessage, formatPriceMessage } from "../src/format/message.js";
import { messageSafe } from "../src/market/snapshot.js";
import { closedSnapshot, snapshot } from "./fixtures.js";

describe("formatPriceMessage (open market)", () => {
  it("renders the compact international-spot message", () => {
    const text = formatPriceMessage(snapshot, "periodic_update");
    const lines = text.split("\n");

    expect(lines[0]).toBe("Gold & Silver | 02 Dec, 10:40 AM IST");
    expect(lines[1]).toBe("Gold: $3,644.86/oz | ₹10,851.33/g | ₹1,08,513.28/10g");
    expect(lines[2]).toBe("Silver: $43.23/oz | ₹128.70/g | ₹1,287.03/10g");
    expect(lines[3]).toBe("USD/INR: 92.6000");
    expect(lines[4]).toBe("Spot: OPEN | Feed: LIVE");
    expect(lines[5]).toBe("Next update: 10:50 AM IST");
    expect(lines[6]).toBe(
      "Source: gold-api.com. INR = converted international spot; excludes duty, GST and premiums.",
    );
  });

  it("sends literal text with no markup or escape characters", () => {
    const text = formatPriceMessage(snapshot, "periodic_update");
    for (const char of ["\\", "*", "_", "`", "[", "]", "(", ")", "~", ">", "#"]) {
      expect(text).not.toContain(char);
    }
  });

  it("shows only the metals the subscriber selected", () => {
    const gold = formatPriceMessage(snapshot, "periodic_update", { metals: ["gold"] });
    expect(gold.startsWith("Gold | ")).toBe(true);
    expect(gold).toContain("Gold: $3,644.86/oz");
    expect(gold).not.toContain("Silver:");

    const silver = formatPriceMessage(snapshot, "periodic_update", { metals: ["silver"] });
    expect(silver.startsWith("Silver | ")).toBe(true);
    expect(silver).not.toContain("Gold:");
  });

  it("defaults an empty selection to both metals", () => {
    const text = formatPriceMessage(snapshot, "periodic_update", { metals: [] });
    expect(text).toContain("Gold:");
    expect(text).toContain("Silver:");
  });
});

describe("formatPriceMessage (closed market)", () => {
  it("shows the reason, last price and next open instead of a next update", () => {
    const text = formatPriceMessage(closedSnapshot, "market_closed");
    expect(text).toContain("Spot: CLOSED (weekend) | Last price: 10:40 AM IST");
    expect(text).toContain("Next open: Mon 07 Dec, 04:30 AM IST");
    expect(text).not.toContain("Next update");
  });

  it("labels the daily break and shows its end as the next open", () => {
    const breaking = {
      ...closedSnapshot,
      market: { ...closedSnapshot.market, status: "BREAK" as const, closed_reason: "BREAK" as const },
    };
    const text = formatPriceMessage(breaking, "market_closed");
    expect(text).toContain("Spot: BREAK (break)");
    expect(text).toContain("Next open:");
  });

  it("omits the reason when the calendar has none", () => {
    const plain = {
      ...closedSnapshot,
      market: { ...closedSnapshot.market, closed_reason: null },
    };
    expect(formatPriceMessage(plain, "market_closed")).toContain("Spot: CLOSED |");
  });
});

describe("formatAlertMessage", () => {
  it("carries the reason and the current figures as plain text", () => {
    const text = formatAlertMessage("gold shifted 2.6 standard deviations", snapshot);
    expect(text.startsWith("Gold & Silver Alert | ")).toBe(true);
    expect(text).toContain("standard deviations");
    expect(text).toContain("Gold: $3,644.86/oz");
    expect(text).toContain("Silver: $43.23/oz");
  });

  it("limits the figures to the metal that triggered the alert", () => {
    const text = formatAlertMessage("gold moved", snapshot, { symbol: "XAU" });
    expect(text).toContain("Gold: $3,644.86/oz");
    expect(text).not.toContain("Silver:");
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
