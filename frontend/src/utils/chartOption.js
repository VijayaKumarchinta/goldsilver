import { formatIST, formatISTDateTime, parseTimestamp } from './time.js'

// The ECharts option is a pure value: same inputs, same object. Keeping it out
// of the component lets the chart lifecycle stay small and the option testable.

export function chartLineColors(dark) {
  return {
    gold: dark ? '#d7aa55' : '#a8741a',
    silver: dark ? '#a8b0bb' : '#6b7280',
  }
}

export function buildChartOption({
  labels = [],
  goldData = [],
  silverData = [],
  dark = false,
  narrow = false,
  reducedMotion = false,
}) {
  const axisLine = dark ? '#252c37' : '#e5e7eb'
  const axisLabel = dark ? '#929ba8' : '#6b7280'
  const goldLabel = dark ? '#d7aa55' : '#815515'
  const silverLabel = dark ? '#b5beca' : '#555f6e'
  const lines = chartLineColors(dark)

  // A time axis keeps real gaps (for example while the free instance slept)
  // proportional. A category axis gives a 5-minute and a 40-minute gap the
  // same width and distorts the trend.
  const pointTime = (i) => parseTimestamp(labels[i])?.getTime() ?? labels[i]
  const goldSeries = goldData.map((v, i) => [pointTime(i), v])
  const silverSeries = silverData.map((v, i) => [pointTime(i), v])

  if (!goldSeries.length) {
    return null
  }

  // Fit the axes to the data instead of anchoring at zero, otherwise a day of
  // small moves is drawn as one flat line against 0-1,26,000.
  const numeric = (series) => series.map((d) => d[1]).filter((v) => Number.isFinite(v) && v > 0)
  function rangeFor(values, fallback, step) {
    if (!values.length) return { min: fallback, max: fallback * 1.1 }
    const lo = Math.min(...values)
    const hi = Math.max(...values)
    const pad = Math.max((hi - lo) * 0.15, hi * 0.002)
    return {
      min: Math.max(0, Math.floor((lo - pad) / step) * step),
      max: Math.ceil((hi + pad) / step) * step,
    }
  }
  const goldRange = rangeFor(numeric(goldSeries), 10000, 100)
  const silverRange = rangeFor(numeric(silverSeries), 100, 0.5)

  const firstTime = parseTimestamp(labels[0])
  const lastTime = parseTimestamp(labels[labels.length - 1])
  const spanMs = firstTime && lastTime ? lastTime.getTime() - firstTime.getTime() : 0
  const showDate = spanMs > 36 * 3600 * 1000

  function formatAxisLabel(value) {
    const text = formatIST(value, showDate
      ? { day: '2-digit', month: 'short' }
      : { hour: '2-digit', minute: '2-digit', hour12: true })
    return text === '–' ? '' : text
  }

  return {
    backgroundColor: 'transparent',
    animation: !reducedMotion,
    // Narrow phones need the fixed gutters back for the plot area; the axis
    // labels still fit at 11px with these smaller insets.
    grid: {
      left: narrow ? 52 : 62,
      right: narrow ? 48 : 58,
      top: 42,
      bottom: 40,
    },
    // Y-axis names label each series. A legend is added as visible, non-color
    // composable text in the chart area so viewers relying on anything beyond
    // colour can tell the lines apart; it duplicates the axis names only.
    legend: { show: false },
    tooltip: {
      trigger: 'axis',
      backgroundColor: dark ? '#1a212b' : '#ffffff',
      borderColor: dark ? '#252c37' : '#e5e7eb',
      textStyle: { color: dark ? '#e8eaee' : '#111827', fontSize: 12 },
      extraCssText: 'box-shadow: 0 4px 12px rgba(0,0,0,0.08); border-radius: 8px;',
      formatter: (params) => {
        if (!params || !params.length) return ''
        const goldParam = params.find((item) => item.seriesName === 'Gold (₹ / 10 g)')
        const silverParam = params.find((item) => item.seriesName === 'Silver (₹ / g)')
        const point = params[0].value
        const stamp = Array.isArray(point) ? point[0] : (params[0].axisValue ?? params[0].name ?? '')
        const t = formatISTDateTime(stamp, {
          weekday: 'short',
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        })
        const seriesValue = (param) => {
          const raw = Array.isArray(param?.value) ? param.value[1] : param?.value
          return Number(raw ?? 0)
        }
        const goldVal = seriesValue(goldParam)
        const silverVal = seriesValue(silverParam)
        return `<div style="font-size:12px;padding:4px 2px">
          <div style="font-weight:700;margin-bottom:6px">${t} IST</div>
          <div style="color:${goldLabel}">Gold ₹${goldVal.toLocaleString('en-IN')} / 10 g</div>
          <div style="color:${silverLabel}">Silver ₹${silverVal.toLocaleString('en-IN')} / g</div>
        </div>`
      },
    },
    xAxis: {
      type: 'time',
      axisLine: { lineStyle: { color: axisLine } },
      axisTick: { show: false },
      axisLabel: {
        color: axisLabel,
        fontSize: 11,
        fontFamily: 'Segoe UI, Arial, system-ui, sans-serif',
        hideOverlap: true,
        formatter: (value) => formatAxisLabel(value),
      },
      splitLine: { show: false },
    },
    yAxis: [
      {
        type: 'value',
        name: 'Gold (₹ / 10 g)',
        nameTextStyle: { color: goldLabel, fontSize: 11, fontWeight: 500, align: 'left' },
        position: 'left',
        min: goldRange.min,
        max: goldRange.max,
        splitNumber: 4,
        axisLine: { lineStyle: { color: axisLine } },
        axisTick: { show: false },
        axisLabel: {
          color: axisLabel,
          fontSize: 11,
          fontFamily: 'Segoe UI, Arial, system-ui, sans-serif',
          formatter: (v) => Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 }),
        },
        splitLine: {
          lineStyle: { color: dark ? '#252c37' : '#e5e7eb', type: 'dashed' },
        },
      },
      {
        type: 'value',
        name: 'Silver (₹ / g)',
        nameTextStyle: { color: silverLabel, fontSize: 11, fontWeight: 500, align: 'right' },
        position: 'right',
        min: silverRange.min,
        max: silverRange.max,
        splitNumber: 4,
        axisLine: { lineStyle: { color: axisLine } },
        axisTick: { show: false },
        axisLabel: {
          color: axisLabel,
          fontSize: 11,
          fontFamily: 'Segoe UI, Arial, system-ui, sans-serif',
          formatter: (v) => Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 }),
        },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: 'Gold (₹ / 10 g)',
        type: 'line',
        smooth: 0.35,
        symbol: 'circle',
        symbolSize: 5,
        // A single saved reading has no line segment; show the point instead.
        showSymbol: goldSeries.length <= 15,
        emphasis: { focus: 'series' },
        lineStyle: { color: lines.gold, width: 2.5 },
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: dark ? 'rgba(212,160,74,0.25)' : 'rgba(168,116,26,0.15)' },
              { offset: 1, color: 'transparent' },
            ],
          },
        },
        data: goldSeries,
        yAxisIndex: 0,
      },
      {
        name: 'Silver (₹ / g)',
        type: 'line',
        smooth: 0.35,
        symbol: 'circle',
        symbolSize: 4,
        showSymbol: silverSeries.length <= 15,
        emphasis: { focus: 'series' },
        lineStyle: { color: lines.silver, width: 2, type: 'dashed' },
        data: silverSeries,
        yAxisIndex: 1,
      },
    ],
  }
}
