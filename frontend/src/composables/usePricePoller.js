import { ref, shallowRef } from 'vue'

// Cloudflare Workers cannot host a Socket.IO server, and the price source only
// refreshes every 30 seconds, so the dashboard polls the REST endpoint once a
// minute instead. The returned shape is unchanged: `latest` is the snapshot and
// `connected` is whether the last read succeeded.

const apiBase = (import.meta.env.VITE_API_BASE || '/api').replace(/\/+$/, '')
const POLL_MS = 60_000

const latest = shallowRef(null)
const connected = ref(false)
const error = ref(null)

let timer = null

async function poll() {
  try {
    const response = await fetch(`${apiBase}/prices/latest`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    })
    if (!response.ok) {
      throw new Error(`Price feed failed (${response.status})`)
    }
    // The REST body already carries gold/silver, fx, market_open and feed, and
    // useApi's normaliser accepts it as-is.
    latest.value = await response.json()
    connected.value = true
    error.value = null
  } catch (e) {
    connected.value = false
    error.value = e?.message ?? 'Price feed unavailable'
  }
}

function start() {
  if (timer) return
  poll()
  timer = setInterval(poll, POLL_MS)
}

// A single poller for the whole app, started when the module loads — the same
// lifecycle the shared socket connection had.
start()

// Refresh immediately when the tab becomes visible again, so a backgrounded
// dashboard does not show an hour-old price.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') poll()
  })
}

export function usePricePoller() {
  return { latest, connected, error }
}
