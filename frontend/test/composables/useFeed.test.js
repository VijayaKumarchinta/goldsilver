import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiBase } from '../../src/api/client.js'

// useFeed is a module singleton, so each test re-imports it through the module
// cache to get a fresh instance.
const loadFeed = () => import('../../src/composables/useFeed.js')

const LIVE_PRICES = {
  captured_at: '2026-12-09T12:00:00Z',
  market_open: true,
  feed: { status: 'LIVE' },
  metals: {
    XAU: { inr_per_gram: 1000, inr_10g: 10000, live: true, feed_status: 'LIVE' },
    XAG: { inr_per_gram: 100, inr_10g: 1000, live: true, feed_status: 'LIVE' },
  },
  fx: { USD_INR: 92.6 },
}

const STALE_PRICES = {
  ...LIVE_PRICES,
  captured_at: '2026-12-09T10:00:00Z',
  metals: {
    XAU: { inr_per_gram: 500, inr_10g: 5000, live: false, feed_status: 'STALE' },
    XAG: { inr_per_gram: 50, inr_10g: 500, live: false, feed_status: 'STALE' },
  },
}

class FakeWebSocket {
  static instances = []

  constructor(url) {
    this.url = url
    this.readyState = 0
    this.sent = []
    FakeWebSocket.instances.push(this)
  }

  send(payload) {
    this.sent.push(payload)
  }

  close() {
    this.readyState = 3
    this.onclose?.({ code: 1000, reason: '' })
  }

  open() {
    this.readyState = 1
    this.onopen?.()
  }

  receive(data) {
    this.onmessage?.({ data: JSON.stringify(data) })
  }

  fail() {
    this.onerror?.(new Event('error'))
  }

  drop() {
    this.readyState = 3
    // Mirror the browser: onclose is what clears the composable's handle.
    this.onclose?.({ code: 1006, reason: '' })
  }
}

let feed

beforeEach(async () => {
  vi.resetModules()
  vi.useFakeTimers()
  vi.stubGlobal('WebSocket', FakeWebSocket)
  FakeWebSocket.instances = []
  // jsdom gives a usable document; only the visibility state is overridden.
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
  })
  globalThis.fetch = vi.fn(() =>
    Promise.resolve(new Response(JSON.stringify(STALE_PRICES), { status: 200 })),
  )

  feed = (await loadFeed()).useFeed()
  await vi.advanceTimersByTimeAsync(0)
})

afterEach(() => {
  // The composable keeps module-level timers and a socket; hiding the page
  // stops both so the next test starts from a clean slate.
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'hidden',
  })
  document.dispatchEvent(new Event('visibilitychange'))
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('useFeed live hub', () => {
  it('connects to the live hub derived from the configured API base', () => {
    expect(FakeWebSocket.instances).toHaveLength(1)
    // The hub shares the API host and path, and uses wss:// wherever the API
    // is https. This works for /api proxies and for a full Worker URL alike.
    const base = new URL(apiBase, window.location.href)
    const scheme = base.protocol === 'https:' ? 'wss:' : 'ws:'
    const expected = `${scheme}//${base.host}${base.pathname.replace(/\/+$/, '')}/live`
    expect(FakeWebSocket.instances[0].url).toBe(expected)
  })

  it('applies live hub prices and records them in the sparkline history', async () => {
    const socket = FakeWebSocket.instances[0]
    socket.open()
    socket.receive(LIVE_PRICES)

    expect(feed.prices.value.metals.XAU.inr_10g).toBe(10000)
    // The last reading is the live one; the initial poll is behind it.
    expect(feed.history.value.at(-1).gold).toBe(10000)
    expect(feed.history.value.at(-1).silver).toBe(1000)
    expect(feed.lastSyncAt.value).not.toBeNull()
  })

  it('ignores a stale poll while live data is recent', async () => {
    const socket = FakeWebSocket.instances[0]
    socket.open()
    socket.receive(LIVE_PRICES)

    // A poll one minute later still returns the older snapshot; live must win.
    await vi.advanceTimersByTimeAsync(61_000)
    expect(feed.prices.value.metals.XAU.inr_10g).toBe(10000)
  })

  it('reconnects after the live hub drops the socket', async () => {
    FakeWebSocket.instances[0].drop()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(FakeWebSocket.instances).toHaveLength(2)
  })

  it('closes the hub and stops reconnecting when the page is hidden', async () => {
    const socket = FakeWebSocket.instances[0]
    socket.open()

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    })
    document.dispatchEvent(new Event('visibilitychange'))

    // stop() closes the socket; the close handler must not reopen it.
    expect(socket.readyState).toBe(3)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  it('does not reconnect while the page is hidden', async () => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    })
    FakeWebSocket.instances[0].drop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  it('keeps a live socket authoritative when the fallback poll fails', async () => {
    const socket = FakeWebSocket.instances[0]
    socket.open()
    socket.receive(LIVE_PRICES)

    globalThis.fetch = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')))
    await feed.refresh()

    // The poll is only a fallback: its failure must not blank out live data.
    expect(feed.error.value).toBeNull()
    expect(feed.prices.value.metals.XAU.inr_10g).toBe(10000)
  })

  it('reports a failed poll when no live socket is open', async () => {
    globalThis.fetch = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')))
    await feed.refresh()
    expect(feed.error.value).toMatch(/Could not reach the price service/)
  })

  it('surfaces offline at once and reconnects when the browser comes back', async () => {
    const socket = FakeWebSocket.instances[0]
    socket.open()
    socket.receive(LIVE_PRICES)

    window.dispatchEvent(new Event('offline'))
    expect(feed.error.value).toMatch(/offline/i)

    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)

    expect(feed.error.value).toBeNull()
    // The retry timer would take five seconds; the online event is immediate.
    expect(FakeWebSocket.instances).toHaveLength(2)
    expect(feed.prices.value.metals.XAU.inr_10g).toBe(10000)
  })

  it('still polls when the live hub never connects', async () => {
    FakeWebSocket.instances[0].fail()
    await vi.advanceTimersByTimeAsync(61_000)
    // The stale poll must still be applied when live never delivered.
    expect(feed.prices.value).not.toBeNull()
  })
})
