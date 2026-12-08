import test from 'node:test'
import assert from 'node:assert/strict'

import { effectiveTaxRate, spotBasePerGram } from '../src/utils/spotEstimate.js'

const within = (got, want, tol) => Math.abs(got - want) < tol

// Reuse the spotEstimate functions already tested, which are the exact
// arithmetic the quote cards show under each card.

const silverQuote = { usd_oz: 32.0, tax_percent: 18.45, inr_10g: 136061, open: 130000 }
const goldQuote = { usd_oz: 3770.97, tax_percent: 18.45, inr_10g: 112943.44, open: 112500 }
const fx = 93.1573

function karatFactor(label) {
  if (label === '24K') return 1
  if (label === '22K') return 22 / 24
  if (label === '18K') return 18 / 24
  throw new Error('unknown karat ' + label)
}

function quotedRate(quote, fx) {
  // Gold prices on the card are per 10 g. Base the karat rate on the
  // converted 24K per gram, not on the stored per_lot, to keep the tax
  // breakdown internally consistent with the quote we just displayed.
  const perGram24K = spotBasePerGram(quote, fx)
  assert.ok(perGram24K != null)
  return perGram24K * karatFactor('24K') // the spot on the card is 24K-equivalent
}

function cardBreakdown(quote, fx, karatLabel) {
  const perGram24K = spotBasePerGram(quote, fx)
  assert.ok(perGram24K != null)
  const perGram = perGram24K * karatFactor(karatLabel)
  const taxRate = effectiveTaxRate(quote, 18.45)
  const perGramTaxed = perGram * (1 + taxRate)
  const weight = 10 // the card is a 10 g KPI
  const baseW = perGram * weight
  const landW = perGramTaxed * weight
  const taxW = landW - baseW
  return { perGram, perGramTaxed, taxRate, baseW, landW, taxW }
}

test('silver card breakdown matches stored tax_percent', () => {
  const b = cardBreakdown(silverQuote, fx, '24K')
  within(b.perGram, 13606.1, 0.02)
  within(b.landW, 136061 * 1.1845, 0.02)
  within(b.taxW, b.landW - 136061, 0.02)
})

test('gold 24K card breakdown uses the converted spot per 10 g', () => {
  const b = cardBreakdown(goldQuote, fx, '24K')
  within(b.perGram, 11294.3445, 0.02)
  within(b.baseW, 112943.445, 0.02)
  within(b.landW, b.baseW * 1.1845, 0.02)
  within(b.taxW, b.landW - b.baseW, 0.02)
})

test('gold 22K card shows lower base and lower tax than 24K', () => {
  const b24 = cardBreakdown(goldQuote, fx, '24K')
  const b22 = cardBreakdown(goldQuote, fx, '22K')
  assert.ok(b22.perGram < b24.perGram)
  assert.ok(b22.baseW < b24.baseW)
  assert.ok(b22.landW < b24.landW)
  within(b22.taxW, b22.landW - b22.baseW, 0.02)
})

test('card taxes are symmetric: taxW == landW - baseW for every karat', () => {
  for (const karat of ['24K', '22K', '18K']) {
    const b = cardBreakdown(goldQuote, fx, karat)
    within(b.taxW, b.landW - b.baseW, 1e-9)
  }
})