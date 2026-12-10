<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

import { useTheme } from '../composables/useTheme.js'
import { buildChartOption } from '../utils/chartOption.js'

const props = defineProps({
  labels: { type: Array, default: () => [] },
  values: { type: Array, default: () => [] },
  name: { type: String, default: '24K' },
  unit: { type: String, default: '₹ / 10 g' },
  line: { type: String, default: 'solid' },
  describedby: { type: String, default: undefined },
})

const chartContainer = ref(null)
let chartInstance = null
let echartsModule = null
let visibilityObserver = null
let resizeObserver = null
let resizeTimer = null
let crosshairIndex = -1

const { theme } = useTheme()
const isDark = computed(() => theme.value === 'dark')

const pointCount = computed(
  () => props.values.filter((value) => Number.isFinite(Number(value)) && Number(value) > 0).length,
)

function currentOption() {
  return buildChartOption({
    labels: props.labels,
    values: props.values,
    name: props.name,
    unit: props.unit,
    lineStyle: props.line,
    dark: isDark.value,
    narrow: (chartContainer.value?.clientWidth ?? window.innerWidth) < 480,
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  })
}

async function ensureEchartsModule() {
  if (!echartsModule) {
    // The setup module registers only the pieces this chart uses, so the rest
    // of ECharts is not shipped. Static imports there keep it tree-shakeable.
    // Await the import first: the promise itself has no `.default`.
    const module = await import('../composables/echartsSetup.js')
    echartsModule = module.default ?? module
  }
  return echartsModule
}

async function initChart() {
  if (chartInstance || !chartContainer.value) return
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
    if (option) chartInstance.setOption(option, { notMerge: true })
  } catch (error) {
    // ECharts failed to load; the chart panel's empty state remains.
    console.error('Chart init failed:', error)
  }
}

function updateChart() {
  if (!chartInstance) {
    initChart()
    return
  }
  const option = currentOption()
  if (option) chartInstance.setOption(option, { notMerge: true })
}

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

function showPoint(index) {
  if (!chartInstance || pointCount.value === 0) return
  const clamped = Math.min(pointCount.value - 1, Math.max(0, index))
  crosshairIndex = clamped
  chartInstance.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: clamped })
}

function hidePoint() {
  crosshairIndex = -1
  chartInstance?.dispatchAction({ type: 'hideTip' })
}

function onKeydown(event) {
  if (!chartInstance) return
  const step = event.shiftKey ? 10 : 1
  const last = pointCount.value - 1
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    showPoint(crosshairIndex < 0 ? 0 : crosshairIndex + step)
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    showPoint(crosshairIndex < 0 ? last : crosshairIndex - step)
  } else if (event.key === 'Home') {
    event.preventDefault()
    showPoint(0)
  } else if (event.key === 'End') {
    event.preventDefault()
    showPoint(last)
  } else if (event.key === 'Escape') {
    hidePoint()
  }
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
  () => [props.labels, props.values, props.name, isDark.value],
  () => updateChart(),
  { deep: true },
)
</script>

<template>
  <div>
    <div v-if="!labels.length" class="chart-placeholder">
      <svg
        width="30"
        height="30"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M3 3v18h18" />
        <path d="M7 14l4-4 4 2 5-6" />
      </svg>
      <span>No saved prices for this range yet.</span>
    </div>
    <div
      v-else
      ref="chartContainer"
      class="chart-wrap"
      tabindex="0"
      role="group"
      :aria-label="`Price history, ${name} in ${unit}. Use arrow keys to inspect readings.`"
      :aria-describedby="describedby"
      @keydown="onKeydown"
      @blur="hidePoint"
    ></div>
  </div>
</template>

<style scoped>
.chart-wrap {
  touch-action: pan-y;
}

.chart-wrap:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
  border-radius: 8px;
}
</style>
