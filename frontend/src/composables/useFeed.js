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
let inFlight = null
let listening = false

function connectLiveHub() {
  if (typeof window === 'undefined') return
  if (liveConnection.value) return
  
  // Derive the WebSocket URL from the current page URL.
  // The API is hosted on Workers at goldbot-api.vijayakumar-chinta15.workers.dev
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  const apiHost = 'goldbot-api.vijayakumar-chinta15.workers.dev'
  const wsUrl = `${protocol}//${apiHost}/api/live`
  
  console.log('Connecting to live hub:', wsUrl)
  
  try {
    const ws = new WebSocket(wsUrl)
    liveConnection.value = ws
    
    ws.onopen = () => {
      console.log('Live hub connected')
      error.value = null
    }
    
    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        console.log('Live hub message received:', data.captured_at)
        // The LiveHub sends LiveSnapshot directly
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
    
    ws.onerror = (error) => {
      console.error('Live hub connection error:', error)
    }
    
    ws.onclose = () => {
      console.log('Live hub connection closed')
      liveConnection.value = null
      // Reconnect after a delay, but only if the page is visible
      if (document.visibilityState !== 'hidden') {
        setTimeout(connectLiveHub, 5000)
      }
    }
  } catch (e) {
    console.error('Live hub connection failed:', e)
  }
}

function disconnectLiveHub() {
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
    error.value = friendlyError(e?.message ?? 'Price feed unavailable')
  } finally {
    if (inFlight === controller) inFlight = null
  }
}

function start() {
  if (timer) return
  // Connect to live hub first, then start polling as fallback
  connectLiveHub()
  poll()
  timer = setInterval(poll, POLL_MS)
}

function stop() {
  if (!timer) return
  clearInterval(timer)
  timer = null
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
  return { prices, error, lastSyncAt, history, refresh: poll }
}
