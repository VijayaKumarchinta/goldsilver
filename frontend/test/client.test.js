import test from 'node:test'
import assert from 'node:assert/strict'

import {
  friendlyError,
  isAbort,
  normalizeQuote,
  normalizeSnapshot,
  toNumber,
} from '../src/api/client.js'

test('toNumber keeps real numbers and rejects blanks and junk', () => {
  assert.equal(toNumber(0), 0)
  assert.equal(toNumber('12.5'), 12.5)
  assert.equal(toNumber(''), null)
  assert.equal(toNumber(null), null)
  assert.equal(toNumber('abc'), null)
})

test('the poller snapshot is normalised into the card shape', () => {
  const snapshot = normalizeSnapshot({
    metals: {
      XAU: { inr_gram: 7000, usd_per_oz: 2642, live: true },
      XAG: { inr_gram: 120, live: false },
    },
  })
  assert.equal(snapshot.metals.XAU.inr_per_gram, 7000)
  assert.equal(snapshot.metals.XAU.inr_10g, 70000)
  assert.equal(snapshot.metals.XAU.usd_oz, 2642)
  assert.equal(snapshot.metals.XAU.feed_status, 'LIVE')
  assert.equal(snapshot.metals.XAG.feed_status, 'STALE')
  assert.deepEqual(snapshot.fx, {})
})

test('a missing metals block falls back to the flat gold/silver keys', () => {
  const snapshot = normalizeSnapshot({ gold: { close: 70000 }, silver: { close: 120 } })
  assert.equal(snapshot.metals.XAU.inr_10g, 70000)
  assert.equal(snapshot.metals.XAG.inr_10g, 120)
})

test('an unusable body normalises to null instead of throwing', () => {
  assert.equal(normalizeSnapshot(null), null)
  assert.equal(normalizeSnapshot('nope'), null)
  assert.equal(normalizeQuote(null), null)
})

test('only AbortError counts as a superseded request', () => {
  assert.equal(isAbort({ name: 'AbortError' }), true)
  assert.equal(isAbort(new Error('AbortError')), false)
  assert.equal(isAbort(undefined), false)
})

test('transport jargon is replaced with reader-facing text', () => {
  assert.match(friendlyError('Failed to fetch'), /Could not reach the price service/)
  assert.equal(friendlyError('Purity load failed (500)'), 'Purity load failed (500)')
})
