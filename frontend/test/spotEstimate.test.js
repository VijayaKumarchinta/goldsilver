// The worked-example arithmetic, tested away from the component that renders it.
// These functions were extracted from App.vue, so they need their own coverage
// rather than relying on the page being mounted.

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  TROY_OUNCE_GRAMS,
  effectiveTaxRate,
  spotBasePerGram,
  spotQuoteFx,
  spotTaxAmount10g,
  spotTaxed10g,
  spotTaxedPerGram,
} from '../src/utils/spotEstimate.js'

const quote = { usd_oz: 100 }
const fx = 80

test('converts USD per ounce at the snapshot rate', () => {
  assert.equal(spotQuoteFx(quote, fx), 8000)
})

test('divides by the troy ounce in grams, not by 31 or 31.1', () => {
  assert.equal(spotBasePerGram(quote, fx), 8000 / TROY_OUNCE_GRAMS)
})

test('uses the stored tax_percent when the reading has one', () => {
  const taxed = { ...quote, tax_percent: 18.45 }
  assert.equal(effectiveTaxRate(taxed, 99), 0.1845)
})

test('falls back to the config rate only when tax_percent is missing', () => {
  assert.equal(effectiveTaxRate(quote, 18.45), 0.1845)
  // No stored rate and no config: zero, never a guessed default.
  assert.equal(effectiveTaxRate(quote, undefined), 0)
})

test('applies the levy to the base price and keeps per-10g consistent', () => {
  const taxed = { ...quote, tax_percent: 18.45 }
  const perGram = spotTaxedPerGram(taxed, fx, 18.45)
  const per10g = spotTaxed10g(taxed, fx, 18.45)
  const base = spotBasePerGram(taxed, fx)

  assert.ok(Math.abs(per10g - perGram * 10) < 1e-9)
  assert.ok(Math.abs(perGram - base * 1.1845) < 1e-9)
  // The tax component is the difference, not a separate rate.
  assert.ok(Math.abs(spotTaxAmount10g(taxed, fx, 18.45) - (per10g - base * 10)) < 1e-9)
})

test('returns null rather than NaN when the rate or price is missing', () => {
  assert.equal(spotQuoteFx(quote, null), null)
  assert.equal(spotBasePerGram({}, fx), null)
  assert.equal(spotTaxedPerGram(null, fx, 18.45), null)
  assert.equal(spotTaxed10g(quote, undefined, 18.45), null)
  assert.equal(spotTaxAmount10g(quote, undefined, 18.45), null)
})
