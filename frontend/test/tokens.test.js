import test from 'node:test'
import assert from 'node:assert/strict'

// Contrast ratios for the design system tokens in src/style.css §3.1.
// These are the measured values; the test documents them and flags any
// pair that falls below the WCAG threshold so a future token change is caught.

const LIGHT = {
  bg: '#F7F5F0',
  panel: '#FFFEFA',
  ink: '#24231F',
  ink2: '#55534C',
  mute: '#736F66',
  lineStrong: '#8D877A',
  gold: '#7A5200',
  goldSoft: '#F5ECD9',
  up: '#0E6B47',
  upBg: '#E8F3EC',
  down: '#B3342E',
  downBg: '#F8E9E6',
  accent: '#2456A8',
}

const DARK = {
  bg: '#0E0C09',
  panel: '#17140F',
  ink: '#F1EEE7',
  ink2: '#C7C0B4',
  mute: '#A39C8E',
  lineStrong: '#716653',
  gold: '#E3B445',
  goldSoft: '#302719',
  up: '#4FC08A',
  upBg: '#172C22',
  down: '#EF7D74',
  downBg: '#33201E',
  accent: '#7FB0FF',
}

function luminance(hex) {
  const rgb = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i)
  if (!rgb) return 0
  const [r, g, b] = [rgb[1], rgb[2], rgb[3]].map((v) => {
    const n = parseInt(v, 16) / 255
    return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function ratio(foreground, background) {
  const l1 = luminance(foreground)
  const l2 = luminance(background)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

function check(name, foreground, background, threshold) {
  const r = ratio(foreground, background)
  assert.ok(
    r >= threshold,
    `${name}: ${foreground} on ${background} = ${r.toFixed(2)}:1 (needs ${threshold}:1)`,
  )
}

test('light theme: ink on panel clears 4.5:1', () => check('ink/panel', LIGHT.ink, LIGHT.panel, 4.5))
test('light theme: ink on bg clears 4.5:1', () => check('ink/bg', LIGHT.ink, LIGHT.bg, 4.5))
test('light theme: ink-2 on panel clears 4.5:1', () => check('ink-2/panel', LIGHT.ink2, LIGHT.panel, 4.5))
test('light theme: mute on panel clears 4.5:1', () => check('mute/panel', LIGHT.mute, LIGHT.panel, 4.5))
test('light theme: mute on bg clears 4.5:1', () => check('mute/bg', LIGHT.mute, LIGHT.bg, 4.5))
test('light theme: line-strong on panel clears 3:1', () => check('line-strong/panel', LIGHT.lineStrong, LIGHT.panel, 3))
test('light theme: gold on panel clears 4.5:1', () => check('gold/panel', LIGHT.gold, LIGHT.panel, 4.5))
test('light theme: gold on gold-soft clears 4.5:1', () => check('gold/gold-soft', LIGHT.gold, LIGHT.goldSoft, 4.5))
test('light theme: up on panel clears 4.5:1', () => check('up/panel', LIGHT.up, LIGHT.panel, 4.5))
test('light theme: up on up-bg clears 4.5:1', () => check('up/up-bg', LIGHT.up, LIGHT.upBg, 4.5))
test('light theme: down on panel clears 4.5:1', () => check('down/panel', LIGHT.down, LIGHT.panel, 4.5))
test('light theme: down on down-bg clears 4.5:1', () => check('down/down-bg', LIGHT.down, LIGHT.downBg, 4.5))
test('light theme: accent on panel clears 4.5:1', () => check('accent/panel', LIGHT.accent, LIGHT.panel, 4.5))

test('dark theme: ink on panel clears 4.5:1', () => check('ink/panel', DARK.ink, DARK.panel, 4.5))
test('dark theme: ink on bg clears 4.5:1', () => check('ink/bg', DARK.ink, DARK.bg, 4.5))
test('dark theme: ink-2 on panel clears 4.5:1', () => check('ink-2/panel', DARK.ink2, DARK.panel, 4.5))
test('dark theme: mute on panel clears 4.5:1', () => check('mute/panel', DARK.mute, DARK.panel, 4.5))
test('dark theme: mute on bg clears 4.5:1', () => check('mute/bg', DARK.mute, DARK.bg, 4.5))
test('dark theme: line-strong on panel clears 3:1', () => check('line-strong/panel', DARK.lineStrong, DARK.panel, 3))
test('dark theme: gold on panel clears 4.5:1', () => check('gold/panel', DARK.gold, DARK.panel, 4.5))
test('dark theme: gold on gold-soft clears 4.5:1', () => check('gold/gold-soft', DARK.gold, DARK.goldSoft, 4.5))
test('dark theme: up on panel clears 4.5:1', () => check('up/panel', DARK.up, DARK.panel, 4.5))
test('dark theme: up on up-bg clears 4.5:1', () => check('up/up-bg', DARK.up, DARK.upBg, 4.5))
test('dark theme: down on panel clears 4.5:1', () => check('down/panel', DARK.down, DARK.panel, 4.5))
test('dark theme: down on down-bg clears 4.5:1', () => check('down/down-bg', DARK.down, DARK.downBg, 4.5))
test('dark theme: accent on panel clears 4.5:1', () => check('accent/panel', DARK.accent, DARK.panel, 4.5))
