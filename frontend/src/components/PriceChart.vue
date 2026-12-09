<script setup>
import { computed, onMounted, onUnmounted, watch, ref } from 'vue'
import { useTheme } from '../composables/useTheme'
import { buildChartOption, chartLineColors } from '../utils/chartOption.js'

const props = defineProps({
  labels: { type: Array, default: () => [] },
  goldData: { type: Array, default: () => [] },
  silverData: { type: Array, default: () => [] },
})

const chartContainer = ref(null)
let chartInstance = null
let echartsModule = null
let visibilityObserver = null

const { theme } = useTheme()
const isDark = computed(() => theme.value === 'dark')
// Series and legend colours follow the theme; hardcoded values left the dark
// chart with a dim gold line and a legend that did not match the chart.
const lines = computed(() => chartLineColors(isDark.value))
const goldLine = computed(() => lines.value.gold)
const silverLine = computed(() => lines.value.silver)

function currentOption() {
  return buildChartOption({
    labels: props.labels,
    goldData: props.goldData,
    silverData: props.silverData,
    dark: isDark.value,
    narrow: (chartContainer.value?.clientWidth ?? window.innerWidth) < 480,
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  })
}

function ensureEchartsModule() {
  if (!echartsModule) {
    // The setup module registers only the line chart, grid, tooltip and legend,
    // so the rest of ECharts is not shipped. It must use static imports there:
    // a namespace import cannot be tree-shaken.
    echartsModule = (import('../composables/echartsSetup.js')).default
  }
  return echartsModule
}

async function initChart() {
  if (chartInstance) return
  if (!chartContainer.value) return
  const el = chartContainer.value
  if (el.clientWidth === 0 || el.clientHeight === 0) {
    setTimeout(initChart, 100)
    return
  }
  try {
    const module = await ensureEchartsModule()
    chartInstance = module.init(el)
    observeSize(el)
    const option = currentOption()
    if (option) {
      chartInstance.setOption(option, { notMerge: true })
    }
  } catch (e) {
    // ECharts failed to load; the placeholder remains visible.
    console.error('Chart init failed:', e)
  }
}

function updateChart() {
  if (!chartInstance) {
    initChart()
    return
  }
  const opt = currentOption()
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

function startVisibilityObserver() {
  if (typeof IntersectionObserver === 'undefined' || !chartContainer.value) return
  visibilityObserver = new IntersectionObserver(
    (entries) => {
      if (entries[0].isIntersecting) {
        visibilityObserver?.disconnect()
        initChart()
      }
    },
    { rootMargin: '200px' },
  )
  visibilityObserver.observe(chartContainer.value)
}

onMounted(() => {
  window.addEventListener('resize', handleResize)
  // Defer ECharts load until the chart is within 200px of the viewport.
  startVisibilityObserver()
})

onUnmounted(() => {
  window.removeEventListener('resize', handleResize)
  if (resizeTimer) clearTimeout(resizeTimer)
  resizeObserver?.disconnect()
  resizeObserver = null
  visibilityObserver?.disconnect()
  visibilityObserver = null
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
