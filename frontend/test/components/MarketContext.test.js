import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import MarketContext from '../../src/components/MarketContext.vue'

describe('MarketContext', () => {
  it('renders four cells', () => {
    const wrapper = mount(MarketContext, {
      props: {
        usdInr: 83.5,
        goldUsdOz: 2642.12,
        silverUsdOz: 31.24,
        source: 'gold-api.com',
      },
    })
    const cells = wrapper.findAll('.context-cell')
    expect(cells).toHaveLength(4)
    wrapper.unmount()
  })

  it('renders USD/INR with four decimals', () => {
    const wrapper = mount(MarketContext, {
      props: { usdInr: 83.1234, goldUsdOz: null, silverUsdOz: null, source: 'gold-api.com' },
    })
    expect(wrapper.find('.context-value').text()).toBe('83.1234')
    wrapper.unmount()
  })

  it('renders a dash when USD/INR is null', () => {
    const wrapper = mount(MarketContext, {
      props: { usdInr: null, goldUsdOz: null, silverUsdOz: null, source: 'gold-api.com' },
    })
    const values = wrapper.findAll('.context-value')
    expect(values[0].text()).toBe('–')
    wrapper.unmount()
  })

  it('renders gold USD/oz with a dollar sign and grouping', () => {
    const wrapper = mount(MarketContext, {
      props: { usdInr: null, goldUsdOz: 2642.12, silverUsdOz: null, source: 'gold-api.com' },
    })
    const cells = wrapper.findAll('.context-cell')
    expect(cells[1].find('.context-value').text()).toBe('$2,642.12')
    wrapper.unmount()
  })

  it('renders silver USD/oz with a dollar sign and grouping', () => {
    const wrapper = mount(MarketContext, {
      props: { usdInr: null, goldUsdOz: null, silverUsdOz: 31.24, source: 'gold-api.com' },
    })
    // The second cell (gold) is '–', the third (silver) has the value
    const values = wrapper.findAll('.context-value')
    expect(values[2].text()).toBe('$31.24')
    wrapper.unmount()
  })

  it('renders the price source', () => {
    const wrapper = mount(MarketContext, {
      props: { usdInr: null, goldUsdOz: null, silverUsdOz: null, source: 'gold-api.com' },
    })
    const sourceCell = wrapper.findAll('.context-cell')[3]
    expect(sourceCell.find('.context-value').text()).toBe('gold-api.com')
    wrapper.unmount()
  })

  it('renders the capture time when capturedAt is provided', () => {
    const wrapper = mount(MarketContext, {
      props: {
        usdInr: null,
        goldUsdOz: null,
        silverUsdOz: null,
        source: 'gold-api.com',
        capturedAt: '2026-12-09T10:40:00Z',
      },
    })
    const sourceCell = wrapper.findAll('.context-cell')[3]
    expect(sourceCell.find('.context-time').exists()).toBe(true)
    expect(sourceCell.find('.context-time').text()).toContain('IST')
    wrapper.unmount()
  })

  it('does not render the capture time when capturedAt is null', () => {
    const wrapper = mount(MarketContext, {
      props: {
        usdInr: null,
        goldUsdOz: null,
        silverUsdOz: null,
        source: 'gold-api.com',
        capturedAt: null,
      },
    })
    const sourceCell = wrapper.findAll('.context-cell')[3]
    expect(sourceCell.find('.context-time').exists()).toBe(false)
    wrapper.unmount()
  })
})
