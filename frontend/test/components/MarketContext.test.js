import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import MarketContext from '../../src/components/MarketContext.vue'

describe('MarketContext', () => {
  it('renders four cells', () => {
    const wrapper = mount(MarketContext, {
      props: {
        usdInr: 83.1234,
        goldUsdOz: 2642.12,
        silverUsdOz: 31.24,
        source: 'gold-api.com',
      },
    })
    const cells = wrapper.findAll('.context-cell')
    expect(cells).toHaveLength(4)
  })

  it('renders USD/INR with four decimals', () => {
    const wrapper = mount(MarketContext, {
      props: { usdInr: 83.1234 },
    })
    expect(wrapper.find('.context-value').text()).toBe('83.1234')
  })

  it('renders a dash for missing USD/INR', () => {
    const wrapper = mount(MarketContext, {
      props: { usdInr: null },
    })
    expect(wrapper.find('.context-value').text()).toBe('–')
  })

  it('renders gold USD/oz with a dollar sign and grouping', () => {
    const wrapper = mount(MarketContext, {
      props: { goldUsdOz: 2642.12 },
    })
    expect(wrapper.findAll('.context-value')[1].text()).toBe('$2,642.12')
  })

  it('renders silver USD/oz with a dollar sign and two decimals', () => {
    const wrapper = mount(MarketContext, {
      props: { silverUsdOz: 31.24 },
    })
    expect(wrapper.findAll('.context-value')[2].text()).toBe('$31.24')
  })

  it('renders the source name', () => {
    const wrapper = mount(MarketContext, {
      props: { source: 'gold-api.com' },
    })
    expect(wrapper.find('.context-source .context-value').text()).toBe('gold-api.com')
  })

  it('renders the capture time under the source', () => {
    const wrapper = mount(MarketContext, {
      props: {
        source: 'gold-api.com',
        capturedAt: '2026-12-03T18:30:00.000Z',
      },
    })
    expect(wrapper.find('.context-time').exists()).toBe(true)
  })

  it('does not render a capture time when not provided', () => {
    const wrapper = mount(MarketContext, {
      props: { source: 'gold-api.com' },
    })
    expect(wrapper.find('.context-time').exists()).toBe(false)
  })

  it('has the market context aria-label', () => {
    const wrapper = mount(MarketContext, {
      props: { source: 'gold-api.com' },
    })
    expect(wrapper.attributes('aria-label')).toBe('Market context')
  })
})
