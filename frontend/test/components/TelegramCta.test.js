import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import TelegramCta from '../../src/components/TelegramCta.vue'

function mountWithBot(bot) {
  if (bot === undefined) {
    vi.stubEnv('VITE_TELEGRAM_BOT', '')
  } else {
    vi.stubEnv('VITE_TELEGRAM_BOT', bot)
  }
  return mount(TelegramCta)
}

describe('TelegramCta', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('renders the eyebrow, title, and a schedule line with three items', async () => {
    const wrapper = await mountWithBot(undefined)
    expect(wrapper.find('.cta-eyebrow').text()).toBe('TELEGRAM')
    expect(wrapper.find('#telegram-title').text()).toBe('Get prices on Telegram')

    const scheduleItems = wrapper.findAll('.cta-schedule span')
    expect(scheduleItems).toHaveLength(3)
    expect(scheduleItems[0].text()).toBe('Daily 09:00 & 23:00')
    expect(scheduleItems[1].text()).toBe('Hourly 08:00–20:00')
    expect(scheduleItems[2].text()).toBe('1% move alerts')
    wrapper.unmount()
  })

  it('renders the /settings hint with code styling', async () => {
    const wrapper = await mountWithBot(undefined)
    const hint = wrapper.find('.telegram-cta p:last-of-type')
    expect(hint.exists()).toBe(true)
    expect(hint.text()).toContain('/settings')
    expect(wrapper.find('code').exists()).toBe(true)
    expect(wrapper.find('code').text()).toBe('/settings')
    wrapper.unmount()
  })

  it('renders the fallback button when VITE_TELEGRAM_BOT is empty', () => {
    vi.stubEnv('VITE_TELEGRAM_BOT', '')
    const wrapper = mount(TelegramCta)
    const button = wrapper.find('.cta-button')
    expect(button.exists()).toBe(true)
    expect(button.text()).toContain('Open the bot')
    expect(button.attributes('href')).toBe('https://t.me')
    expect(button.attributes('target')).toBe('_blank')
    expect(button.attributes('rel')).toBe('noopener noreferrer')
    wrapper.unmount()
  })

  it('renders Open @handle when VITE_TELEGRAM_BOT is set', () => {
    vi.stubEnv('VITE_TELEGRAM_BOT', 'goldsilvebot')
    const wrapper = mount(TelegramCta)
    const button = wrapper.find('.cta-button')
    expect(button.exists()).toBe(true)
    expect(button.text()).toContain('Open @goldsilvebot')
    expect(button.attributes('href')).toBe('https://t.me/goldsilvebot?start=web')
    wrapper.unmount()
  })

  it('has a visually hidden note that the link opens in a new tab', async () => {
    const wrapper = await mountWithBot(undefined)
    expect(wrapper.find('.sr-only').exists()).toBe(true)
    expect(wrapper.find('.sr-only').text()).toContain('new tab')
    wrapper.unmount()
  })
})
