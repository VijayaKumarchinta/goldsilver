import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import StatusPill from '../../src/components/StatusPill.vue'

describe('StatusPill', () => {
  it('announces its initial state in an explicit live region', () => {
    const wrapper = mount(StatusPill, {
      props: { state: 'closed', capturedAt: '2026-12-12T05:20:00Z' },
    })
    const region = wrapper.find('[role="status"]')
    expect(region.exists()).toBe(true)
    expect(region.classes()).toContain('sr-only')
    expect(region.attributes('aria-atomic')).toBe('true')
    expect(region.text()).toBe('Market closed.')
    wrapper.unmount()
  })

  it('announces a state change but not the ticking age', async () => {
    const wrapper = mount(StatusPill, { props: { state: 'live', age: 2 } })
    const region = wrapper.find('[role="status"]')
    expect(region.text()).toBe('Market live.')

    await wrapper.setProps({ age: 40 })
    expect(region.text()).toBe('Market live.')
    expect(wrapper.find('.status-text').text()).toContain('40 s ago')

    await wrapper.setProps({ state: 'delayed' })
    expect(region.text()).toBe('Feed delayed.')

    await wrapper.setProps({
      state: 'closed',
      capturedAt: '2026-12-12T05:20:00Z',
    })
    expect(region.text()).toBe('Market closed.')
    wrapper.unmount()
  })

  it('keeps the ageing visible text out of any live region', () => {
    const wrapper = mount(StatusPill, { props: { state: 'live', age: 3 } })
    expect(wrapper.find('.status-text').attributes('aria-live')).toBeUndefined()
    expect(wrapper.find('[role="status"]').text()).not.toContain('ago')
    wrapper.unmount()
  })
})
