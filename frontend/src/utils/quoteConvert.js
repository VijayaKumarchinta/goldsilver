import { effectiveTaxRate, spotBasePerGram } from './spotEstimate.js'

/**
 * Convert a quote card's snapshot into a per-karat, per-weight landed
 * breakdown that sits under the KPI card.
 *
 * The card shows a 10 g price for gold and a weight-aware price for silver.
 * This helper keeps the tax math on the same footing as the card view so the
 * "Includes duty + GST" lines are not a separate computation.
 */
// Written explicitly: a generated formula previously gave 18K a factor of
// 20/24, which disagreed with the Worker (18/24) and the calculation section.
export const KARAT_FACTORS = {
  '24K': 1,
  '22K': 22 / 24,
  '18K': 18 / 24,
}

export const SILVER_KARAT = '999'

export function karatFactor(label) {
  if (label in KARAT_FACTORS) return KARAT_FACTORS[label]
  if (label === SILVER_KARAT) return 1
  // Unknown karat: fall back to 24K-equivalent instead of throwing so a
  // partial purity payload does not break the card around it.
  return 1
}

/**
 * Per-gram rate for the visible karat without any duty / GST on top.
 */
export function karatBasePerGram(quote, fx, karat) {
  const base24K = spotBasePerGram(quote, fx)
  if (base24K == null) return null
  return base24K * karatFactor(karat)
}

/**
 * Effective tax fraction for the reading, using the snapshot's stored
 * `tax_percent` when present and the chart config's fallback otherwise.
 * This mirrors the worked-example section so the card and the section agree.
 */
export function cardTaxRate(quote, config) {
  const fallback = config?.effective_tax_percent?.gold ?? config?.effective_tax_percent?.silver ?? null
  return effectiveTaxRate(quote, fallback)
}

/**
 * A per-weight landed breakdown for the card's visible weight.
 *
 * `weight` is in grams; the card currently treats gold as a 10 g KPI and
 * silver as whatever weight the snapshot's lead figure represents.
 */
export function cardBreakdown(quote, fx, config, karat, weight = 10) {
  const perGram = karatBasePerGram(quote, fx, karat)
  if (perGram == null) return null
  const taxRate = cardTaxRate(quote, config)
  const perGramTaxed = perGram * (1 + taxRate)
  const baseW = perGram * weight
  const landW = perGramTaxed * weight
  const taxW = landW - baseW
  return { perGram, perGramTaxed, taxRate, baseW, landW, taxW }
}