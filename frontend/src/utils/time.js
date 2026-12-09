// Timestamps arrive as ISO strings, SQLite's "YYYY-MM-DD HH:MM:SS" strings and
// epoch milliseconds. Everything the reader sees is India Standard Time, so the
// parsing and the timezone live here instead of in each component.

const IST = 'Asia/Kolkata'

export function parseTimestamp(value) {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value
  }
  const date = new Date(typeof value === 'number' ? value : String(value).replace(' ', 'T'))
  return Number.isNaN(date.getTime()) ? null : date
}

/** Format a timestamp with explicit `toLocaleString` options, in IST. */
export function formatIST(value, options = {}) {
  const date = parseTimestamp(value)
  if (!date) return '–'
  return date.toLocaleString('en-IN', { timeZone: IST, ...options })
}

/** Clock time, 24-hour by default. */
export function formatISTTime(value, options = {}) {
  const date = parseTimestamp(value)
  if (!date) return '–'
  return date.toLocaleTimeString('en-IN', {
    timeZone: IST,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...options,
  })
}

/** Date with day, month and year, plus time, 24-hour by default. */
export function formatISTDateTime(value, options = {}) {
  const date = parseTimestamp(value)
  if (!date) return '–'
  return date.toLocaleString('en-IN', {
    timeZone: IST,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...options,
  })
}
