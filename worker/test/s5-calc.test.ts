import { describe, expect, it } from "vitest";

import { calculate, GRAMS_PER_UNIT, parseQuantityArgs } from "../src/market/calc.js";

// The arithmetic is tested on its own, away from the bot and the HTTP layer:
// a wrong factor must fail here rather than in a user's message.

describe("S5.2 calculator units", () => {
  it("converts 1 kg to 1000 g and a 10 g lot to 10 g", () => {
    expect(GRAMS_PER_UNIT.kg).toBe(1000);
    expect(GRAMS_PER_UNIT["10g"]).toBe(10);
    expect(GRAMS_PER_UNIT.tola).toBeCloseTo(11.6638, 4);
    expect(GRAMS_PER_UNIT.oz).toBeCloseTo(31.1034768, 6);
  });

  it("values 10 g of 24K at the price per gram", () => {
    const result = calculate({ pricePerGram: 10000, quantity: 10, unit: "g" });
    expect(result.grams).toBe(10);
    expect(result.metalInr).toBeCloseTo(100000, 6);
    expect(result.totalInr).toBeCloseTo(100000, 6);
  });

  it("uses the hallmarked 91.6% factor for 22K, not 22/24", () => {
    const result = calculate({ pricePerGram: 10000, quantity: 1, unit: "g", purity: "22K" });
    expect(result.metalInr).toBeCloseTo(9160, 6);
    const eighteen = calculate({ pricePerGram: 10000, quantity: 1, unit: "g", purity: "18K" });
    expect(eighteen.metalInr).toBeCloseTo(7500, 6);
  });

  it("applies making charges to the metal value and GST to both", () => {
    const result = calculate({
      pricePerGram: 1000,
      quantity: 10,
      unit: "g",
      purity: "24K",
      makingPct: 10,
      gstPct: 3,
    });
    expect(result.metalInr).toBeCloseTo(10000, 6);
    expect(result.makingInr).toBeCloseTo(1000, 6);
    expect(result.gstInr).toBeCloseTo(330, 6);
    expect(result.totalInr).toBeCloseTo(11330, 6);
  });

  it("treats a missing or negative input as zero rather than producing NaN", () => {
    const result = calculate({
      pricePerGram: 1000,
      quantity: -5,
      unit: "g",
      makingPct: -2,
      gstPct: Number.NaN,
    });
    expect(result.totalInr).toBe(0);
    expect(Number.isNaN(result.totalInr)).toBe(false);
  });
});

describe("S5.2 /calc argument parsing", () => {
  it("reads a weight and an optional purity", () => {
    expect(parseQuantityArgs(["10g"])).toMatchObject({ quantity: 10, unit: "g", purity: "24K", error: null });
    expect(parseQuantityArgs(["5tola", "22k"])).toMatchObject({ quantity: 5, unit: "tola", purity: "22K" });
  });

  it("rejects a weight with no unit or an unknown purity", () => {
    expect(parseQuantityArgs(["10"])?.error).toBeTruthy();
    expect(parseQuantityArgs(["10g", "20k"])?.error).toContain("purity");
    expect(parseQuantityArgs([])?.error).toBeTruthy();
  });
});
