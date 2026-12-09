import test from 'node:test'
import assert from 'node:assert/strict'

import {
  KARAT_FACTORS,
  SILVER_KARAT,
  cardBreakdown,
  karatBasePerGram,
  karatFactor,
} from '../src/utils/quoteConvert.js'
import { spotBasePerGram } from '../src/utils/spotEstimate.js'

const fx = 83.1234
const goldQuote = { usd_oz: 2642.12, tax_percent: 18.45, open: 7000 }
const silverQuote = { usd_oz: 31.24, tax_percent: 18.45 }

const within = (got, want, tol) => Math.abs(got - want) < tol

test('karat factors match the Worker purity table', () => {
  assert.equal(KARAT_FACTORS['24K'], 1)
  assert.equal(KARAT_FACTORS['22K'], 22 / 24)
  assert.equal(KARAT_FACTORS['18K'], 18 / 24)
  assert.equal(KARAT_FACTORS['18K'], 0.75)
  // Regression: a generated formula produced 20/24 for 18K.
  assert.notEqual(KARAT_FACTORS['18K'], 20 / 24)
})

test('silver and unknown labels fall back to the full rate', () => {
  assert.equal(karatFactor(SILVER_KARAT), 1)
  assert.equal(karatFactor('999'), 1)
  assert.equal(karatFactor('not-a-karat'), 1)
})

test('18K base is three quarters of the 24K base', () => {
  const base24 = spotBasePerGram(goldQuote, fx)
  assert.ok(base24 > 0)
  const base18 = karatBasePerGram(goldQuote, fx, '18K')
  within(base18, base24 * 0.75, 1e-9)
})

test('card breakdown scales with the entered weight', () => {
  const ten = cardBreakdown(goldQuote, fx, null, '24K', 10)
  const twentyFive = cardBreakdown(goldQuote, fx, null, '24K', 25)
  within(twentyFive.landW, ten.landW * 2.5, 1e-6)
  within(twentyFive.taxW, twentyFive.landW - twentyFive.baseW, 1e-9)
})

test('stored tax_percent wins over the config fallback', () => {
  const breakdown = cardBreakdown(
    goldQuote,
    fx,
    { effective_tax_percent: { gold: 5 } },
    '24K',
    10,
  )
  within(breakdown.taxRate, 0.1845, 1e-12)
})

test('silver breakdown uses the 999 basis without a karat factor', () => {
  const breakdown = cardBreakdown(silverQuote, fx, null, SILVER_KARAT, 10)
  within(breakdown.perGram, spotBasePerGram(silverQuote, fx), 1e-9)
})

test('a missing rate returns null instead of zero', () => {
  assert.equal(karatBasePerGram(goldQuote, null, '24K'), null)
  assert.equal(cardBreakdown(goldQuote, null, null, '24K', 10), null)
})
