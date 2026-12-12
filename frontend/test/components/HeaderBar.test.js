import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import HeaderBar from '../../src/components/HeaderBar.vue'

describe('HeaderBar', () => {
  beforeEach(() => {
    document.documentElement.setAttribute('data-theme', 'light')
  })

  it('renders the brand mark and wordmark with the India descriptor', () => {
    const wrapper = mount(HeaderBar, { props: { state: 'live', age: 3 } })
    expect(wrapper.find('.brand-mark').exists()).toBe(true)
    expect(wrapper.find('.brand-text').text()).toContain('Bullion Desk')
    expect(wrapper.find('.brand-text small').text()).toBe('INDIA · PRECIOUS METALS')
    wrapper.unmount()
  })

  it('shows the live state with the age in the pill', () => {
    const wrapper = mount(HeaderBar, { props: { state: 'live', age: 3 } })
    expect(wrapper.find('.status-text').text()).toBe('Live · 3 s ago')
    wrapper.unmount()
  })

  it('shows Delayed with a static text label', () => {
    const wrapper = mount(HeaderBar, { props: { state: 'delayed', age: 125 } })
    expect(wrapper.find('.status-pill').classes()).toContain('delayed')
    expect(wrapper.find('.status-text').text()).toBe('Delayed · 2 m ago')
    wrapper.unmount()
  })

  it('shows Closed with the last update time in IST', () => {
    const wrapper = mount(HeaderBar, {
      props: { state: 'closed', capturedAt: '2026-12-09T10:40:00Z' },
    })
    expect(wrapper.find('.status-text').text()).toMatch(/^Closed · updated .+ IST$/)
    wrapper.unmount()
  })

  it('offers a working Retry control only when unavailable', async () => {
    const retry = vi.fn()
    const wrapper = mount(HeaderBar, { props: { state: 'unavailable', retry } })
    expect(wrapper.find('.status-text').text()).toBe('Unavailable')
    await wrapper.find('.status-retry').trigger('click')
    expect(retry).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('uses a switch role with aria-checked for the theme control', () => {
    const wrapper = mount(HeaderBar, { props: { state: 'live' } })
    const toggle = wrapper.find('.theme-switch')
    expect(toggle.attributes('role')).toBe('switch')
    expect(toggle.attributes('aria-label')).toBe('Dark theme')
    expect(toggle.attributes('aria-checked')).toBe('false')
    // The visible label must contain the accessible name (WCAG 2.5.3).
    expect(toggle.text()).toBe('Dark theme')
    expect(toggle.attributes('aria-label')).toBe(toggle.text())
    wrapper.unmount()
  })

  it('toggles the theme when the switch is clicked', async () => {
    const wrapper = mount(HeaderBar, { props: { state: 'live' } })
    await wrapper.find('.theme-switch').trigger('click')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    wrapper.unmount()
  })
})
