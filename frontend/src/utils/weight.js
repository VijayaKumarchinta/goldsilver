// Weight is always grams. Keep the validation in one place so the card, the
// worked example and the upcoming quantity field agree on the rule.
export const MIN_WEIGHT = 0.1

export const WEIGHT_ERROR = `Enter a weight of ${MIN_WEIGHT} g or more`

/**
 * Validate a raw input value.
 *
 * Returns the parsed weight when it is usable, otherwise `value: null` and a
 * message. An empty string is invalid, not zero.
 */
export function validateWeight(raw) {
  const text = raw === null || raw === undefined ? '' : String(raw).trim()
  if (text === '') return { value: null, error: WEIGHT_ERROR }
  const value = Number(text)
  if (!Number.isFinite(value) || value < MIN_WEIGHT) {
    return { value: null, error: WEIGHT_ERROR }
  }
  return { value, error: '' }
}
