import test from 'node:test'
import assert from 'node:assert/strict'

import { buildChartOption, seriesColor, CHART_SERIES } from '../src/utils/chartOption.js'
import { KARAT_FACTORS, SILVER_KARAT } from '../src/utils/quoteConvert.js'

const labels = ['2026-12-03T00:00:00.000Z', '2026-12-03T00:05:00.000Z']
const values = [100000, 100500]

test('no readings means no option', () => {
  assert.equal(buildChartOption({}), null)
  assert.equal(buildChartOption({ labels, values: [null, 0] }), null)
})

test('the chart draws one series with real timestamps and values', () => {
  const option = buildChartOption({ labels, values })
  assert.equal(option.series.length, 1)
  assert.equal(option.series[0].data.length, 2)
  assert.equal(option.series[0].data[0][1], 100000)
  assert.equal(option.series[0].data[1][0], Date.parse(labels[1]))
  assert.equal(option.yAxis.type, 'value')
})

test('the y axis fits the data instead of starting at zero', () => {
  const option = buildChartOption({ labels, values })
  assert.ok(option.yAxis.min > 0)
  assert.ok(option.yAxis.max >= 100500)
})

test('the latest price tag is enabled in series colour', () => {
  const option = buildChartOption({ labels, values, name: '24K' })
  assert.equal(option.series[0].endLabel.show, true)
  assert.equal(option.series[0].endLabel.color, seriesColor('24K', false))
  assert.equal(option.series[0].endLabel.formatter({ value: [1, 100500] }), '₹1,00,500.00')
})

test('the crosshair uses a dashed axis pointer', () => {
  const option = buildChartOption({ labels, values })
  assert.equal(option.tooltip.axisPointer.type, 'line')
  assert.equal(option.tooltip.axisPointer.lineStyle.type, 'dashed')
})

test('series colours follow the theme', () => {
  assert.equal(seriesColor('24K', false), '#7A5200')
  assert.equal(seriesColor('24K', true), '#E3B445')
  assert.equal(seriesColor('999', false), '#566572')
  const light = buildChartOption({ labels, values })
  const dark = buildChartOption({ labels, values, dark: true })
  assert.equal(light.series[0].lineStyle.color, '#7A5200')
  assert.equal(dark.series[0].lineStyle.color, '#E3B445')
})

test('reduced motion disables chart animation', () => {
  assert.equal(buildChartOption({ labels, values }).animation, true)
  assert.equal(buildChartOption({ labels, values, reducedMotion: true }).animation, false)
})

test('the line style follows the selected purity', () => {
  const option = buildChartOption({ labels, values, name: '22K', lineStyle: 'dashed' })
  assert.equal(option.series[0].lineStyle.type, 'dashed')
})

test('every series has a unit label', () => {
  for (const series of CHART_SERIES) {
    assert.ok(series.unit.startsWith('₹'))
    assert.ok(['solid', 'dashed', 'dotted'].includes(series.line))
  }
})

test('chart purity factors stay in sync with the quote-card factors', () => {
  // Guards against a second hard-coded purity table drifting from the cards
  // (a generated 20/24 for 18K was the original bug).
  for (const [label, factor] of Object.entries(KARAT_FACTORS)) {
    const series = CHART_SERIES.find((item) => item.value === label)
    assert.ok(series, `${label} has a chart series`)
    assert.equal(series.factor, factor)
    assert.equal(series.unit, '₹ / 10 g')
  }
  const silver = CHART_SERIES.find((item) => item.value === SILVER_KARAT)
  assert.ok(silver, 'silver has a chart series')
  assert.equal(silver.factor, 1)
  assert.equal(silver.unit, '₹ / kg')
})
