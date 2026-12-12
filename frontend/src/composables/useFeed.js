import { ref, shallowRef } from 'vue'

import {
  apiBase,
  friendlyError,
  normalizeSnapshot,
} from '../api/client.js'

// The dashboard polls the REST endpoint once a minute as a fallback, and also
// connects to the Worker's WebSocket live hub for real-time updates. The hub
// fetches fresh quotes directly from gold-api.com on client connection, so the
// dashboard sees prices without the DB-stored snapshot delay.

const POLL_MS = 60_000
// The live window keeps the last readings the client actually received. It
// feeds the card sparklines and the chart's Live range without another request.
const LIVE_BUFFER = 60

const prices = shallowRef(null)
const error = ref(null)
const lastSyncAt = ref(null)
const history = shallowRef([])
const liveConnection = ref(null)

function remember(snapshot) {
  const at = snapshot?.captured_at || new Date().toISOString()
  const gold = Number(snapshot?.metals?.XAU?.inr_10g)
  const silver = Number(snapshot?.metals?.XAG?.inr_10g)
  if (!Number.isFinite(gold) && !Number.isFinite(silver)) return
  const reading = {
    at,
    gold: Number.isFinite(gold) ? gold : null,
    silver: Number.isFinite(silver) ? silver : null,
  }
  const previous = history.value[history.value.length - 1]
  // The provider refreshes on its own cadence; a poll that returns the same
  // reading must not add a duplicate point to the live window.
  history.value =
    previous && previous.at === at
      ? [...history.value.slice(0, -1), reading]
      : [...history.value, reading].slice(-LIVE_BUFFER)
}

let timer = null
let reconnectTimer = null
let inFlight = null
let listening = false
// Set while the page is hidden. Closing the socket fires onclose, and without
// this flag that handler would immediately schedule the reconnect stop() was
// meant to prevent.
let stopped = false

/**
 * The live hub is served by the same Worker as the REST API, so it is derived
 * from the configured API base instead of a hard-coded host. That keeps dev,
 * local previews and any custom deployment pointed at one place.
 */
export function liveHubUrl() {
  const base = new URL(apiBase, window.location.href)
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
  base.pathname = base.pathname.replace(/\/+$/, '')
  return `${base.origin}${base.pathname}/live`
}

function connectLiveHub() {
  if (typeof window === 'undefined' || stopped) return
  // A closed socket is not a live connection, so it must not block a reconnect.
  const current = liveConnection.value
  if (current && current.readyState !== 3) return
  liveConnection.value = null

  const wsUrl = liveHubUrl()

  try {
    const ws = new WebSocket(wsUrl)
    liveConnection.value = ws

    ws.onopen = () => {
      // The socket is up, so a pending retry is stale and must not open a
      // second socket.
      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      error.value = null
    }

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        const snapshot = normalizeSnapshot(data)
        if (snapshot) {
          prices.value = snapshot
          remember(snapshot)
          lastSyncAt.value = Date.now()
        }
      } catch (e) {
        console.error('Live hub message parse error:', e)
      }
    }

    ws.onerror = () => {
      // onclose always follows onerror, so this only logs; the reconnect is
      // scheduled there.
      console.error('Live hub connection error')
    }

    ws.onclose = () => {
      // Only clear the handle when this socket is still the current one: a
      // close for a socket we have already replaced must not null the new
      // socket. The reconnect runs from a single timer, so repeated closes
      // cannot stack retries.
      if (liveConnection.value === ws) liveConnection.value = null
      // Reconnect after a delay, but only if the page is visible and no one
      // asked to stop. While the hub is down the 60 s poll still provides
      // prices.
      if (stopped || document.visibilityState === 'hidden') return
      if (reconnectTimer) clearTimeout(reconnectTimer)
      reconnectTimer = setTimeout(connectLiveHub, 5_000)
    }
  } catch (e) {
    console.error('Live hub connection failed:', e)
  }
}

function disconnectLiveHub() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (liveConnection.value) {
    liveConnection.value.close()
    liveConnection.value = null
  }
}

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
    if (snapshot) {
      // Only use poll data if WebSocket hasn't provided fresher data recently
      if (!lastSyncAt.value || Date.now() - lastSyncAt.value > POLL_MS) {
        prices.value = snapshot
        remember(snapshot)
        lastSyncAt.value = Date.now()
      }
    }
    error.value = null
  } catch (e) {
    // An aborted poll was replaced by a newer one; it says nothing about the
    // connection, so leave the state to that poll.
    if (e?.name === 'AbortError') return
    // The poll is only a fallback. A socket that is open and delivering is the
    // authoritative feed, so a failed fallback must not blank the page out.
    if (liveConnection.value?.readyState === 1) return
    error.value = friendlyError(e?.message ?? 'Price feed unavailable')
  } finally {
    if (inFlight === controller) inFlight = null
  }
}

function start() {
  stopped = false
  if (timer) return
  // Connect to live hub first, then start polling as fallback
  connectLiveHub()
  poll()
  timer = setInterval(poll, POLL_MS)
}

function stop() {
  stopped = true
  // Always disconnect, even when the poll timer is already gone: a socket left
  // open is still a live connection.
  if (timer) {
    clearInterval(timer)
    timer = null
  }
  disconnectLiveHub()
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

// The browser knows the connection is gone before the next poll does, so the
// banner and the status pill react on the offline event instead of waiting up
// to a minute for a failed request.
function onOffline() {
  error.value = 'You are offline. Prices will resume when the connection returns.'
}

function onOnline() {
  if (stopped || typeof document === 'undefined' || document.visibilityState === 'hidden') return
  // The connection is back: drop the offline message now and re-establish the
  // live hub instead of waiting up to five seconds for the retry timer.
  error.value = null
  disconnectLiveHub()
  connectLiveHub()
  poll()
}

// Test modules are re-created between cases, so keep exactly one pair of
// recovery handlers on window rather than one pair per module instance.
const RECOVERY_HANDLERS = Symbol.for('bullion.feed.recovery')

function listenOnce() {
  if (listening || typeof document === 'undefined') return
  listening = true
  document.addEventListener('visibilitychange', onVisibilityChange)
  const previous = window[RECOVERY_HANDLERS]
  if (previous) {
    window.removeEventListener('offline', previous.offline)
    window.removeEventListener('online', previous.online)
  }
  window.addEventListener('offline', onOffline)
  window.addEventListener('online', onOnline)
  window[RECOVERY_HANDLERS] = { offline: onOffline, online: onOnline }
}

export function useFeed() {
  listenOnce()
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
    start()
  }
  return { prices, error, lastSyncAt, history, refresh: poll }
}
