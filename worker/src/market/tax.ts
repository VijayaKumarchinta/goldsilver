// Indian landed price on top of converted international spot.
//
// Import duty is charged on the assessable value and GST is charged on the
// duty-paid value, so the levies compound rather than add. Both rates are
// configurable because they are policy inputs and change between budgets; the
// defaults are the rates in force from 13 May 2026 (15% import duty on gold and
// silver, 3% GST). Making charges and dealer premiums stay excluded.
//
// The result is computed once here, stored per snapshot, and only displayed by
// the dashboard and the bot.

import type { Env } from "../env.js";
import { inrPerGram, roundHalfUp } from "./convert.js";

export interface TaxRates {
  gold_duty_percent: number;
  silver_duty_percent: number;
  gst_percent: number;
}

export const DEFAULT_TAX_RATES: TaxRates = {
  gold_duty_percent: 15,
  silver_duty_percent: 15,
  gst_percent: 3,
};

function percent(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  // A negative or absurd rate would publish a wrong Indian price, so an invalid
  // setting falls back instead of being applied.
  return Number.isFinite(parsed) && parsed >= 0 && parsed < 100 ? parsed : fallback;
}

export function taxRates(env: Env): TaxRates {
  return {
    gold_duty_percent: percent(env.IMPORT_DUTY_GOLD_PERCENT, DEFAULT_TAX_RATES.gold_duty_percent),
    silver_duty_percent: percent(
      env.IMPORT_DUTY_SILVER_PERCENT,
      DEFAULT_TAX_RATES.silver_duty_percent,
    ),
    gst_percent: percent(env.GST_PERCENT, DEFAULT_TAX_RATES.gst_percent),
  };
}

export interface TaxedPrice {
  tax_inr_per_gram: number;
  tax_inr_per_10g: number;
  /** Effective compounded levy, e.g. 18.45 for 15% duty + 3% GST. */
  tax_percent: number;
}

/**
 * Apply duty then GST to the unrounded spot value, quantizing only the result
 * so the Indian price is not built from an already-rounded figure.
 */
export function applyTax(
  usdPerOz: number,
  usdInr: number,
  dutyPercent: number,
  gstPercent: number,
): TaxedPrice {
  const base = inrPerGram(usdPerOz, usdInr);
  const multiplier = (1 + dutyPercent / 100) * (1 + gstPercent / 100);
  const taxed = base * multiplier;
  return {
    tax_inr_per_gram: roundHalfUp(taxed, 2),
    tax_inr_per_10g: roundHalfUp(taxed * 10, 2),
    tax_percent: roundHalfUp((multiplier - 1) * 100, 2),
  };
}

/** Effective total levy for one metal, for labels and the API payload. */
export function effectiveTaxPercent(dutyPercent: number, gstPercent: number): number {
  return roundHalfUp(((1 + dutyPercent / 100) * (1 + gstPercent / 100) - 1) * 100, 2);
}
