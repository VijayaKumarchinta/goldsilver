import test from 'node:test'
import assert from 'node:assert/strict'

import {
  PRESETS,
  UNITS,
  snapQuantity,
  spokenUnit,
  unitByValue,
  validateQuantity,
} from '../src/utils/units.js'

test('common Indian measures convert to the expected grams', () => {
  assert.equal(unitByValue('g').grams, 1)
  assert.equal(unitByValue('g10').grams, 10)
  assert.equal(unitByValue('sovereign').grams, 8)
  assert.equal(unitByValue('tola').grams, 11.6638)
  assert.equal(unitByValue('troy').grams, 31.1034768)
  assert.equal(unitByValue('kg').grams, 1000)
})

test('every preset switches to its own unit', () => {
  for (const preset of PRESETS) {
    assert.ok(UNITS.some((unit) => unit.value === preset.unit), preset.label)
    assert.equal(unitByValue(preset.unit).grams * preset.quantity > 0, true)
  }
})

test('empty, zero and negative quantities share one message', () => {
  const unit = unitByValue('g')
  assert.equal(validateQuantity('', unit).error, 'Enter a weight greater than 0.')
  assert.equal(validateQuantity('0', unit).error, 'Enter a weight greater than 0.')
  assert.equal(validateQuantity('-5', unit).error, 'Enter a weight greater than 0.')
})

test('non-numeric input gets the number message', () => {
  assert.equal(validateQuantity('abc', unitByValue('g')).error, 'Enter a number.')
})

test('a quantity above the unit maximum names the limit and unit', () => {
  assert.equal(
    validateQuantity('101', unitByValue('kg')).error,
    'Maximum for this unit is 100 kg.',
  )
  assert.equal(
    validateQuantity('1000.1', unitByValue('g')).error,
    'Maximum for this unit is 1000 grams.',
  )
})

test('spoken units pluralise instead of repeating the display label', () => {
  assert.equal(spokenUnit(1, unitByValue('g')), '1 gram')
  assert.equal(spokenUnit(10, unitByValue('g')), '10 grams')
  assert.equal(spokenUnit(1000, unitByValue('g')), '1000 grams')
  assert.equal(spokenUnit(2, unitByValue('g10')), '2 × 10 grams')
  assert.equal(spokenUnit(1, unitByValue('tola')), '1 tola')
  assert.equal(spokenUnit(3, unitByValue('tola')), '3 tolas')
  assert.equal(spokenUnit(2, unitByValue('troy')), '2 troy ounces')
  assert.equal(spokenUnit(1, unitByValue('kg')), '1 kg')
})

test('a valid quantity is returned without a message', () => {
  const result = validateQuantity('2.5', unitByValue('tola'))
  assert.equal(result.value, 2.5)
  assert.equal(result.error, '')
})

test('slider values snap to the unit step', () => {
  assert.equal(snapQuantity(0.26, unitByValue('g')), 0.3)
  assert.equal(snapQuantity(1.006, unitByValue('kg')), 1.01)
})
