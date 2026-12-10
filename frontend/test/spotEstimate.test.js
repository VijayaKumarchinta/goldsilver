// The effective levy is the single spot-estimate helper the UI still uses.

import test from 'node:test'
import assert from 'node:assert/strict'

import { effectiveTaxRate } from '../src/utils/spotEstimate.js'

const quote = { usd_oz: 100 }

test('uses the stored tax_percent when the reading has one', () => {
  const taxed = { ...quote, tax_percent: 18.45 }
  assert.equal(effectiveTaxRate(taxed, 99), 0.1845)
})

test('a stored zero rate is respected', () => {
  assert.equal(effectiveTaxRate({ ...quote, tax_percent: 0 }, 18.45), 0)
})

test('falls back to the config rate only when tax_percent is missing', () => {
  assert.equal(effectiveTaxRate(quote, 18.45), 0.1845)
  // No stored rate and no config: zero, never a guessed default.
  assert.equal(effectiveTaxRate(quote, undefined), 0)
})

test('missing or malformed rates never produce NaN', () => {
  assert.equal(effectiveTaxRate(null, 10), 0.1)
  assert.equal(effectiveTaxRate({ tax_percent: 'nope' }, 'nope'), 0)
})
