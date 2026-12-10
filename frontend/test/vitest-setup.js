import { afterEach, vi } from 'vitest'

// @vue/test-utils v2 auto-unmounts components after each test, so no manual
// cleanup call is needed. We still restore mocks here.
afterEach(() => {
  vi.restoreAllMocks()
})
