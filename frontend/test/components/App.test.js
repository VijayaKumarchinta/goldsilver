import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import App from '../../src/App.vue'
import { apiBase } from '../../src/api/client.js'
import { useFeed } from '../../src/composables/useFeed.js'

const url = (path) => `${apiBase}${path}`

// Minimal fake payloads that satisfy the composables' expectations.
const FAKE_PRICES = {
  captured_at: '2026-12-09T12:00:00Z',
  feed: { stale: false },
  market_open: true,
  metals: {
    XAU: { source: 'gold-api.com', inr_per_gram: 420, inr_10g: 4200, tax_percent: 18.45 },
    XAG: { source: 'gold-api.com', inr_per_gram: 0.65, inr_10g: 6.5, tax_percent: 18.45 },
  },
  fx: { USD_INR: 83.5 },
}

const FAKE_CHART = {
  labels: ['2026-12-08T12:00:00Z', '2026-12-09T12:00:00Z'],
  gold: [4180, 4200],
  silver: [0.64, 0.65],
  note: 'test note',
}

const FAKE_PURITY = {
  purity: [
    { label: 'Gold 24K', per_gram: '420.00', per_lot: '4200.00', unit: '/10 g' },
    { label: 'Gold 22K', per_gram: '385.00', per_lot: '3850.00', unit: '/10 g' },
    { label: 'Gold 18K', per_gram: '315.00', per_lot: '3150.00', unit: '/10 g' },
    { label: 'Silver 999', per_gram: '0.65', per_lot: '6.50', unit: '/10 g' },
  ],
}
const FAKE_CONFIG = {
  tax: { gold_duty_percent: 15, silver_duty_percent: 10, gst_percent: 3 },
  effective_tax_percent: { gold: 18.45, silver: 13.3 },
}
const FAKE_TODAY = {
  gold: { high_inr_per_gram: 421, low_inr_per_gram: 419 },
  silver: { high_inr_per_gram: 0.66, low_inr_per_gram: 0.64 },
}

// Each request gets a fresh Response: a Response body can only be read once,
// and the feed may poll while a test also awaits a refresh.
function json(body) {
  return () =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
}

function mockFetch(responses = {}) {
  const map = new Map(Object.entries(responses))
  globalThis.fetch = vi.fn((url) => {
    const key = String(url)
    const entry = map.get(key)
    if (entry) return typeof entry === 'function' ? entry() : entry
    if (typeof url === 'string' && url.startsWith('/api')) return json({})()
    return Promise.reject(new Error(`unmocked: ${key}`))
  })
}

function defaultResponses() {
  return {
    [url('/prices/latest')]: json(FAKE_PRICES),
    [url('/prices/purity')]: json(FAKE_PURITY),
    [url('/config')]: json(FAKE_CONFIG),
    [url('/prices/today')]: json(FAKE_TODAY),
    [url('/prices/chart/1D')]: json(FAKE_CHART),
    [url('/prices/chart/7D')]: json(FAKE_CHART),
    [url('/prices/chart/30D')]: json(FAKE_CHART),
  }
}

describe('App', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    document.documentElement.setAttribute('data-theme', 'light')
    // A hash left by one test would open the calculator in the next mount.
    window.history.replaceState(null, '', '/')
    mockFetch(defaultResponses())
  })

  it('renders the skip link, editorial heading and footer', () => {
    const wrapper = mount(App)
    expect(wrapper.find('.skip-link').text()).toBe('Skip to prices')
    expect(wrapper.find('h1').text()).toBe('Bullion prices in India')
    expect(wrapper.find('.site-footer').exists()).toBe(true)
    wrapper.unmount()
  })

  it('renders the INR market strip with no USD values', () => {
    const wrapper = mount(App)
    expect(wrapper.find('.market-strip').exists()).toBe(true)
    expect(wrapper.find('.market-strip').text()).not.toContain('$')
    expect(wrapper.find('.market-strip').text()).not.toContain('USD')
    wrapper.unmount()
  })

  it('shows the error banner when the feed fails', async () => {
    mockFetch({
      ...defaultResponses(),
      [url('/prices/latest')]: new Response(null, { status: 500, statusText: 'Server Error' }),
    })
    await useFeed().refresh()
    const wrapper = mount(App)
    await flushPromises()
    expect(wrapper.find('.error-banner').exists()).toBe(true)
    expect(wrapper.find('.error-banner button').text()).toBe('Try again')
    wrapper.unmount()
  })

  it('offers Live, 1D, 7D and 30D chart ranges with Live selected', () => {
    const wrapper = mount(App)
    const group = wrapper.find('[aria-label="Chart range"]')
    expect(group.exists()).toBe(true)
    const buttons = group.findAll('button')
    expect(buttons).toHaveLength(4)
    expect(buttons.map((button) => button.text())).toEqual(['Live', '1D', '7D', '30D'])
    expect(buttons[0].attributes('aria-pressed')).toBe('true')
    wrapper.unmount()
  })

  it('shows one series selector with a swatch per option and no All option', () => {
    const wrapper = mount(App)
    const group = wrapper.find('[aria-label="Chart series"]')
    const buttons = group.findAll('button')
    expect(buttons).toHaveLength(4)
    expect(buttons.map((button) => button.text())).toEqual(['24K', '22K', '18K', '999'])
    expect(group.findAll('.segmented-swatch')).toHaveLength(4)
    expect(group.text()).not.toContain('All')
    wrapper.unmount()
  })

  it('puts the shared price-unit toggle above the quote cards', () => {
    const wrapper = mount(App)
    const unitGroup = wrapper.find('[aria-label="Price unit"]')
    expect(unitGroup.exists()).toBe(true)
    expect(unitGroup.text()).toContain('per gram')
    expect(unitGroup.text()).toContain('per 10 g')
    expect(wrapper.find('.quote-grid [aria-label="Price unit"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders both quote cards with spot, landed and range once the feed loads', async () => {
    // Seed the module-level feed singleton, then mount.
    await useFeed().refresh()
    const wrapper = mount(App)
    await flushPromises()
    const cards = wrapper.findAll('.quote-card')
    expect(cards).toHaveLength(2)
    for (const card of cards) {
      expect(card.find('.quote-price-value').text()).toContain('₹')
      expect(card.find('.quote-landed-label').text()).toContain('Estimated landed')
      expect(card.find('.quote-landed-value').text()).toContain('₹')
      expect(card.find('.quote-range').exists()).toBe(true)
      expect(card.find('.quote-calc').exists()).toBe(true)
    }
    expect(wrapper.find('.ticker').exists()).toBe(true)
    wrapper.unmount()
  })

  it('announces the prices in one polite summary without a ticking age', async () => {
    await useFeed().refresh()
    const wrapper = mount(App)
    await flushPromises()

    const summary = wrapper.find('p.sr-only[aria-live="polite"]')
    expect(summary.exists()).toBe(true)
    expect(summary.text()).toMatch(
      /^Gold ₹[\d,]+ per 10 grams, Silver ₹[\d,]+ per kilogram\.$/,
    )
    // The age is deliberately absent: it changes every second and would turn
    // the polite region into a repeating interruption.
    expect(summary.text()).not.toContain('updated')
    wrapper.unmount()
  })

  it('opens the calculator from a "how this is calculated" link', async () => {
    await useFeed().refresh()
    const wrapper = mount(App, { attachTo: document.body })
    await flushPromises()
    const details = wrapper.find('#calculation')
    expect(details.attributes('open')).toBeUndefined()

    await wrapper.find('.quote-footnote a').trigger('click')
    await flushPromises()

    expect(details.attributes('open')).toBeDefined()
    expect(window.location.hash).toBe('#calculation')
    wrapper.unmount()
  })

  it('announces a chart failure after a range change', async () => {
    mockFetch({
      ...defaultResponses(),
      [url('/prices/chart/7D')]: new Response(null, { status: 500, statusText: 'Server Error' }),
    })
    const wrapper = mount(App)
    await flushPromises()

    const live = wrapper.find('.chart-panel [role="status"]')
    expect(live.exists()).toBe(true)
    expect(live.text()).toBe('')

    // 7D is the third range button: Live, 1D, 7D, 30D.
    await wrapper.find('[aria-label="Chart range"]').findAll('button')[2].trigger('click')
    await flushPromises()
    await flushPromises()

    expect(live.text()).toContain('could not load')
    wrapper.unmount()
  })

  it('opens the calculator from a quote card', async () => {
    await useFeed().refresh()
    const wrapper = mount(App, { attachTo: document.body })
    await flushPromises()
    await wrapper.find('.quote-calc').trigger('click')
    await flushPromises()
    expect(wrapper.find('#calculation').attributes('open')).toBeDefined()
    wrapper.unmount()
  })

  it('collapses the calculator by default and links to it from the footer', () => {
    const wrapper = mount(App)
    const details = wrapper.find('#calculation')
    expect(details.exists()).toBe(true)
    expect(details.attributes('open')).toBeUndefined()
    expect(wrapper.find('.site-footer a[href="#calculation"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
