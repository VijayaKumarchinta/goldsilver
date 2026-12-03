import { describe, expect, it } from "vitest";
import { formatAlertMessage, formatPriceMessage } from "../src/format/message.js";
import { messageSafe } from "../src/market/snapshot.js";
import { closedSnapshot, snapshot } from "./fixtures.js";

const OPEN_MESSAGE = `GOLD & SILVER MARKET UPDATE

MARKET STATUS
International Spot: OPEN

Date: 02 Dec 2026
Time: 10:40 AM IST

INTERNATIONAL GOLD
USD/oz: $3,644.86
INR/gram: ₹10,851.33
INR/10g: ₹1,08,513.28

INTERNATIONAL SILVER
USD/oz: $43.23
INR/gram: ₹128.70
INR/10g: ₹1,287.03

CURRENCY
USD/INR: 92.6000

Next update: 10:50 AM IST

Note:
INR values represent converted
international spot equivalents.
Indian duties, GST and local premiums
are excluded.`;

describe("formatPriceMessage (open market)", () => {
  it("renders the requested block layout exactly", () => {
    const text = formatPriceMessage(snapshot, "periodic_update");
    expect(text).toBe(OPEN_MESSAGE);
    // The spot figures the message is built from, still present and untaxed.
    expect(text).toContain("USD/oz: $3,644.86");
    expect(text).toContain("INR/10g: ₹1,08,513.28");
    // The India (incl. tax) figures are deliberately absent.
    expect(text).not.toContain("₹12,853.40");
    expect(text).not.toContain("₹152.45");
    expect(text).not.toContain("₹1,28,533.98");
    expect(text).not.toContain("₹1,524.48");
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
    expect(gold).not.toContain("INTERNATIONAL SILVER");
    expect(gold).not.toContain("INR/gram: ₹152.45");

    const silver = formatPriceMessage(snapshot, "periodic_update", { metals: ["silver"] });
    expect(silver.startsWith("SILVER MARKET UPDATE\n")).toBe(true);
    expect(silver).toContain("INTERNATIONAL SILVER");
    expect(silver).not.toContain("INTERNATIONAL GOLD");
    expect(silver).not.toContain("INR/gram: ₹10,851.33");
  });

  it("prints one metal's block only, with no dangling section gaps", () => {
    const gold = formatPriceMessage(snapshot, "periodic_update", { metals: ["gold"] });
    expect(gold.match(/^INTERNATIONAL GOLD$/gm)).toHaveLength(1);
    expect(gold).not.toContain("INDIA (INCL. TAX)");
    expect(gold).not.toContain("\n\n\n");

    const silver = formatPriceMessage(snapshot, "periodic_update", { metals: ["silver"] });
    expect(silver.match(/^INTERNATIONAL SILVER$/gm)).toHaveLength(1);
    expect(silver).not.toContain("INTERNATIONAL GOLD");
    expect(silver).not.toContain("\n\n\n");
  });

  it("defaults an empty selection to both metals", () => {
    const text = formatPriceMessage(snapshot, "periodic_update", { metals: [] });
    expect(text).toContain("INTERNATIONAL GOLD");
    expect(text).toContain("INTERNATIONAL SILVER");
  });

  it("uses the full title only when both metals are shown", () => {
    expect(formatPriceMessage(snapshot, "periodic_update")).toContain("GOLD & SILVER MARKET UPDATE");
    expect(formatPriceMessage(snapshot, "periodic_update", { metals: ["gold"] })).not.toContain("&");
  });
});

describe("formatPriceMessage (closed market)", () => {
  it("shows the reason and the next open", () => {
    const text = formatPriceMessage(closedSnapshot, "market_closed");
    expect(text).toContain("International Spot: CLOSED (weekend)");
    // While closed the next scheduled check is the first one after the next open.
    expect(text).toContain("Next update: 04:30 AM IST");
    expect(text).toContain("Next open: Mon 07 Dec, 04:30 AM IST");
  });

  it("labels the daily break and shows its end as the next open", () => {
    const breaking = {
      ...closedSnapshot,
      market: { ...closedSnapshot.market, status: "BREAK" as const, closed_reason: "BREAK" as const },
    };
    const text = formatPriceMessage(breaking, "market_closed");
    expect(text).toContain("International Spot: BREAK (break)");
    expect(text).toContain("Next open: Mon 07 Dec, 04:30 AM IST");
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
    expect(text).not.toContain("INDIA (INCL. TAX)");
    expect(text).not.toContain("₹152.45");
  });

  it("hides the missing metal's figures rather than printing zero", () => {
    const silverOnly = {
      ...snapshot,
      metals: { XAG: snapshot.metals.XAG },
    };
    const text = formatAlertMessage("silver moved", silverOnly, { symbol: "XAG" });
    expect(text).toContain("SILVER MARKET UPDATE");
    expect(text).not.toContain("0.00");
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
describe("international spot report", () => {
  it("prints no India (incl. tax) block", () => {
    const text = formatPriceMessage(snapshot, "periodic_update");
    expect(text).not.toContain("INDIA (INCL. TAX)");
    expect(text).not.toContain("INCL. TAX");
    // The note must not claim the opposite of what is printed.
    expect(text).not.toMatch(/India prices include/);
    expect(text).toContain("Indian duties, GST and local premiums\nare excluded.");
  });

  it("prints no stray 'Last updated' line", () => {
    const text = formatPriceMessage(snapshot, "periodic_update");
    expect(text).not.toContain("Last updated");
    expect(text).not.toMatch(/\n\n\n/);
  });

  it("drops a metal the snapshot does not hold", () => {
    const silverOnly = { ...snapshot, metals: { XAG: snapshot.metals.XAG } };
    const text = formatPriceMessage(silverOnly, "periodic_update", { metals: ["gold", "silver"] });
    expect(text).toContain("INTERNATIONAL SILVER");
    expect(text).not.toContain("INTERNATIONAL GOLD");
    expect(text).not.toContain("0.00");
  });

  it("keeps the next open line when the market is closed", () => {
    const text = formatPriceMessage(closedSnapshot, "market_closed");
    expect(text).toContain("Next update: 04:30 AM IST");
    expect(text).toContain("Next open: Mon 07 Dec, 04:30 AM IST");
  });
});
