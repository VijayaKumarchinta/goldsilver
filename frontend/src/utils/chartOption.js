import { formatIST, formatISTDateTime, parseTimestamp, relativeAge } from './time.js'
import { money } from './format.js'
import { KARAT_FACTORS, SILVER_KARAT } from './quoteConvert.js'

// The ECharts option is a pure value: same inputs, same object. One series is
// shown at a time (§8.3), so the option describes a single y-axis line.

export const CHART_SERIES = [
  { value: '24K', factor: KARAT_FACTORS['24K'], unit: '₹ / 10 g', line: 'solid' },
  { value: '22K', factor: KARAT_FACTORS['22K'], unit: '₹ / 10 g', line: 'dashed' },
  { value: '18K', factor: KARAT_FACTORS['18K'], unit: '₹ / 10 g', line: 'dotted' },
  { value: SILVER_KARAT, factor: 1, unit: '₹ / kg', line: 'solid' },
]

export function seriesColor(name, dark) {
  const palette = {
    '24K': dark ? '#E3B445' : '#7A5200',
    '22K': dark ? '#F0CC70' : '#A67C1A',
    '18K': dark ? '#C9A46A' : '#8A6B33',
    999: dark ? '#B7C0CB' : '#566572',
  }
  return palette[name] || (dark ? '#B7C0CB' : '#566572')
}

export function buildChartOption({
  labels = [],
  values = [],
  name = '24K',
  unit = '₹ / 10 g',
  lineStyle = 'solid',
  dark = false,
  narrow = false,
  reducedMotion = false,
  maxPoints = 120,
}) {
  const axisLine = dark ? '#332D22' : '#E8E3D8'
  const axisLabel = dark ? '#A39C8E' : '#736F66'
  const panel = dark ? '#17140F' : '#FFFEFA'
  const ink = dark ? '#F1EEE7' : '#24231F'
  const color = seriesColor(name, dark)

  const points = labels
    .map((label, index) => {
      const value = Number(values[index])
      if (!Number.isFinite(value) || value <= 0) return null
      const time = parseTimestamp(label)?.getTime() ?? Date.parse(label)
      if (!Number.isFinite(time)) return null
      return [time, value]
    })
    .filter(Boolean)

  if (!points.length) return null

  const latest = points[points.length - 1]
  const first = points[0]

  const numeric = points.map((point) => point[1])
  const lo = Math.min(...numeric)
  const hi = Math.max(...numeric)
  const pad = Math.max((hi - lo) * 0.15, hi * 0.002)
  // Align the axis to a round tick so every gridline is evenly spaced; letting
  // ECharts pick from an unaligned max produced a cramped pair of labels.
  const rawStep = Math.max((hi - lo + pad * 2) / 4, hi * 0.001)
  const power = 10 ** Math.floor(Math.log10(rawStep))
  const norm = rawStep / power
  const nice = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10
  const interval = nice * power
  const min = Math.max(0, Math.floor((lo - pad) / interval) * interval)
  const max = Math.ceil((hi + pad) / interval) * interval

  const spanMs = latest[0] - first[0]
  const showDate = spanMs > 36 * 3600 * 1000
  const formatAxisLabel = (value) => {
    const text = formatIST(
      value,
      showDate
        ? { day: '2-digit', month: 'short' }
        : { hour: '2-digit', minute: '2-digit', hour12: true },
    )
    return text === '–' ? '' : text
  }

  // The end tag has to fit inside the plot area; phones get whole rupees.
  const decimals = narrow || unit.includes('kg') ? 0 : 2

  return {
    backgroundColor: 'transparent',
    animation: !reducedMotion,
    animationDuration: 400,
    grid: {
      left: narrow ? 62 : 76,
      right: narrow ? 76 : 122,
      top: 22,
      bottom: 34,
    },
    legend: { show: false },
    tooltip: {
      trigger: 'axis',
      backgroundColor: panel,
      borderColor: axisLine,
      borderWidth: 1,
      padding: [8, 10],
      textStyle: { color: ink, fontSize: 12, fontFamily: 'Geist, system-ui, sans-serif' },
      extraCssText: 'box-shadow: 0 6px 20px rgba(0,0,0,0.12); border-radius: 8px;',
      axisPointer: {
        type: 'line',
        lineStyle: { color: axisLabel, type: 'dashed', width: 1 },
      },
      formatter: (params) => {
        const param = Array.isArray(params) ? params[0] : params
        if (!param) return ''
        const point = param.value
        const stamp = Array.isArray(point) ? point[0] : null
        const value = Array.isArray(point) ? Number(point[1]) : Number(param.value)
        if (!Number.isFinite(value)) return ''
        const change = latest[1] ? ((value - latest[1]) / latest[1]) * 100 : 0
        const sign = change >= 0 ? '+' : '−'
        return `<div style="font-size:12px;line-height:1.5">
          <div style="font-weight:650;margin-bottom:4px">${name} · ${unit}</div>
          <div style="font-family:Geist Mono,Consolas,monospace;font-size:13px">${money(value, decimals)}</div>
          <div style="color:${axisLabel};font-size:11px">${formatISTDateTime(stamp, {
            weekday: 'short',
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
          })} IST · ${relativeAge(stamp)}</div>
          <div style="color:${axisLabel};font-size:11px">${sign}${Math.abs(change).toFixed(2)}% vs latest</div>
        </div>`
      },
    },
    xAxis: {
      type: 'time',
      boundaryGap: false,
      axisLine: { lineStyle: { color: axisLine } },
      axisTick: { show: false },
      axisLabel: {
        color: axisLabel,
        fontSize: 10,
        fontFamily: 'Geist Mono, Consolas, monospace',
        hideOverlap: true,
        formatter: formatAxisLabel,
      },
      splitLine: { show: false },
    },
    yAxis: {
      type: 'value',
      min,
      max,
      interval,
      axisLine: { show: false },
      axisTick: { show: false },
              axisLabel: {
          color: axisLabel,
          fontSize: 10,
          fontFamily: 'Geist Mono, Consolas, monospace',
          formatter: (value) =>
            `₹${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`,
        },
      splitLine: {
        lineStyle: { color: axisLine, type: 'dashed', opacity: 0.7 },
      },
    },
    series: [
      {
        name: `${name} · ${unit}`,
        type: 'line',
        smooth: 0.25,
        symbol: 'circle',
        symbolSize: 4,
        showSymbol: points.length <= 15,
        emphasis: { focus: 'series' },
        sampling: points.length > maxPoints ? 'lttb' : undefined,
        lineStyle: { color, width: 2, type: lineStyle },
        itemStyle: { color },
        areaStyle: { color, opacity: 0.14 },
        // The latest-price tag: pinned to the end of the line in series colour.
        endLabel: {
          show: true,
          color,
          fontSize: 10,
          fontFamily: 'Geist Mono, Consolas, monospace',
          formatter: (param) => money(param.value?.[1], decimals),
        },
        markPoint: {
          symbol: 'circle',
          symbolSize: 8,
          silent: true,
          label: { show: false },
          itemStyle: { color, borderColor: panel, borderWidth: 2 },
          data: [{ coord: latest }],
        },
        data: points,
      },
    ],
  }
}
