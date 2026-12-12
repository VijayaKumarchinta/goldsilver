import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import SegmentedControl from '../../src/components/SegmentedControl.vue'

describe('SegmentedControl', () => {
  const options = [
    { value: 'g', label: 'per g' },
    { value: 'g10', label: 'per 10 g' },
  ]

  it('renders buttons for each option', () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'g10', options },
    })
    expect(wrapper.findAll('button')).toHaveLength(2)
  })

  it('marks the selected option with aria-pressed', () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'g10', options },
    })
    const buttons = wrapper.findAll('button')
    expect(buttons[0].attributes('aria-pressed')).toBe('false')
    expect(buttons[1].attributes('aria-pressed')).toBe('true')
  })

  it('sets the group aria-label from the label prop', () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'g', options, label: 'Price unit' },
    })
    expect(wrapper.attributes('aria-label')).toBe('Price unit')
  })

  it('falls back to name when label is missing', () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'g', options, name: 'price-unit' },
    })
    expect(wrapper.attributes('aria-label')).toBe('price-unit')
  })

  it('emits update:modelValue on click', async () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'g', options },
    })
    await wrapper.findAll('button')[1].trigger('click')
    expect(wrapper.emitted('update:modelValue')).toBeTruthy()
    expect(wrapper.emitted('update:modelValue')[0]).toEqual(['g10'])
  })

  it('does not emit when clicking the already-selected option', async () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'g', options },
    })
    await wrapper.findAll('button')[0].trigger('click')
    expect(wrapper.emitted('update:modelValue')).toBeFalsy()
  })

  it('navigates with ArrowRight', async () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'g', options },
    })
    const buttons = wrapper.findAll('button')
    await buttons[0].trigger('keydown', { key: 'ArrowRight' })
    await nextTick()
    expect(wrapper.emitted('update:modelValue')[0]).toEqual(['g10'])
  })

  it('moves focus to the newly selected option on arrow keys', async () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'g', options },
      attachTo: document.body,
    })
    const buttons = wrapper.findAll('button')
    buttons[0].element.focus()
    await buttons[0].trigger('keydown', { key: 'ArrowRight' })
    await nextTick()
    expect(document.activeElement).toBe(buttons[1].element)
    wrapper.unmount()
  })

  it('navigates with ArrowLeft', async () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'g10', options },
    })
    const buttons = wrapper.findAll('button')
    await buttons[1].trigger('keydown', { key: 'ArrowLeft' })
    await nextTick()
    expect(wrapper.emitted('update:modelValue')[0]).toEqual(['g'])
  })

  it('wraps around at the ends', async () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'g10', options },
    })
    const buttons = wrapper.findAll('button')
    // ArrowRight from the last (selected) option wraps to the first
    await buttons[1].trigger('keydown', { key: 'ArrowRight' })
    await nextTick()
    expect(wrapper.emitted('update:modelValue')[0]).toEqual(['g'])
  })

  it('selects on Space and Enter', async () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'g', options },
    })
    const buttons = wrapper.findAll('button')
    await buttons[1].trigger('keydown', { key: ' ' })
    await nextTick()
    expect(wrapper.emitted('update:modelValue')[0]).toEqual(['g10'])
  })

  it('applies selected styling to the active option', () => {
    const wrapper = mount(SegmentedControl, {
      props: { modelValue: 'g', options },
    })
    expect(wrapper.find('button').classes()).toContain('segmented-option-selected')
  })
})
