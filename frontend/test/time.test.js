import test from 'node:test'
import assert from 'node:assert/strict'

import {
  formatIST,
  formatISTDateTime,
  formatISTTime,
  parseTimestamp,
} from '../src/utils/time.js'

test('timestamps are parsed from ISO, SQLite and epoch forms', () => {
  assert.equal(parseTimestamp('2026-12-03T18:30:00.000Z')?.toISOString(), '2026-12-03T18:30:00.000Z')
  // A SQLite timestamp without an offset keeps the previous interpretation:
  // the same wall-clock time the browser had been using.
  assert.equal(
    parseTimestamp('2026-12-03 18:30:00')?.getTime(),
    new Date('2026-12-03T18:30:00').getTime(),
  )
  assert.equal(parseTimestamp(Date.UTC(2026, 11, 3, 18, 30))?.toISOString(), '2026-12-03T18:30:00.000Z')
})

test('empty and malformed timestamps parse to null', () => {
  for (const raw of ['', '   ', 'not-a-date', null, undefined, Number.NaN]) {
    assert.equal(parseTimestamp(raw), null, `raw: ${String(raw)}`)
  }
})

test('formatting stays in IST across the UTC day boundary', () => {
  assert.equal(formatIST('2026-12-03T18:30:00.000Z', { day: '2-digit', month: 'short' }), '04 Dec')
  assert.equal(formatISTTime('2026-12-03T18:30:00.000Z'), '00:00')
  assert.equal(
    formatISTDateTime('2026-12-03T18:30:00.000Z'),
    '04 Dec 2026, 00:00',
  )
})

test('invalid timestamps render a dash, never Invalid Date', () => {
  assert.equal(formatIST('nope', { day: '2-digit' }), '–')
  assert.equal(formatISTTime('nope'), '–')
  assert.equal(formatISTDateTime('nope'), '–')
})
