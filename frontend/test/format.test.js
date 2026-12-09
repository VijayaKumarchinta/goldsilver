// Frontend formatters, tested with Node's built-in runner so the frontend
// needs no test framework of its own. These functions decide the strings users
// read next to a price, so a sign or a rounding mistake is a visible defect.

import test from 'node:test'
import assert from 'node:assert/strict'

import { money, pct, formatDate, formatDateTime, formatTime } from '../src/utils/format.js'

test('money uses Indian digit grouping and two decimals by default', () => {
  assert.equal(money(155000), '₹1,55,000.00')
  assert.equal(money(10851.335), '₹10,851.34')
})

test('money can drop decimals for axis-style labels', () => {
  assert.equal(money(155000, 0), '₹1,55,000')
})

test('pct marks direction with an arrow and keeps the sign out of the number', () => {
  assert.equal(pct(1.234), '▲ 1.23%')
  assert.equal(pct(-1.235), '▼ 1.24%')
  assert.equal(pct(0), '▲ 0.00%')
})

test('dates are rendered in IST regardless of the machine time zone', () => {
  // 18:30 UTC is 00:00 IST on the next day.
  assert.equal(formatDate('2026-12-03T18:30:00.000Z'), '04 Dec 2026')
})

test('date and time keep the IST day across a UTC midnight boundary', () => {
  const formatted = formatDateTime('2026-12-03T18:30:00.000Z')
  assert.match(formatted, /04 Dec 2026/)
  assert.match(formatted, /00:00/)
})

test('missing numbers render a dash, never NaN or a fabricated zero', () => {
  assert.equal(money(Number.NaN), '–')
  assert.equal(money(null), '–')
  assert.equal(money(undefined), '–')
  assert.equal(money(0), '₹0.00')
  assert.equal(pct(Number.NaN), '–')
})

test('missing timestamps render a dash instead of Invalid Date', () => {
  assert.equal(formatDate('not-a-date'), '–')
  assert.equal(formatDateTime('not-a-date'), '–')
  assert.equal(formatTime('not-a-date'), '–')
})
