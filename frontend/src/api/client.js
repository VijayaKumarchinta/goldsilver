// One place that knows how to talk to the Worker API and how to normalise
// its payloads. Composables own state; this module owns transport and shape.

const env = import.meta.env || {}
export const apiBase = (env.VITE_API_BASE || '/api').replace(/\/+$/, '')

export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

// The REST endpoint reports `gold`/`silver` with a per-10g close, while the
// poller's `/prices/latest` body reports `metals.XAU`/`metals.XAG` with a
// per-gram rate. Normalise both into the single quote shape the page renders.
export function normalizeQuote(quote) {
  if (!quote) return null
  const perGram = toNumber(quote.inr_per_gram) ?? toNumber(quote.inr_gram)
  const per10g = toNumber(quote.inr_10g)
    ?? toNumber(quote.inr_per_10g)
    ?? toNumber(quote.close)
    ?? (perGram === null ? null : perGram * 10)
  return {
    ...quote,
    inr_per_gram: perGram,
    inr_10g: per10g,
    inr_tax_gram: toNumber(quote.tax_inr_per_gram) ?? toNumber(quote.inr_tax_gram),
    inr_tax_10g: toNumber(quote.tax_inr_per_10g) ?? toNumber(quote.inr_tax_10g),
    tax_percent: toNumber(quote.tax_percent),
    usd_oz: toNumber(quote.usd_oz) ?? toNumber(quote.usd_per_oz),
    close: per10g,
    open: toNumber(quote.open) ?? toNumber(quote.open_per_10g),
    feed_status: quote.feed_status || (quote.live ? 'LIVE' : 'STALE'),
    live: Boolean(quote.live),
  }
}

export function normalizeSnapshot(data) {
  if (!data || typeof data !== 'object') return null
  const metals = data.metals && typeof data.metals === 'object'
    ? data.metals
    : { XAU: data.gold, XAG: data.silver }
  return {
    ...data,
    metals: {
      XAU: normalizeQuote(metals.XAU),
      XAG: normalizeQuote(metals.XAG),
    },
    fx: data.fx || {},
    market: data.market || null,
    feed: data.feed || { status: data.feed_status || (data.live ? 'LIVE' : 'STALE') },
  }
}

export async function getJson(path, label, signal) {
  const response = await fetch(apiBase + path, signal ? { signal } : undefined)
  if (!response.ok) {
    throw new Error(`${label} failed (${response.status})`)
  }
  return response.json()
}

// A superseded request is not a failure: it is the intended outcome of starting
// a newer one.
export function isAbort(error) {
  return error?.name === 'AbortError'
}

// A browser network failure says only "Failed to fetch", which tells a reader
// nothing. Keep server-provided messages, replace transport jargon.
export function friendlyError(message) {
  // Match only the whole transport message: a server message such as
  // "Purity load failed (500)" also contains "load failed".
  const text = String(message ?? '').trim()
  if (/^(failed to fetch|load failed|networkerror\b.*)$/i.test(text)) {
    return 'Could not reach the price service. Check the connection and try again.'
  }
  return message
}
