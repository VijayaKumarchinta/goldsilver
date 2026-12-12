import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'

import CalcSection from '../../src/components/CalcSection.vue'

const props = {
  gold: { inr_per_gram: 7000 },
  silver: { inr_per_gram: 100 },
  config: {
    tax: { gold_duty_percent: 15, silver_duty_percent: 10, gst_percent: 3 },
    effective_tax_percent: { gold: 18.45, silver: 13.3 },
  },
}

function total(wrapper) {
  return wrapper.find('.calc-total').text()
}

describe('CalcSection', () => {
  beforeEach(() => {
    document.documentElement.setAttribute('data-theme', 'light')
  })

  it('starts collapsed with the disclosure label', () => {
    const wrapper = mount(CalcSection, { props })
    expect(wrapper.find('summary').text()).toBe('How this is calculated')
    expect(wrapper.find('details').attributes('open')).toBeUndefined()
    wrapper.unmount()
  })

  it('shows the worked steps for 10 g of 24K gold', () => {
    const wrapper = mount(CalcSection, { props })
    // 10 g × ₹7,000 = ₹70,000 + 15% duty (₹10,500) + 3% GST on duty-paid (₹2,415)
    expect(total(wrapper)).toBe('₹82,915')
    expect(wrapper.findAll('.calc-step')).toHaveLength(6)
    wrapper.unmount()
  })

  it('switches the unit and quantity from a preset', async () => {
    const wrapper = mount(CalcSection, { props })
    const tola = wrapper.find('input[value="tola-1"]')
    await tola.setValue(true)
    await nextTick()
    // 1 tola = 11.6638 g
    expect(total(wrapper)).toBe('₹96,710')
    expect(wrapper.find('.calc-grams').text()).toContain('11.6638')
    wrapper.unmount()
  })

  it('switches to silver 999 and uses the silver duty rate', async () => {
    const wrapper = mount(CalcSection, { props })
    const silver = wrapper.findAll('[aria-label="Silver 999"]')[0]
    await silver.trigger('click')
    await nextTick()
    // 10 g × ₹100 = ₹1,000 + 10% duty + 3% GST → ₹1,133
    expect(total(wrapper)).toBe('₹1,133')
    wrapper.unmount()
  })

  it('blanks the result and explains an empty quantity', async () => {
    const wrapper = mount(CalcSection, { props })
    const input = wrapper.find('#calc-quantity')
    input.element.value = ''
    await input.trigger('input')
    expect(wrapper.find('.calc-error').text()).toBe('Enter a weight greater than 0.')
    expect(total(wrapper)).toBe('–')
    wrapper.unmount()
  })

  it('rejects a quantity above the unit maximum with the unit name', async () => {
    const wrapper = mount(CalcSection, { props })
    const input = wrapper.find('#calc-quantity')
    input.element.value = '10001'
    await input.trigger('input')
    expect(wrapper.find('.calc-error').text()).toBe('Maximum for this unit is 1000 grams.')
    wrapper.unmount()
  })

  it('speaks the slider value with a plural unit', async () => {
    const wrapper = mount(CalcSection, { props })
    expect(wrapper.find('#calc-slider').attributes('aria-valuetext')).toBe('10 grams')

    const input = wrapper.find('#calc-quantity')
    input.element.value = '1'
    await input.trigger('input')
    expect(wrapper.find('#calc-slider').attributes('aria-valuetext')).toBe('1 gram')

    await wrapper.find('#calc-unit').setValue('g10')
    await nextTick()
    expect(wrapper.find('#calc-slider').attributes('aria-valuetext')).toBe('1 × 10 grams')
    wrapper.unmount()
  })

  it('announces the total once after the slider settles, and only while open', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = mount(CalcSection, { props })
      const region = wrapper.find('[role="status"]')
      expect(region.text()).toBe('')
      // The visible total must not be a live region of its own.
      expect(wrapper.find('.calc-total').attributes('aria-live')).toBeUndefined()

      const slider = wrapper.find('#calc-slider')
      // Closed panel: a change must not announce a total nobody can see.
      await slider.setValue(20)
      vi.advanceTimersByTime(700)
      await nextTick()
      expect(region.text()).toBe('')

      wrapper.find('details').element.open = true
      await slider.setValue(30)
      await slider.setValue(40)
      expect(region.text()).toBe('')

      vi.advanceTimersByTime(700)
      await nextTick()
      expect(region.text()).toContain('40 grams')
      expect(region.text()).toContain('estimated landed')
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens the calculator, presets the metal and focuses the quantity field', async () => {
    const wrapper = mount(CalcSection, { props, attachTo: document.body })
    wrapper.vm.openFor('silver', '999')
    await nextTick()
    expect(wrapper.find('details').attributes('open')).toBeDefined()
    expect(wrapper.find('[aria-label="Silver 999"]').attributes('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(wrapper.find('#calc-quantity').element)
    wrapper.unmount()
  })
})
