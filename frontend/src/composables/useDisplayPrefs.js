import { ref, watch } from 'vue'

const STORAGE_KEY = 'bullion-display-prefs'

/**
 * Shared display preferences for the quote cards and the calculation section.
 * Unit and weight are the only preferences shared across the page; karat
 * selection stays card-local because each card may be on a different purity.
 *
 * Persisted in sessionStorage so a refresh keeps the user's last choice
 * without leaking across tabs (that would be localStorage).
 */

let unit = null
let weight = null
let initialized = false

function readStored() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && parsed.unit && parsed.weight != null) {
      return parsed
    }
  } catch {
    // Session storage can be blocked in private mode; fall back to defaults.
  }
  return null
}

function init() {
  if (initialized) return
  initialized = true
  const stored = readStored()
  unit = ref(stored?.unit === 'g' ? 'g' : 'g10')
  weight = ref(stored?.weight != null ? Number(stored.weight) : 10)
  watch([unit, weight], () => {
    try {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ unit: unit.value, weight: weight.value }),
      )
    } catch {
      // Defensive only; the prefs are still correct in-memory.
    }
  }, { immediate: true, flush: 'sync' })
}

function ensure() {
  if (!initialized) init()
}

export function useDisplayPrefs() {
  ensure()
  return {
    unit,
    weight,
    setUnit(value) {
      if (value === 'g' || value === 'g10') unit.value = value
    },
    setWeight(value) {
      weight.value = value
    },
  }
}

// Reset the singleton state. Only used in tests to re-initialize from
// sessionStorage between test cases.
export function resetDisplayPrefs() {
  initialized = false
  unit = null
  weight = null
}
