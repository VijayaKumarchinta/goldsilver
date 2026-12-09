import test from 'node:test'
import assert from 'node:assert/strict'

import { buildChartOption, chartLineColors } from '../src/utils/chartOption.js'

const labels = [
  '2026-12-03T00:00:00.000Z',
  '2026-12-03T00:05:00.000Z',
]
const goldData = [100000, 100500]
const silverData = [120, 121]

test('no saved gold readings means no option', () => {
  assert.equal(buildChartOption({}), null)
  assert.equal(buildChartOption({ labels, silverData }), null)
})

test('series keep their real timestamps and values', () => {
  const option = buildChartOption({ labels, goldData, silverData })
  assert.equal(option.series[0].data.length, 2)
  assert.equal(option.series[0].data[0][1], 100000)
  assert.equal(option.series[0].data[0][0], Date.parse(labels[0]))
  assert.equal(option.series[1].data[1][1], 121)
})

test('the gold axis fits the data instead of starting at zero', () => {
  const option = buildChartOption({ labels, goldData, silverData })
  assert.ok(option.yAxis[0].min > 0)
  assert.ok(option.yAxis[0].max >= 100500)
  assert.ok(option.yAxis[1].max >= 121)
})

test('theme controls the line colours', () => {
  assert.deepEqual(chartLineColors(false), { gold: '#a8741a', silver: '#6b7280' })
  assert.deepEqual(chartLineColors(true), { gold: '#d7aa55', silver: '#a8b0bb' })
  const light = buildChartOption({ labels, goldData, silverData })
  const dark = buildChartOption({ labels, goldData, silverData, dark: true })
  assert.equal(light.series[0].lineStyle.color, '#a8741a')
  assert.equal(dark.series[0].lineStyle.color, '#d7aa55')
})

test('reduced motion disables chart animation', () => {
  assert.equal(buildChartOption({ labels, goldData, silverData }).animation, true)
  assert.equal(buildChartOption({ labels, goldData, silverData, reducedMotion: true }).animation, false)
})
