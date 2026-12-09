import test from 'node:test'
import assert from 'node:assert/strict'

import { MIN_WEIGHT, WEIGHT_ERROR, validateWeight } from '../src/utils/weight.js'

test('a usable weight is returned as a number', () => {
  assert.deepEqual(validateWeight(10), { value: 10, error: '' })
  assert.deepEqual(validateWeight('0.1'), { value: 0.1, error: '' })
  assert.deepEqual(validateWeight(' 25.5 '), { value: 25.5, error: '' })
})

test('zero, negatives, blanks and junk are rejected with a message', () => {
  for (const raw of [0, '0', -5, '', '   ', 'abc', Number.NaN, null, undefined]) {
    const result = validateWeight(raw)
    assert.equal(result.value, null, `raw: ${String(raw)}`)
    assert.equal(result.error, WEIGHT_ERROR)
  }
})

test('the minimum is inclusive and shared with the message', () => {
  assert.equal(MIN_WEIGHT, 0.1)
  assert.equal(validateWeight(MIN_WEIGHT).value, MIN_WEIGHT)
  assert.match(WEIGHT_ERROR, /0\.1 g/)
})
