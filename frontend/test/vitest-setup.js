import { afterEach, vi } from 'vitest'

// jsdom has no WebSocket, but Node 22+ exposes a global one, so mounting the app
// would dial the deployed Worker for real. Tests must stay offline and
// deterministic.
class TestWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3

  constructor(url) {
    this.url = url
    this.readyState = TestWebSocket.CONNECTING
  }

  send() {}

  close() {
    this.readyState = TestWebSocket.CLOSED
    this.onclose?.({ type: 'close' })
  }

  addEventListener() {}

  removeEventListener() {}
}

globalThis.WebSocket = TestWebSocket

// @vue/test-utils v2 auto-unmounts components after each test, so no manual
// cleanup call is needed. We still restore mocks here.
afterEach(() => {
  vi.restoreAllMocks()
})
