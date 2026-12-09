import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import StatusCard from '../../src/components/StatusCard.vue'

describe('StatusCard', () => {
  it('renders the status word', () => {
    const wrapper = mount(StatusCard, {
      props: { status: 'Live', tone: 'live' },
    })
    expect(wrapper.find('.status-word').text()).toBe('Live')
  })

  it('uses a green dot for live', () => {
    const wrapper = mount(StatusCard, {
      props: { status: 'Live', tone: 'live' },
    })
    const dot = wrapper.find('.status-dot')
    expect(dot.attributes('style')).toContain('background: var(--up)')
  })

  it('uses a gold dot for delayed', () => {
    const wrapper = mount(StatusCard, {
      props: { status: 'Delayed', tone: 'delayed' },
    })
    const dot = wrapper.find('.status-dot')
    expect(dot.attributes('style')).toContain('background: var(--gold)')
  })

  it('uses a silver dot for closed', () => {
    const wrapper = mount(StatusCard, {
      props: { status: 'Market closed', tone: 'closed' },
    })
    const dot = wrapper.find('.status-dot')
    expect(dot.attributes('style')).toContain('background: var(--silver)')
  })

  it('uses a muted dot for unknown', () => {
    const wrapper = mount(StatusCard, {
      props: { status: 'Prices unavailable', tone: 'unknown' },
    })
    const dot = wrapper.find('.status-dot')
    expect(dot.attributes('style')).toContain('background: var(--mute)')
  })

  it('renders the capture time when provided', () => {
    const wrapper = mount(StatusCard, {
      props: { status: 'Delayed', tone: 'delayed', capturedAt: '2026-12-03T18:30:00.000Z' },
    })
    expect(wrapper.find('.status-time').exists()).toBe(true)
  })

  it('does not render the capture time when not provided', () => {
    const wrapper = mount(StatusCard, {
      props: { status: 'Live', tone: 'live' },
    })
    expect(wrapper.find('.status-time').exists()).toBe(false)
  })

  it('renders the fallback line for live/closed without a captured time', () => {
    const wrapper = mount(StatusCard, {
      props: { status: 'Live', tone: 'live' },
    })
    expect(wrapper.find('.status-fallback').exists()).toBe(true)
    expect(wrapper.find('.status-fallback').text()).toBe(
      'USD/oz converted at the current rate',
    )
  })

  it('does not render the fallback for unknown tone', () => {
    const wrapper = mount(StatusCard, {
      props: { status: 'Prices unavailable', tone: 'unknown' },
    })
    expect(wrapper.find('.status-fallback').exists()).toBe(false)
  })
})
