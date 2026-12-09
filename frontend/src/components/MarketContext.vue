<script setup>
import { computed } from 'vue'
import { formatISTTime } from '../utils/time.js'

const props = defineProps({
  usdInr: { type: Number, default: null },
  goldUsdOz: { type: Number, default: null },
  silverUsdOz: { type: Number, default: null },
  source: { type: String, default: 'gold-api.com' },
  capturedAt: { type: String, default: null },
})

const usdInrLabel = computed(() => {
  if (props.usdInr == null) return '–'
  return props.usdInr.toFixed(4)
})

const goldUsdOzLabel = computed(() => {
  if (props.goldUsdOz == null) return '–'
  return '$' + props.goldUsdOz.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
})

const silverUsdOzLabel = computed(() => {
  if (props.silverUsdOz == null) return '–'
  return '$' + props.silverUsdOz.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
})

const sourceTime = computed(() => {
  if (!props.capturedAt) return null
  return formatISTTime(props.capturedAt)
})
</script>

<template>
  <section class="market-context" aria-label="Market context">
    <div class="context-cell">
      <span class="context-label">USD / INR</span>
      <span class="context-value">{{ usdInrLabel }}</span>
    </div>
    <div class="context-cell">
      <span class="context-label">Gold · USD / oz</span>
      <span class="context-value">{{ goldUsdOzLabel }}</span>
    </div>
    <div class="context-cell">
      <span class="context-label">Silver · USD / oz</span>
      <span class="context-value">{{ silverUsdOzLabel }}</span>
    </div>
    <div class="context-cell context-source">
      <span class="context-label">Price source</span>
      <span class="context-value">{{ source }}</span>
      <span v-if="sourceTime" class="context-time">{{ sourceTime }} IST</span>
    </div>
  </section>
</template>

<style scoped>
.market-context {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--line);
  overflow: hidden;
}

.context-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  background: var(--panel);
}

.context-label {
  color: var(--mute);
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.1em;
}

.context-value {
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.context-source {
  align-items: flex-start;
}

.context-time {
  color: var(--mute);
  font-size: 10px;
}

@media (max-width: 900px) {
  .market-context {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 480px) {
  .market-context {
    grid-template-columns: 1fr;
  }
}
</style>
