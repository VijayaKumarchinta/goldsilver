// Spot-to-landed estimate, as pure functions.
//
// These were methods on App.vue and closed over component state. Taking the
// inputs explicitly lets the worked-example section live in its own component
// and keeps the arithmetic testable without mounting anything.

export const TROY_OUNCE_GRAMS = 31.1034768

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/** USD per troy ounce, converted at the snapshot's USD/INR rate. */
export function spotQuoteFx(quote, fx) {
  const usd = toNumber(quote?.usd_oz)
  const rate = toNumber(fx)
  if (usd == null || rate == null) return null
  return usd * rate
}

/** Converted price per gram before duty/GST rounding. */
export function spotBasePerGram(quote, fx) {
  const converted = spotQuoteFx(quote, fx)
  if (converted == null) return null
  return converted / TROY_OUNCE_GRAMS
}

/**
 * The compounded levy as a fraction.
 *
 * The stored `tax_percent` is authoritative because it was applied when the
 * price was captured. `fallbackPercent` (from /api/config) covers a reading
 * that predates the tax columns, so the page still reflects this deployment's
 * rates rather than a literal baked into the bundle.
 */
export function effectiveTaxRate(quote, fallbackPercent) {
  const rate = toNumber(quote?.tax_percent)
  if (rate != null && rate >= 0) return rate / 100
  const fallback = toNumber(fallbackPercent)
  return fallback != null ? fallback / 100 : 0
}

export function spotTaxedPerGram(quote, fx, fallbackPercent) {
  const base = spotBasePerGram(quote, fx)
  if (base == null) return null
  return base * (1 + effectiveTaxRate(quote, fallbackPercent))
}

export function spotTaxAmount10g(quote, fx, fallbackPercent) {
  const base = spotBasePerGram(quote, fx)
  if (base == null) return null
  return base * (1 + effectiveTaxRate(quote, fallbackPercent) - 1) * 10
}

export function spotTaxed10g(quote, fx, fallbackPercent) {
  const base = spotBasePerGram(quote, fx)
  if (base == null) return null
  return base * (1 + effectiveTaxRate(quote, fallbackPercent)) * 10
}
