import { ref, watch } from 'vue'

const STORAGE_KEY = 'bullion-display-prefs'

/**
 * The one display preference shared across the page: the price unit used by
 * the quote cards. Weight now belongs to the calculator's local state, and
 * karat selection stays card-local because each card may show a different
 * purity.
 *
 * Persisted in sessionStorage so a refresh keeps the user's last choice
 * without leaking across tabs (that would be localStorage).
 */

let unit = null
let initialized = false

function readStored() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    // Older entries also stored a weight; only the unit is read now.
    const parsed = JSON.parse(raw)
    return parsed?.unit === 'g' || parsed?.unit === 'g10' ? parsed.unit : null
  } catch {
    // Session storage can be blocked in private mode; fall back to defaults.
  }
  return null
}

function init() {
  if (initialized) return
  initialized = true
  unit = ref(readStored() === 'g' ? 'g' : 'g10')
  watch(
    unit,
    () => {
      try {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ unit: unit.value }))
      } catch {
        // Defensive only; the preference is still correct in-memory.
      }
    },
    { immediate: true, flush: 'sync' },
  )
}

export function useDisplayPrefs() {
  if (!initialized) init()
  return {
    unit,
    setUnit(value) {
      if (value === 'g' || value === 'g10') unit.value = value
    },
  }
}

// Reset the singleton state. Only used in tests to re-initialize from
// sessionStorage between test cases.
export function resetDisplayPrefs() {
  initialized = false
  unit = null
}
