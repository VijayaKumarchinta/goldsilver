// The single place spot is converted to rupees. Both the dashboard API and the
// Telegram formatter read the stored result, so a figure can never differ
// between screens.
//
// The original service used Python `Decimal`; Workers run JavaScript numbers.
// Values pass through one half-up quantizer at the end, and only the quantized
// result is stored, so the old "quantize for display" contract is preserved
// without a float ever being rounded twice.

/** 1 troy ounce in grams, the constant used by every bullion conversion. */
export const TROY_OUNCE_GRAMS = 31.1034768;

/** Round half away from zero, the ROUND_HALF_UP the Python service used. */
export function roundHalfUp(value: number, decimals = 2): number {
  if (!Number.isFinite(value)) return NaN;
  // Shift in decimal notation first; `1.005 * 100` is 100.49999999999999 in
  // binary floating point, which would round down against half-up.
  const shifted = Number(`${value}e${decimals}`);
  if (!Number.isFinite(shifted)) return Math.round(value * 10 ** decimals) / 10 ** decimals;
  const rounded = Math.sign(shifted) * Math.floor(Math.abs(shifted) + 0.5);
  return Number(`${rounded}e-${decimals}`);
}

/** Unrounded INR per gram: USD/oz x USD/INR / grams per troy ounce. */
export function inrPerGram(usdPerOz: number, usdInr: number): number {
  return (usdPerOz * usdInr) / TROY_OUNCE_GRAMS;
}

/** Unrounded INR per 10 grams. */
export function inrPer10g(usdPerOz: number, usdInr: number): number {
  return inrPerGram(usdPerOz, usdInr) * 10;
}

export interface ConvertedMetal {
  inr_per_gram: number;
  inr_per_10g: number;
}

/**
 * Convert both metals with one FX snapshot. Callers must reject an invalid or
 * stale rate before calling; this function has no fallback by design.
 */
export function convertSpot(
  xauUsd: number,
  xagUsd: number,
  usdInr: number,
): { XAU: ConvertedMetal; XAG: ConvertedMetal } {
  if (!(usdInr > 0)) throw new Error("invalid_usd_inr");
  if (!(xauUsd > 0) || !(xagUsd > 0)) throw new Error("invalid_spot_price");

  const convert = (usdPerOz: number): ConvertedMetal => ({
    inr_per_gram: roundHalfUp(inrPerGram(usdPerOz, usdInr), 2),
    inr_per_10g: roundHalfUp(inrPer10g(usdPerOz, usdInr), 2),
  });

  return { XAU: convert(xauUsd), XAG: convert(xagUsd) };
}
