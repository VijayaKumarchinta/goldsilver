import { describe, expect, it } from "vitest";
import type { Env } from "../src/env.js";
import { applyTax, effectiveTaxPercent, taxRates } from "../src/market/tax.js";

describe("Indian landed price", () => {
  it("compounds 15% duty and 3% GST on the spot value", () => {
    // Spot reference from the conversion tests: 3644.86 USD/oz at 92.60.
    const gold = applyTax(3644.86, 92.6, 15, 3);
    expect(gold.tax_inr_per_gram).toBe(12853.4);
    expect(gold.tax_inr_per_10g).toBe(128533.98);
    expect(gold.tax_percent).toBe(18.45);

    const silver = applyTax(43.23, 92.6, 15, 3);
    expect(silver.tax_inr_per_gram).toBe(152.45);
    expect(silver.tax_inr_per_10g).toBe(1524.48);
  });

  it("adds duty before GST rather than summing the percentages", () => {
    expect(effectiveTaxPercent(15, 3)).toBe(18.45);
    expect(effectiveTaxPercent(6, 3)).toBe(9.18);
    expect(effectiveTaxPercent(0, 0)).toBe(0);
  });

  it("supports separate gold and silver duty rates", () => {
    const gold = applyTax(3644.86, 92.6, 15, 3);
    const silver = applyTax(3644.86, 92.6, 6, 3);
    expect(silver.tax_inr_per_gram).toBeLessThan(gold.tax_inr_per_gram);
    expect(silver.tax_percent).toBe(9.18);
  });

  it("reads configurable rates and ignores invalid values", () => {
    const configured = taxRates({
      IMPORT_DUTY_GOLD_PERCENT: "10",
      IMPORT_DUTY_SILVER_PERCENT: "12",
      GST_PERCENT: "3",
    } as unknown as Env);
    expect(configured).toEqual({
      gold_duty_percent: 10,
      silver_duty_percent: 12,
      gst_percent: 3,
    });

    const invalid = taxRates({
      IMPORT_DUTY_GOLD_PERCENT: "-5",
      IMPORT_DUTY_SILVER_PERCENT: "not-a-number",
      GST_PERCENT: "200",
    } as unknown as Env);
    expect(invalid).toEqual({
      gold_duty_percent: 15,
      silver_duty_percent: 15,
      gst_percent: 3,
    });

    expect(taxRates({} as Env)).toEqual({
      gold_duty_percent: 15,
      silver_duty_percent: 15,
      gst_percent: 3,
    });
  });
});
