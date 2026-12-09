import { ref, shallowRef } from 'vue'

import {
  apiBase,
  friendlyError,
  normalizeSnapshot,
} from '../api/client.js'

// Cloudflare Workers cannot host a Socket.IO server, and the price source only
// refreshes every 30 seconds, so the dashboard polls the REST endpoint once a
// minute instead.
//
// This module owns the latest snapshot for the whole app. Components read it
// through useFeed(); only one poll exists no matter how many callers mount.

const POLL_MS = 60_000

const prices = shallowRef(null)
const connected = ref(false)
const error = ref(null)

let timer = null
let inFlight = null
let listening = false

async function poll() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  // One poll at a time, and a newer poll cancels an older one: a slow response
  // must not land after a newer one and roll the displayed price backwards.
  inFlight?.abort()
  const controller = new AbortController()
  inFlight = controller
  try {
    const response = await fetch(`${apiBase}/prices/latest`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
    if (!response.ok) {
      throw new Error(`Price feed failed (${response.status})`)
    }
    const snapshot = normalizeSnapshot(await response.json())
    if (snapshot) prices.value = snapshot
    connected.value = true
    error.value = null
  } catch (e) {
    // An aborted poll was replaced by a newer one; it says nothing about the
    // connection, so leave the state to that poll.
    if (e?.name === 'AbortError') return
    connected.value = false
    error.value = friendlyError(e?.message ?? 'Price feed unavailable')
  } finally {
    if (inFlight === controller) inFlight = null
  }
}

function start() {
  if (timer) return
  poll()
  timer = setInterval(poll, POLL_MS)
}

function stop() {
  if (!timer) return
  clearInterval(timer)
  timer = null
}

// Background tabs do not need a minute-by-minute price. Stopping the timer on
// hide and polling once on return keeps the page current without spending
// requests while nobody is looking.
function onVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    stop()
  } else {
    start()
  }
}

function listenOnce() {
  if (listening || typeof document === 'undefined') return
  listening = true
  document.addEventListener('visibilitychange', onVisibilityChange)
}

export function useFeed() {
  listenOnce()
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
    start()
  }
  return { prices, connected, error, refresh: poll }
}
