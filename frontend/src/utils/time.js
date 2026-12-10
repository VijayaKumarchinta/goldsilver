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

/** Age in words, shared by the status pill, live summary and chart tooltip. */
export function formatAge(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return 'just now'
  const whole = Math.max(0, Math.round(seconds))
  if (whole < 60) return `${whole} s ago`
  const minutes = Math.floor(whole / 60)
  if (minutes < 60) return `${minutes} m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return `${Math.floor(hours / 24)} d ago`
}

/** Relative age such as "12 s ago" / "4 h ago", for chart tooltips. */
export function relativeAge(value) {
  const date = parseTimestamp(value)
  if (!date) return '–'
  return formatAge((Date.now() - date.getTime()) / 1000)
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
