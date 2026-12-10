<script setup>
import { computed } from 'vue'

// Small decorative trend line for a quote card. The values are also present in
// the chart and table, so the SVG itself is hidden from assistive tech.
const props = defineProps({
  values: { type: Array, default: () => [] },
  color: { type: String, default: 'var(--gold)' },
})

const WIDTH = 120
const HEIGHT = 32
const PAD = 3

const points = computed(() =>
  props.values
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value)),
)

const geometry = computed(() => {
  const values = points.value
  if (!values.length) return null
  // A single reading has no line to draw. A thin baseline with the tip at the
  // right still reads as "one point so far" instead of a stray dash.
  if (values.length === 1) {
    const y = HEIGHT / 2
    return {
      line: `${PAD},${y} ${WIDTH - PAD},${y}`,
      area: '',
      tip: [WIDTH - PAD, y],
      flat: true,
    }
  }
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || Math.max(Math.abs(max), 1) * 0.01
  const x = (i) =>
    values.length === 1
      ? WIDTH / 2
      : PAD + (i / (values.length - 1)) * (WIDTH - PAD * 2)
  const y = (value) =>
    HEIGHT - PAD - ((value - min) / span) * (HEIGHT - PAD * 2)
  const coords = values.map((value, i) => [x(i), y(value)])
  const line = coords.map(([px, py]) => `${px.toFixed(2)},${py.toFixed(2)}`).join(' ')
  const area = `M${coords[0][0].toFixed(2)},${HEIGHT} ${coords
    .map(([px, py]) => `L${px.toFixed(2)},${py.toFixed(2)}`)
    .join(' ')} L${coords[coords.length - 1][0].toFixed(2)},${HEIGHT} Z`
  return { line, area, tip: coords[coords.length - 1] }
})
</script>

<template>
  <svg
    v-if="geometry"
    class="sparkline"
    :viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
    preserveAspectRatio="none"
    aria-hidden="true"
    focusable="false"
  >
    <path v-if="geometry.area" :d="geometry.area" :style="{ fill: color }" fill-opacity="0.12" stroke="none" />
    <polyline
      :points="geometry.line"
      fill="none"
      :style="{ stroke: color }"
      :stroke-dasharray="geometry.flat ? '3 5' : undefined"
      :opacity="geometry.flat ? 0.55 : 1"
      stroke-width="1.6"
      stroke-linecap="round"
      stroke-linejoin="round"
      vector-effect="non-scaling-stroke"
    />
    <circle :cx="geometry.tip[0]" :cy="geometry.tip[1]" r="2.4" :style="{ fill: color }" />
  </svg>
</template>

<style scoped>
.sparkline {
  display: block;
  width: 100%;
  height: 32px;
  overflow: visible;
}
</style>
