import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import PanelHead from '../../src/components/PanelHead.vue'

describe('PanelHead', () => {
  it('renders the title', () => {
    const wrapper = mount(PanelHead, {
      props: { title: 'Saved prices over time' },
    })
    expect(wrapper.find('.panel-title').text()).toBe('Saved prices over time')
  })

  it('renders the eyebrow above the title', () => {
    const wrapper = mount(PanelHead, {
      props: { eyebrow: 'PRICE HISTORY', title: 'Saved prices over time' },
    })
    expect(wrapper.find('.panel-eyebrow').text()).toBe('PRICE HISTORY')
  })

  it('does not render an eyebrow element when it is empty', () => {
    const wrapper = mount(PanelHead, {
      props: { title: 'Saved prices over time' },
    })
    expect(wrapper.find('.panel-eyebrow').exists()).toBe(false)
  })

  it('renders the caption below the title', () => {
    const wrapper = mount(PanelHead, {
      props: {
        title: 'Saved prices over time',
        caption: 'Each point is a saved reading, not a live quote.',
      },
    })
    expect(wrapper.find('.panel-caption').text()).toBe(
      'Each point is a saved reading, not a live quote.',
    )
  })

  it('does not render a caption element when it is empty', () => {
    const wrapper = mount(PanelHead, {
      props: { title: 'Saved prices over time' },
    })
    expect(wrapper.find('.panel-caption').exists()).toBe(false)
  })

  it('renders the control slot', () => {
    const wrapper = mount(PanelHead, {
      props: { title: 'Saved prices over time' },
      slots: {
        control: '<button type="button">Range</button>',
      },
    })
    expect(wrapper.find('.panel-control').exists()).toBe(true)
    expect(wrapper.find('.panel-control button').text()).toBe('Range')
  })

  it('does not render the control slot when absent', () => {
    const wrapper = mount(PanelHead, {
      props: { title: 'Saved prices over time' },
    })
    expect(wrapper.find('.panel-control').exists()).toBe(false)
  })
})
