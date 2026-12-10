import test from 'node:test'
import assert from 'node:assert/strict'

import { KARAT_FACTORS, SILVER_KARAT, karatFactor } from '../src/utils/quoteConvert.js'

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
