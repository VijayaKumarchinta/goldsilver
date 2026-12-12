import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import PriceChart from '../../src/components/PriceChart.vue'

describe('PriceChart', () => {
  const baseProps = {
    labels: ['2026-12-08T12:00:00Z', '2026-12-09T12:00:00Z'],
    values: [4180, 4200],
    name: '24K',
    unit: '₹ / 10 g',
    describedby: 'chart-table',
  }

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('renders the empty message when there are no labels', () => {
    const wrapper = mount(PriceChart, { props: { labels: [], values: [] } })
    expect(wrapper.find('.chart-placeholder').exists()).toBe(true)
    expect(wrapper.find('.chart-placeholder span').text()).toBe(
      'No saved prices for this range yet.',
    )
    wrapper.unmount()
  })

  it('renders one chart container when labels are present', () => {
    const wrapper = mount(PriceChart, { props: baseProps })
    expect(wrapper.find('.chart-wrap').exists()).toBe(true)
    expect(wrapper.findAll('.chart-wrap')).toHaveLength(1)
    wrapper.unmount()
  })

  it('makes the chart a single focusable stop described by the table', () => {
    const wrapper = mount(PriceChart, { props: baseProps })
    const chart = wrapper.find('.chart-wrap')
    expect(chart.attributes('tabindex')).toBe('0')
    expect(chart.attributes('aria-describedby')).toBe('chart-table')
    expect(chart.attributes('aria-label')).toContain('24K')
    wrapper.unmount()
  })

  it('announces the inspected reading for screen readers', async () => {
    const wrapper = mount(PriceChart, { props: baseProps })
    const chart = wrapper.find('.chart-wrap')
    const live = wrapper.find('[aria-live="polite"]')

    expect(live.exists()).toBe(true)
    expect(live.classes()).toContain('sr-only')
    expect(live.attributes('aria-atomic')).toBe('true')

    await chart.trigger('keydown', { key: 'ArrowRight' })
    expect(live.text()).toContain('Gold 24K')
    expect(live.text()).toContain('4,180.00')
    expect(live.text()).toContain('per 10 grams')
    expect(live.text()).toContain('IST')
    // The legend's "₹ / 10 g" must not reach the live region.
    expect(live.text()).not.toContain('₹ / 10 g')
    expect(live.text()).not.toContain('2026')

    await chart.trigger('keydown', { key: 'End' })
    expect(live.text()).toContain('4,200.00')

    // Moving focus away clears the reading so it is not announced as current.
    await chart.trigger('blur')
    expect(live.text()).toBe('')

    wrapper.unmount()
  })

  it('updates when props change', async () => {
    const wrapper = mount(PriceChart, { props: { labels: [], values: [] } })
    expect(wrapper.find('.chart-placeholder').exists()).toBe(true)
    await wrapper.setProps(baseProps)
    await nextTick()
    expect(wrapper.find('.chart-placeholder').exists()).toBe(false)
    expect(wrapper.find('.chart-wrap').exists()).toBe(true)
    wrapper.unmount()
  })
})
