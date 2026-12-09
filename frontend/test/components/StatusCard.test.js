import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import StatusCard from '../../src/components/StatusCard.vue'

describe('StatusCard', () => {
  it('renders the status word', () => {
    const wrapper = mount(StatusCard, { props: { status: 'Live', tone: 'live' } })
    expect(wrapper.find('.status-word').text()).toBe('Live')
    wrapper.unmount()
  })

  it('renders the dot with the correct colour for live', () => {
    const wrapper = mount(StatusCard, { props: { status: 'Live', tone: 'live' } })
    const dot = wrapper.find('.status-dot')
    expect(dot.element.style.background).toContain('var(--up)')
    wrapper.unmount()
  })

  it('renders the dot with the correct colour for delayed', () => {
    const wrapper = mount(StatusCard, { props: { status: 'Delayed', tone: 'delayed' } })
    const dot = wrapper.find('.status-dot')
    expect(dot.element.style.background).toContain('var(--gold)')
    wrapper.unmount()
  })

  it('renders the dot with the correct colour for closed', () => {
    const wrapper = mount(StatusCard, { props: { status: 'Closed', tone: 'closed' } })
    const dot = wrapper.find('.status-dot')
    expect(dot.element.style.background).toContain('var(--silver)')
    wrapper.unmount()
  })

  it('renders the dot with the correct colour for unknown', () => {
    const wrapper = mount(StatusCard, { props: { status: 'Unavailable', tone: 'unknown' } })
    const dot = wrapper.find('.status-dot')
    expect(dot.element.style.background).toContain('var(--mute)')
    wrapper.unmount()
  })

  it('renders the capture time when capturedAt is provided', () => {
    const wrapper = mount(StatusCard, {
      props: { status: 'Live', tone: 'live', capturedAt: '2026-12-09T10:40:00Z' },
    })
    expect(wrapper.find('.status-time').exists()).toBe(true)
    expect(wrapper.find('.status-time').text()).toContain('IST')
    wrapper.unmount()
  })

  it('does not render the capture time when capturedAt is null', () => {
    const wrapper = mount(StatusCard, { props: { status: 'Live', tone: 'live', capturedAt: null } })
    expect(wrapper.find('.status-time').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders the fallback line when capturedAt is null and tone is not unknown', () => {
    const wrapper = mount(StatusCard, { props: { status: 'Live', tone: 'live', capturedAt: null } })
    expect(wrapper.find('.status-fallback').exists()).toBe(true)
    expect(wrapper.find('.status-fallback').text()).toContain('USD/oz converted')
    wrapper.unmount()
  })

  it('does not render the fallback line when capturedAt is provided', () => {
    const wrapper = mount(StatusCard, {
      props: { status: 'Live', tone: 'live', capturedAt: '2026-12-09T10:40:00Z' },
    })
    expect(wrapper.find('.status-fallback').exists()).toBe(false)
    wrapper.unmount()
  })
})
