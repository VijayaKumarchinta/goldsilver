import { describe, expect, it } from "vitest";
import { formatAlertMessage, formatPriceMessage } from "../src/format/message.js";
import { messageSafe } from "../src/market/snapshot.js";
import { closedSnapshot, snapshot } from "./fixtures.js";

const OPEN_MESSAGE = `GOLD & SILVER MARKET UPDATE
Date: 02 Dec 2026
Time: 10:40 AM IST

INTERNATIONAL GOLD
USD/oz: $3,644.86
INR/gram: ₹10,851.33
INR/10g: ₹1,08,513.28

INDIA (INCL. TAX)
INR/gram: ₹12,853.40
INR/10g: ₹1,28,533.98

INTERNATIONAL SILVER
USD/oz: $43.23
INR/gram: ₹128.70
INR/10g: ₹1,287.03

INDIA (INCL. TAX)
INR/gram: ₹152.45
INR/10g: ₹1,524.48

CURRENCY
USD/INR: 92.6000

MARKET STATUS
International Spot: OPEN
Gold Feed: LIVE
Silver Feed: LIVE

Last updated: 10:40 AM IST

Note:
INR values are converted
international spot equivalents.
Indian duties, GST and local premiums
are excluded.`;

describe("formatPriceMessage (open market)", () => {
  it("renders the requested block layout exactly", () => {
    const text = formatPriceMessage(snapshot, "periodic_update");
    expect(text).toBe(OPEN_MESSAGE);
    expect(text).toContain("INR/gram: ₹12,853.40");
    expect(text).toContain("INR/10g: ₹1,28,533.98");
    expect(text).toContain("INR/gram: ₹152.45");
    expect(text).toContain("INR/10g: ₹1,524.48");
    expect(text).toContain("Indian duties, GST and local premiums are excluded.");
  });

  it("sends literal text with no markup or escape characters", () => {
    const text = formatPriceMessage(snapshot, "periodic_update");
    // Parentheses are literal plain text now; these characters would mean an
    // escape or markup leaked into the body.
    for (const char of ["\\", "*", "_", "`", "[", "]", "~", ">", "<"]) {
      expect(text).not.toContain(char);
    }
  });

  it("shows only the metals the subscriber selected", () => {
    const gold = formatPriceMessage(snapshot, "periodic_update", { metals: ["gold"] });
    expect(gold.startsWith("GOLD MARKET UPDATE\n")).toBe(true);
    expect(gold).toContain("INTERNATIONAL GOLD");
    expect(gold).toContain("Gold Feed: LIVE");
    expect(gold).not.toContain("SILVER");
    expect(gold).not.toContain("Silver Feed");

    const silver = formatPriceMessage(snapshot, "periodic_update", { metals: ["silver"] });
    expect(silver.startsWith("SILVER MARKET UPDATE\n")).toBe(true);
    expect(silver).toContain("INTERNATIONAL SILVER");
    expect(silver).toContain("Silver Feed: LIVE");
    expect(silver).not.toContain("INTERNATIONAL GOLD");
    expect(silver).not.toContain("Gold Feed");
  });

  it("defaults an empty selection to both metals", () => {
    const text = formatPriceMessage(snapshot, "periodic_update", { metals: [] });
    expect(text).toContain("INTERNATIONAL GOLD");
    expect(text).toContain("INTERNATIONAL SILVER");
  });
});

describe("formatPriceMessage (closed market)", () => {
  it("shows the reason and the next open", () => {
    const text = formatPriceMessage(closedSnapshot, "market_closed");
    expect(text).toContain("International Spot: CLOSED (weekend)");
    expect(text).toContain("Next open: Mon 07 Dec, 04:30 AM IST");
    expect(text).not.toContain("Next update");
  });

  it("labels the daily break and shows its end as the next open", () => {
    const breaking = {
      ...closedSnapshot,
      market: { ...closedSnapshot.market, status: "BREAK" as const, closed_reason: "BREAK" as const },
    };
    const text = formatPriceMessage(breaking, "market_closed");
    expect(text).toContain("International Spot: BREAK (break)");
    expect(text).toContain("Next open:");
  });

  it("omits the reason when the calendar has none", () => {
    const plain = {
      ...closedSnapshot,
      market: { ...closedSnapshot.market, closed_reason: null },
    };
    expect(formatPriceMessage(plain, "market_closed")).toContain("International Spot: CLOSED\n");
  });
});

describe("formatAlertMessage", () => {
  it("carries the reason and the current figures as plain text", () => {
    const text = formatAlertMessage("gold shifted 2.6 standard deviations", snapshot);
    expect(text.startsWith("GOLD & SILVER MARKET UPDATE\n")).toBe(true);
    expect(text).toContain("standard deviations");
    expect(text).toContain("USD/oz: $3,644.86");
    expect(text).toContain("USD/oz: $43.23");
  });

  it("limits the figures to the metal that triggered the alert", () => {
    const text = formatAlertMessage("gold moved", snapshot, { symbol: "XAU" });
    expect(text.startsWith("GOLD MARKET UPDATE\n")).toBe(true);
    expect(text).toContain("USD/oz: $3,644.86");
    expect(text).not.toContain("INTERNATIONAL SILVER");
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
