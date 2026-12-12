<script setup>
import { computed } from 'vue'
import { money } from '../utils/format.js'

// Market context before the quote cards, in INR only (§6). USD prices and the
// USD/INR rate are backend concerns and never appear here.
const props = defineProps({
  gold24k: { type: Number, default: null },
  gold22k: { type: Number, default: null },
  silverKg: { type: Number, default: null },
  source: { type: String, default: 'gold-api.com' },
})

const cells = computed(() => [
  { label: 'Gold 24K · per 10 g', value: money(props.gold24k, 0) },
  { label: 'Gold 22K · per 10 g', value: money(props.gold22k, 0) },
  { label: 'Silver 999 · per kg', value: money(props.silverKg, 0) },
])
</script>

<template>
  <section class="market-strip" aria-label="Market overview">
    <div v-for="cell in cells" :key="cell.label" class="market-cell">
      <span class="market-label">{{ cell.label }}</span>
      <span class="market-value data">{{ cell.value }}</span>
    </div>
    <div class="market-cell market-source">
      <span class="market-label">Price source</span>
      <span class="market-value market-source-value">{{ source }}</span>
    </div>
  </section>
</template>

<style scoped>
.market-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--line);
}

.market-cell {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
  padding: 14px 16px;
  background: var(--panel-glass);
  backdrop-filter: blur(8px);
}

.market-label {
  /* 10 px uppercase needs the stronger ink to clear 4.5:1 in the light theme. */
  color: var(--ink-2);
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.market-value {
  color: var(--ink);
  font-size: 17px;
  font-weight: 500;
  letter-spacing: -0.01em;
}

.market-source {
  justify-content: center;
}

.market-source-value {
  overflow: hidden;
  font-family: var(--font-ui);
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 900px) {
  .market-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 560px) {
  .market-strip {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
