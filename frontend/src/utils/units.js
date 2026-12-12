// Weight units for the calculator (§10.2). Grams are the common basis; the
// slider limits are per unit so the low end keeps useful resolution.

export const UNITS = [
  { value: 'g', label: 'gram', short: 'g', grams: 1, max: 1000, step: 0.1 },
  { value: 'g10', label: '10 grams', short: '10 g', grams: 10, max: 100, step: 0.1 },
  { value: 'tola', label: 'tola', short: 'tola', grams: 11.6638, max: 100, step: 0.1 },
  { value: 'sovereign', label: 'sovereign', short: 'sovereign', grams: 8, max: 100, step: 0.1 },
  { value: 'troy', label: 'troy ounce', short: 'troy oz', grams: 31.1034768, max: 100, step: 0.1 },
  { value: 'kg', label: 'kg', short: 'kg', grams: 1000, max: 100, step: 0.01 },
]

export function unitByValue(value) {
  return UNITS.find((unit) => unit.value === value) || UNITS[0]
}

// Unit labels are display strings ("gram", "10 grams"), so anything spoken or
// written in a sentence needs a plural-aware form: "1000 gram" is wrong.
export function spokenUnit(count, unit) {
  const label = unit.label
  if (label === '10 grams') return `${count} × 10 grams`
  if (label === 'gram') return `${count} ${count === 1 ? 'gram' : 'grams'}`
  if (label === 'tola') return `${count} ${count === 1 ? 'tola' : 'tolas'}`
  if (label === 'sovereign') return `${count} ${count === 1 ? 'sovereign' : 'sovereigns'}`
  if (label === 'troy ounce') return `${count} ${count === 1 ? 'troy ounce' : 'troy ounces'}`
  return `${count} ${label}`
}

// One-tap measures. A preset switches the unit to match its own measure rather
// than converting into the current one (§10.2).
export const PRESETS = [
  { value: 'g-1', label: '1 g', unit: 'g', quantity: 1 },
  { value: 'sovereign-1', label: '1 sovereign', unit: 'sovereign', quantity: 1 },
  { value: 'g10-1', label: '10 g', unit: 'g10', quantity: 1 },
  { value: 'tola-1', label: '1 tola', unit: 'tola', quantity: 1 },
  { value: 'troy-1', label: '1 troy oz', unit: 'troy', quantity: 1 },
  { value: 'g-100', label: '100 g', unit: 'g', quantity: 100 },
  { value: 'kg-1', label: '1 kg', unit: 'kg', quantity: 1 },
]

/**
 * Validate a quantity for the selected unit.
 * Empty, zero and negative share the same message; invalid text is separate.
 */
export function validateQuantity(raw, unit) {
  const text = raw === null || raw === undefined ? '' : String(raw).trim()
  if (text === '') return { value: null, error: 'Enter a weight greater than 0.' }
  const value = Number(text)
  if (!Number.isFinite(value)) return { value: null, error: 'Enter a number.' }
  if (value <= 0) return { value: null, error: 'Enter a weight greater than 0.' }
  if (value > unit.max) {
    return { value: null, error: `Maximum for this unit is ${spokenUnit(unit.max, unit)}.` }
  }
  return { value, error: '' }
}

/** Round a quantity to the unit's step, used to sync the slider and field. */
export function snapQuantity(value, unit) {
  const stepped = Math.round(value / unit.step) * unit.step
  return Number(stepped.toFixed(unit.step < 0.1 ? 2 : 1))
}
