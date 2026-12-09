import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { useDisplayPrefs, resetDisplayPrefs } from '../../src/composables/useDisplayPrefs.js'

// useDisplayPrefs reads/writes sessionStorage; clear it between tests.
const SESSION_KEY = 'bullion-display-prefs'

beforeEach(() => {
  sessionStorage.clear()
  resetDisplayPrefs()
})

afterEach(() => {
  sessionStorage.clear()
  resetDisplayPrefs()
})

describe('useDisplayPrefs', () => {
  function freshPrefs() {
    return useDisplayPrefs()
  }

  it('defaults to per-10g and weight 10 when nothing is stored', () => {
    const { unit, weight } = freshPrefs()
    expect(unit.value).toBe('g10')
    expect(weight.value).toBe(10)
  })

  it('reads unit and weight from sessionStorage on mount', () => {
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ unit: 'g', weight: 25 }),
    )
    const { unit, weight } = freshPrefs()
    expect(unit.value).toBe('g')
    expect(weight.value).toBe(25)
  })

  it('ignores malformed stored values and falls back to defaults', () => {
    sessionStorage.setItem(SESSION_KEY, 'not-json')
    const { unit, weight } = freshPrefs()
    expect(unit.value).toBe('g10')
    expect(weight.value).toBe(10)
  })

  it('persists unit changes to sessionStorage', () => {
    const prefs = freshPrefs()
    prefs.setUnit('g')
    expect(prefs.unit.value).toBe('g')
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY))).toEqual({
      unit: 'g',
      weight: 10,
    })
  })

  it('persists weight changes to sessionStorage', () => {
    const prefs = freshPrefs()
    prefs.setWeight(50)
    expect(prefs.weight.value).toBe(50)
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY))).toEqual({
      unit: 'g10',
      weight: 50,
    })
  })

  it('persists both unit and weight together', () => {
    const prefs = freshPrefs()
    prefs.setUnit('g')
    prefs.setWeight(75)
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY))).toEqual({
      unit: 'g',
      weight: 75,
    })
  })

  it('only accepts g or g10 as unit', () => {
    const prefs = freshPrefs()
    prefs.setUnit('invalid')
    expect(prefs.unit.value).toBe('g10')
  })
})
