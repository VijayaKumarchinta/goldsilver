import { describe, expect, it } from "vitest";
import {
  formatAlertMessage,
  formatEveningMessage,
  formatMorningMessage,
  formatPriceMessage,
  formatTargetMessage,
} from "../src/format/message.js";
import type { TodayStats } from "../src/market/bars.js";
import { closedSnapshot, snapshot } from "./fixtures.js";

describe("formatPriceMessage", () => {
  it("prints one compact line per metal and the next send", () => {
    const text = formatPriceMessage(snapshot, "periodic", { next_update: "15:00 IST" });
    expect(text).toContain("🥇 Gold");
    expect(text).toContain("🥇 Gold");
    expect(text).toContain("🥈 Silver");
    expect(text).toContain("spotted ");
    expect(text).toContain(" /10g");
    expect(text).toContain("Landed ");
    expect(text).toContain("Tax included - 15% duty + 3% GST = 18.45%");
    expect(text).toContain("10:40 IST · spot converted to INR");
    expect(text).toContain("Next update: 15:00 IST");
    // The old report is gone: no note block, no tax block, no title.
    expect(text).not.toContain("Note:");
    expect(text).not.toContain("INCL. TAX");
    expect(text).not.toContain("MARKET UPDATE");
  });

  it("shows today's move from the stored open", () => {
    const text = formatPriceMessage(snapshot, "periodic");
    // 108513.28 against an open of 108000 is +0.5%.
    expect(text).toContain("▲ 0.5% today");
  });

  it("honours the subscriber's metals and omits the next send without one", () => {
    const gold = formatPriceMessage(snapshot, "periodic", { metals: ["gold"] });
    expect(gold).toContain("Gold");
    expect(gold).not.toContain("Silver");
    expect(gold).not.toContain("Next update:");

    const silver = formatPriceMessage(snapshot, "periodic", { metals: ["silver"] });
    expect(silver).toContain("Silver");
    expect(silver).not.toContain("Gold");
  });

  it("falls back to both metals when the selection is empty or unknown", () => {
    expect(formatPriceMessage(snapshot, "periodic", { metals: [] })).toContain("Silver");
    expect(formatPriceMessage(snapshot, "periodic", { metals: ["platinum"] })).toContain("Gold");
  });
});

describe("formatMorningMessage", () => {
  it("compares with yesterday's close and names the date", () => {
    const text = formatMorningMessage(snapshot, {
      next_update: "23:00 IST",
      previous_close: { gold: 108000, silver: 1280 },
    });
    expect(text).toContain("Good morning · 2 Dec");
    expect(text).toContain("▲ 0.5% vs yesterday");
    expect(text).toContain("Next update: 23:00 IST");
  });
});

describe("formatEveningMessage", () => {
  it("prints today's close with high and low", () => {
    const stats: TodayStats = {
      bar_date: "2026-12-02",
      complete: false,
      gold: {
        open_inr_per_gram: 10800,
        high_inr_per_gram: 10860,
        low_inr_per_gram: 10790,
        close_inr_per_gram: 108513.28,
        samples: 12,
      },
      silver: {
        open_inr_per_gram: 128,
        high_inr_per_gram: 129,
        low_inr_per_gram: 127.5,
        close_inr_per_gram: 1287.03,
        samples: 12,
      },
    };
    const text = formatEveningMessage(snapshot, stats, { next_update: "Tue 09:00 IST" });
    expect(text).toContain("Today's close · 2 Dec");
    expect(text).toContain("High 1,08,600 · Low 1,07,900");
    expect(text).toContain("Next update: Tue 09:00 IST");
  });
});

describe("formatAlertMessage", () => {
  it("prints the reason and the matching metal's price", () => {
    const text = formatAlertMessage("Gold moved ▲ 1.2% in the last hour", snapshot, {
      symbol: "XAU",
      next_update: "on the next alert",
    });
    expect(text).toBe(
      "⚡ Gold moved ▲ 1.2% in the last hour\n₹1,08,513.28 /10g · 10:40 IST\nNext update: on the next alert",
    );
  });
});

describe("formatTargetMessage", () => {
  it("marks the target done and omits the next send when none is supplied", () => {
    const text = formatTargetMessage("Gold is ₹15,500.00 /10g, at or above your target.");
    expect(text).toContain("🎯 Gold is ₹15,500.00 /10g");
    expect(text).toContain("This alert is done. Set another with /alert.");
    expect(text).not.toContain("Next update:");
  });
});

describe("closed snapshot", () => {
  it("still formats a price message, without the old next-open line", () => {
    const text = formatPriceMessage(closedSnapshot, "periodic", { next_update: "Mon 09:00 IST" });
    expect(text).toContain("Next update: Mon 09:00 IST");
    expect(text).not.toContain("Next open");
  });
});
