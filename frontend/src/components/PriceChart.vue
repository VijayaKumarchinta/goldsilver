<script setup>
import { computed, onMounted, onUnmounted, watch, ref } from 'vue'
import { useTheme } from '../composables/useTheme'

const props = defineProps({
  labels: { type: Array, default: () => [] },
  goldData: { type: Array, default: () => [] },
  silverData: { type: Array, default: () => [] },
  live: { type: Boolean, default: false },
})

const chartContainer = ref(null)
let chartInstance = null
let echartsModule = null

const { theme } = useTheme()
const isDark = computed(() => theme.value === 'dark')
// Series and legend colours follow the theme; hardcoded values left the dark
// chart with a dim gold line and a legend that did not match the chart.
const goldLine = computed(() => (isDark.value ? '#d7aa55' : '#a8741a'))
const silverLine = computed(() => (isDark.value ? '#a8b0bb' : '#6b7280'))

function buildOption() {
  const dark = isDark.value
  const axisLine = dark ? '#252c37' : '#e5e7eb'
  const axisLabel = dark ? '#929ba8' : '#6b7280'
  const goldLabel = dark ? '#d7aa55' : '#815515'
  const silverLabel = dark ? '#b5beca' : '#555f6e'

  // A time axis keeps real gaps (for example while the free instance slept)
  // proportional. A category axis gives a 5-minute and a 40-minute gap the
  // same width and distorts the trend.
  const pointTime = (i) => parseDate(props.labels[i])?.getTime() ?? props.labels[i]
  const goldSeries = props.goldData.map((v, i) => [pointTime(i), v])
  const silverSeries = props.silverData.map((v, i) => [pointTime(i), v])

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

  function parseDate(value) {
    if (value === null || value === undefined) return null
    const date = new Date(Number.isFinite(value) ? value : String(value).replace(' ', 'T'))
    return Number.isNaN(date.getTime()) ? null : date
  }

  function formatTime(value) {
    const date = parseDate(value)
    if (!date) return value
    return date.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    })
  }

  function formatDateTime(value) {
    const date = parseDate(value)
    if (!date) return value
    return date.toLocaleString('en-IN', {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    })
  }

  const firstTime = parseDate(props.labels[0])
  const lastTime = parseDate(props.labels[props.labels.length - 1])
  const spanMs = firstTime && lastTime ? lastTime.getTime() - firstTime.getTime() : 0
  const showDate = spanMs > 36 * 3600 * 1000

  function formatAxisLabel(value) {
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return ''
    return date.toLocaleString('en-IN', showDate
      ? { day: '2-digit', month: 'short', timeZone: 'Asia/Kolkata' }
      : { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })
  }

  // Narrow phones need the fixed gutters back for the plot area; the axis
  // labels still fit at 11px with these smaller insets.
  const narrow = (chartContainer.value?.clientWidth ?? window.innerWidth) < 480

  return {
    backgroundColor: 'transparent',
    animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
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
        const t = formatDateTime(stamp)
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
        lineStyle: { color: goldLine.value, width: 2.5 },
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
        lineStyle: { color: silverLine.value, width: 2, type: 'dashed' },
        data: silverSeries,
        yAxisIndex: 1,
      },
    ],
  }
}

async function initChart() {
  if (chartInstance) return
  if (!chartContainer.value) return
  const el = chartContainer.value
  if (el.clientWidth === 0 || el.clientHeight === 0) {
    setTimeout(initChart, 100)
    return
  }
  if (chartInstance) {
    chartInstance.dispose()
    chartInstance = null
  }
  if (!echartsModule) {
    // The setup module registers only the line chart, grid, tooltip and legend,
    // so the rest of ECharts is not shipped. It must use static imports there:
    // a namespace import cannot be tree-shaken.
    echartsModule = (await import('../composables/echartsSetup.js')).default
  }
  chartInstance = echartsModule.init(el)
  observeSize(el)
  const option = buildOption()
  if (option) {
    chartInstance.setOption(option, { notMerge: true })
  }
}

function updateChart() {
  if (!chartInstance) {
    initChart()
    return
  }
  const opt = buildOption()
  if (opt) {
    chartInstance.setOption(opt, { notMerge: true })
  }
}

let resizeTimer = null
let resizeObserver = null

function observeSize(el) {
  if (typeof ResizeObserver === 'undefined') return
  resizeObserver?.disconnect()
  resizeObserver = new ResizeObserver(() => chartInstance?.resize())
  resizeObserver.observe(el)
}

function handleResize() {
  if (resizeTimer) clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    if (!chartInstance || !chartContainer.value) return
    chartInstance.resize()
    // Rebuild the option so the grid insets follow the new width.
    updateChart()
  }, 100)
}

onMounted(() => {
  initChart()
  window.addEventListener('resize', handleResize)
})

onUnmounted(() => {
  window.removeEventListener('resize', handleResize)
  if (resizeTimer) clearTimeout(resizeTimer)
  resizeObserver?.disconnect()
  resizeObserver = null
  if (chartInstance) {
    chartInstance.dispose()
    chartInstance = null
  }
})

watch(
  () => [props.goldData, props.silverData, props.labels, isDark.value],
  () => updateChart(),
  { deep: true }
)
</script>

<template>
  <div>
    <div v-if="!labels.length" class="chart-placeholder">
      <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 3v18h18"/>
        <path d="M7 14l4-4 4 2 5-6"/>
      </svg>
      <span>No historical data yet</span>
    </div>
    <div v-else ref="chartContainer" class="chart-wrap"></div>
    <div class="chart-legends">
      <span class="legend-row">
        <span class="legend-swatch" :style="{ background: goldLine }"></span>
        <span>Gold (₹ per 10 g)</span>
      </span>
      <span class="legend-row">
        <span class="legend-swatch legend-dashed" :style="{ borderTop: `2px dashed ${silverLine}` }"></span>
        <span>Silver (₹ per g)</span>
      </span>
    </div>
  </div>
</template>

<style scoped>
/* These rules live with the component that renders the legend. Declaring them
   in the parent's scoped block left the labels unstyled, so the two entries
   ran together as "Gold (Rs per 10 g)Silver (Rs per g)". */
.chart-legends {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 8px 0;
  color: var(--mute);
  font-size: 11px;
}

.legend-row { display: inline-flex; align-items: center; gap: 6px; }
.legend-swatch { width: 13px; height: 3px; border-radius: 2px; flex: none; }
</style>
