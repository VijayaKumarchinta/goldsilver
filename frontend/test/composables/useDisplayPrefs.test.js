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
  it('defaults to per-10g when nothing is stored', () => {
    const { unit } = useDisplayPrefs()
    expect(unit.value).toBe('g10')
  })

  it('reads the unit from sessionStorage', () => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ unit: 'g', weight: 25 }))
    const { unit } = useDisplayPrefs()
    expect(unit.value).toBe('g')
  })

  it('ignores malformed stored values and falls back to the default', () => {
    sessionStorage.setItem(SESSION_KEY, 'not-json')
    const { unit } = useDisplayPrefs()
    expect(unit.value).toBe('g10')
  })

  it('persists unit changes to sessionStorage', () => {
    const prefs = useDisplayPrefs()
    prefs.setUnit('g')
    expect(prefs.unit.value).toBe('g')
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY))).toEqual({ unit: 'g' })
  })

  it('only accepts g or g10 as unit', () => {
    const prefs = useDisplayPrefs()
    prefs.setUnit('invalid')
    expect(prefs.unit.value).toBe('g10')
  })
})
