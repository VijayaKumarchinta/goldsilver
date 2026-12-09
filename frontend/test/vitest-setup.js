import { afterEach, vi } from 'vitest'

// @vue/test-utils v2 auto-unmounts components after each test, so no manual
// cleanup call is needed. We still restore mocks here.
afterEach(() => {
  vi.restoreAllMocks()
})

// Stub fetch globally for component tests that call the API.
// Pure-function tests (node --test) keep their own mocks.
export function stubFetch(responses = {}) {
  const map = new Map(Object.entries(responses))
  globalThis.fetch = vi.fn((url) => {
    const key = String(url)
    if (map.has(key)) return map.get(key)
    // Default: empty 200 for unknown paths
    if (typeof url === 'string' && url.startsWith('/api')) {
      return Promise.resolve(
        new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }
    return Promise.reject(new Error(`unmocked: ${key}`))
  })
}

// Silence console during component tests unless a test opts in.
const originalConsole = { error: console.error, warn: console.warn }
export function silenceConsole() {
  console.error = vi.fn()
  console.warn = vi.fn()
}
export function restoreConsole() {
  console.error = originalConsole.error
  console.warn = originalConsole.warn
}
