import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import PriceChart from '../../src/components/PriceChart.vue'

describe('PriceChart', () => {
  const baseProps = {
    labels: ['2026-12-08T12:00:00Z', '2026-12-09T12:00:00Z'],
    goldData: [4180, 4200],
    silverData: [0.64, 0.65],
  }

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('renders a placeholder when there are no labels', () => {
    const wrapper = mount(PriceChart, { props: { labels: [], goldData: [], silverData: [] } })
    expect(wrapper.find('.chart-placeholder').exists()).toBe(true)
    expect(wrapper.find('.chart-placeholder span').text()).toBe('No historical data yet')
  })

  it('renders a chart-wrap container when labels are present', () => {
    const wrapper = mount(PriceChart, { props: baseProps })
    expect(wrapper.find('.chart-wrap').exists()).toBe(true)
  })

  it('renders both legend rows when data is present', () => {
    const wrapper = mount(PriceChart, { props: baseProps })
    const legends = wrapper.findAll('.legend-row')
    expect(legends.length).toBe(2)
    expect(legends[0].text()).toContain('Gold')
    expect(legends[0].text()).toContain('₹ per 10 g')
    expect(legends[1].text()).toContain('Silver')
    expect(legends[1].text()).toContain('₹ per g')
  })

  it('has a gold swatch with a solid background and a silver swatch with a dashed border', () => {
    const wrapper = mount(PriceChart, { props: baseProps })
    const swatches = wrapper.findAll('.legend-swatch')
    expect(swatches[0].attributes('style')).toContain('background')
    expect(swatches[1].attributes('style')).toContain('border-top')
    expect(swatches[1].attributes('style')).toContain('dashed')
  })

  it('updates when props change', async () => {
    const wrapper = mount(PriceChart, { props: { labels: [], goldData: [], silverData: [] } })
    expect(wrapper.find('.chart-placeholder').exists()).toBe(true)
    await wrapper.setProps(baseProps)
    await nextTick()
    expect(wrapper.find('.chart-placeholder').exists()).toBe(false)
    expect(wrapper.find('.chart-wrap').exists()).toBe(true)
  })
})
