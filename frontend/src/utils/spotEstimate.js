// The effective levy for a reading, as a fraction.
//
// The stored `tax_percent` is authoritative because it was applied when the
// price was captured. `fallbackPercent` (from /api/config) covers a reading
// that predates the tax columns, so the page still reflects this deployment's
// rates rather than a literal baked into the bundle.

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function effectiveTaxRate(quote, fallbackPercent) {
  const rate = toNumber(quote?.tax_percent)
  if (rate != null && rate >= 0) return rate / 100
  const fallback = toNumber(fallbackPercent)
  return fallback != null ? fallback / 100 : 0
}
