import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import MarketContext from '../../src/components/MarketContext.vue'

describe('MarketContext', () => {
  const props = {
    gold24k: 100000,
    gold22k: 91667,
    silverKg: 120000,
    source: 'gold-api.com',
  }

  it('renders the four INR-only cells', () => {
    const wrapper = mount(MarketContext, { props })
    expect(wrapper.findAll('.market-cell')).toHaveLength(4)
    expect(wrapper.text()).not.toContain('$')
    expect(wrapper.text()).not.toContain('USD')
    wrapper.unmount()
  })

  it('renders gold 24K and 22K per 10 g with Indian grouping', () => {
    const wrapper = mount(MarketContext, { props })
    const values = wrapper.findAll('.market-value')
    expect(values[0].text()).toBe('₹1,00,000')
    expect(values[1].text()).toBe('₹91,667')
    wrapper.unmount()
  })

  it('renders silver per kilogram', () => {
    const wrapper = mount(MarketContext, { props })
    expect(wrapper.findAll('.market-value')[2].text()).toBe('₹1,20,000')
    wrapper.unmount()
  })

  it('renders a dash when a rate is missing, never zero', () => {
    const wrapper = mount(MarketContext, {
      props: { gold24k: null, gold22k: null, silverKg: null, source: 'gold-api.com' },
    })
    const values = wrapper.findAll('.market-value')
    expect(values[0].text()).toBe('–')
    expect(values[2].text()).toBe('–')
    wrapper.unmount()
  })

  it('renders the price source', () => {
    const wrapper = mount(MarketContext, { props })
    expect(wrapper.find('.market-source-value').text()).toBe('gold-api.com')
    wrapper.unmount()
  })
})
