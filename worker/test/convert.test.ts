import { describe, expect, it } from "vitest";
import {
  TROY_OUNCE_GRAMS,
  convertSpot,
  inrPer10g,
  inrPerGram,
  roundHalfUp,
} from "../src/market/convert.js";

describe("spot conversion", () => {
  it("matches the worked example from the migration spec", () => {
    // XAU/USD 3,644.86, XAG/USD 43.23, USD/INR 92.60.
    // Decimal reference: gold 10851.32823479; silver 128.70258928.
    const result = convertSpot(3644.86, 43.23, 92.6);
    expect(result.XAU.inr_per_gram).toBe(10851.33);
    expect(result.XAU.inr_per_10g).toBe(108513.28);
    expect(result.XAG.inr_per_gram).toBe(128.7);
    expect(result.XAG.inr_per_10g).toBe(1287.03);
  });

  it("converts a second set of inputs", () => {
    // XAU 4000.00, XAG 50.00, USD/INR 92.60 (Decimal reference 11908.6365
    // and 148.8579 per gram).
    const result = convertSpot(4000, 50, 92.6);
    expect(inrPerGram(4000, 92.6)).toBeCloseTo(11908.6365, 3);
    expect(result.XAU.inr_per_gram).toBe(11908.64);
    expect(result.XAU.inr_per_10g).toBe(119086.37);
    expect(result.XAG.inr_per_gram).toBe(148.86);
    expect(result.XAG.inr_per_10g).toBe(1488.58);
  });

  it("scales both metals with the same FX snapshot", () => {
    const oneRate = convertSpot(3644.86, 43.23, 92.6);
    const doubled = convertSpot(3644.86, 43.23, 185.2);
    expect(doubled.XAU.inr_per_gram).toBe(roundHalfUp(inrPerGram(3644.86, 92.6) * 2, 2));
    expect(doubled.XAG.inr_per_gram).toBe(roundHalfUp(inrPerGram(43.23, 92.6) * 2, 2));
    expect(doubled.XAG.inr_per_gram).toBe(257.41);
    expect(oneRate.XAU.inr_per_gram).toBe(10851.33);
  });

  it("quantizes half up at two decimals", () => {
    expect(roundHalfUp(1.005)).toBe(1.01);
    expect(roundHalfUp(2.675)).toBe(2.68);
    expect(roundHalfUp(-1.005)).toBe(-1.01);
  });

  it("refuses to convert without a usable rate", () => {
    expect(() => convertSpot(3600, 43, 0)).toThrow("invalid_usd_inr");
    expect(() => convertSpot(0, 43, 92.6)).toThrow("invalid_spot_price");
  });

  it("uses the troy ounce constant, not a rounded ounce", () => {
    expect(TROY_OUNCE_GRAMS).toBe(31.1034768);
    expect(inrPer10g(1, 31.1034768)).toBeCloseTo(10, 10);
  });
});
