import { describe, it, expect, vi, beforeEach, waitFor } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import App from '../../src/App.vue'

// Minimal fake payloads that satisfy the composables' expectations.
const FAKE_PRICES = {
  captured_at: '2026-12-09T12:00:00Z',
  feed: { stale: false },
  market_open: true,
  metals: {
    XAU: { source: 'gold-api.com', inr_per_gram: 420, inr_10g: 4200, tax_percent: 0 },
    XAG: { source: 'gold-api.com', inr_per_gram: 0.65, inr_10g: 6.5, tax_percent: 0 },
  },
  fx: { USD_INR: 83.5 },
}

const FAKE_CHART = {
  labels: ['2026-12-08T12:00:00Z', '2026-12-09T12:00:00Z'],
  gold: [4180, 4200],
  silver: [0.64, 0.65],
  note: 'test note',
}

const FAKE_PURITY = { purity: ['24K', '22K', '18K'] }
const FAKE_CONFIG = { effective_tax_percent: { gold: 15 } }
const FAKE_TODAY = { gold: { high: 4210, low: 4190 }, silver: { high: 0.66, low: 0.64 } }

function mockFetch(responses = {}) {
  const map = new Map(Object.entries(responses))
  globalThis.fetch = vi.fn((url, init) => {
    const key = String(url)
    if (map.has(key)) return map.get(key)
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

describe('App', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.setAttribute('data-theme', 'light')
    mockFetch({
      '/api/prices/latest': Promise.resolve(
        new Response(JSON.stringify(FAKE_PRICES), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
      '/api/prices/purity': Promise.resolve(
        new Response(JSON.stringify(FAKE_PURITY), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
      '/api/config': Promise.resolve(
        new Response(JSON.stringify(FAKE_CONFIG), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
      '/api/prices/today': Promise.resolve(
        new Response(JSON.stringify(FAKE_TODAY), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
      '/api/prices/chart/1D': Promise.resolve(
        new Response(JSON.stringify(FAKE_CHART), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    })
  })

  it('renders the skip link, heading, and footer', () => {
    const wrapper = mount(App)
    expect(wrapper.find('.skip-link').text()).toBe('Skip to prices')
    const h1Text = wrapper.find('h1').text()
    expect(h1Text).toContain('Gold')
    expect(h1Text).toContain('silver prices in India')
    expect(wrapper.find('.site-footer').exists()).toBe(true)
    wrapper.unmount()
  })

  it('shows the error banner when the feed fails', async () => {
    mockFetch({
      '/api/prices/latest': new Response(null, { status: 500, statusText: 'Server Error' }),
      '/api/prices/purity': Promise.resolve(
        new Response(JSON.stringify(FAKE_PURITY), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
      '/api/config': Promise.resolve(
        new Response(JSON.stringify(FAKE_CONFIG), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
      '/api/prices/today': Promise.resolve(
        new Response(JSON.stringify(FAKE_TODAY), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
      '/api/prices/chart/1D': Promise.resolve(
        new Response(JSON.stringify(FAKE_CHART), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    })
    const wrapper = mount(App)
    await flushPromises()
    await new Promise((r) => setTimeout(r, 200))
    expect(wrapper.find('.error-banner').exists()).toBe(true)
    expect(wrapper.find('.error-banner button').text()).toBe('Try again')
    wrapper.unmount()
  })

  it('renders the chart area with range switch when mounted', () => {
    const wrapper = mount(App)
    expect(wrapper.find('.chart-panel').exists()).toBe(true)
    expect(wrapper.find('.range-switch').exists()).toBe(true)
    const rangeButtons = wrapper.findAll('.range-switch button')
    expect(rangeButtons.length).toBe(3)
    // Button text includes sr-only span; check the visible part.
    expect(rangeButtons[0].text()).toContain('1D')
    expect(rangeButtons[1].text()).toContain('7D')
    expect(rangeButtons[2].text()).toContain('30D')
    expect(rangeButtons[0].attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })
})
