import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import HeaderBar from '../../src/components/HeaderBar.vue'

describe('HeaderBar', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    document.documentElement.setAttribute('data-theme', 'light')
  })

  it('renders the brand mark and wordmark', () => {
    const wrapper = mount(HeaderBar, { props: { marketStatus: 'Live' } })
    expect(wrapper.find('.brand-mark').exists()).toBe(true)
    expect(wrapper.find('.brand-text').text()).toContain('Bullion Desk')
    expect(wrapper.find('.brand-text small').text()).toBe('India')
    wrapper.unmount()
  })

  it('shows a short status word, not the full sentence', () => {
    const wrapper = mount(HeaderBar, {
      props: { marketStatus: 'Delayed · last update 10:40 IST' },
    })
    expect(wrapper.find('.header-status-word').text()).toBe('Delayed')
    expect(wrapper.find('.header-status-word').text()).not.toContain('10:40')
    wrapper.unmount()
  })

  it('shows Live for a live status', () => {
    const wrapper = mount(HeaderBar, { props: { marketStatus: 'Live' } })
    expect(wrapper.find('.header-status-word').text()).toBe('Live')
    wrapper.unmount()
  })

  it('shows Closed for a market-closed status', () => {
    const wrapper = mount(HeaderBar, {
      props: { marketStatus: 'Market closed · last price 09:30 IST' },
    })
    expect(wrapper.find('.header-status-word').text()).toBe('Closed')
    wrapper.unmount()
  })

  it('shows Connecting… for the loading status', () => {
    const wrapper = mount(HeaderBar, {
      props: { marketStatus: 'Connecting…' },
    })
    expect(wrapper.find('.header-status-word').text()).toBe('Connecting…')
    wrapper.unmount()
  })

  it('has aria-pressed="false" on the theme button in light mode', () => {
    // The theme ref is initialised once at module load from the html attribute.
    // In jsdom the default is light unless the document is set up before import.
    const wrapper = mount(HeaderBar, { props: { marketStatus: 'Live' } })
    expect(wrapper.find('.icon-btn').attributes('aria-pressed')).toBe('false')
    wrapper.unmount()
  })

  it('has an aria-label on the theme button', () => {
    const wrapper = mount(HeaderBar, { props: { marketStatus: 'Live' } })
    expect(wrapper.find('.icon-btn').attributes('aria-label')).toMatch(/Switch to (light|dark) mode/)
    wrapper.unmount()
  })

  it('toggles the theme when the button is clicked', async () => {
    const wrapper = mount(HeaderBar, { props: { marketStatus: 'Live' } })
    await wrapper.find('.icon-btn').trigger('click')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    wrapper.unmount()
  })
})
