<script setup>
import { computed, onUnmounted, ref, toRef, watch } from 'vue'

import SegmentedControl from './SegmentedControl.vue'
import QuoteSparkline from './QuoteSparkline.vue'
import { useQuoteCard } from '../composables/useQuoteCard.js'
import { money, pct } from '../utils/format.js'

const props = defineProps({
  metal: { type: String, required: true }, // 'gold' | 'silver'
  quote: { type: Object, default: null },
  day: { type: Object, default: null },
  // Gold only: the backend's 24K/22K/18K rows from /api/prices/purity.
  purity: { type: Array, default: () => [] },
  unit: { type: String, default: 'g10' },
  taxPercent: { type: Number, default: null },
  // Recent readings for the sparkline, per 10 g from the live feed.
  spark: { type: Array, default: () => [] },
})

const emit = defineEmits(['calculate'])

// Card-local karat state (gold only). Silver has no karat switch.
const karat = ref(props.metal === 'gold' ? '24K' : '999')

const {
  title,
  headlineValue,
  landedValue,
  unitLabel,
  change,
  changeDirection,
  dayRange,
  rangePosition,
  sparkValues,
  karatLabel,
  karatOptions,
} = useQuoteCard({
  metal: props.metal,
  quote: toRef(props, 'quote'),
  day: toRef(props, 'day'),
  purity: toRef(props, 'purity'),
  karat,
  unit: toRef(props, 'unit'),
  taxPercent: toRef(props, 'taxPercent'),
  spark: toRef(props, 'spark'),
})

const announcement = ref('')
const flash = ref('')
let flashTimer = null

// Announce a user-initiated purity change; live pushes stay silent (§23.2).
function onKaratChange(value) {
  karat.value = value
  if (headlineValue.value !== null) {
    announcement.value = `${title.value} ${karatLabel.value}, ${money(headlineValue.value)} ${unitLabel.value}`
  }
}

// Flash the price only when the value actually changes, never on first paint.
watch(headlineValue, (next, previous) => {
  if (next === null || previous === null || next === previous) return
  flash.value = next > previous ? 'flash-up' : 'flash-down'
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => {
    flash.value = ''
  }, 600)
})

onUnmounted(() => clearTimeout(flashTimer))

const priceOptions = computed(() => karatOptions.value.map((k) => ({ value: k, label: k })))
const seriesColor = computed(() => (props.metal === 'gold' ? 'var(--gold)' : 'var(--silver)'))
const moveGlyph = computed(() => (changeDirection.value === 'down' ? '▼' : changeDirection.value === 'up' ? '▲' : '■'))
const rangeLow = computed(() => (dayRange.value ? money(dayRange.value.low, 0) : null))
const rangeHigh = computed(() => (dayRange.value ? money(dayRange.value.high, 0) : null))
const unitShort = computed(() => (unitLabel.value === 'per 10 g' ? '10 g' : 'g'))
</script>

<template>
  <article class="quote-card" :class="metal">
    <header class="quote-head">
      <h2 class="quote-metal">{{ title }}</h2>
      <SegmentedControl
        v-if="priceOptions.length"
        :model-value="karat"
        :options="priceOptions"
        label="Gold purity"
        name="gold-purity"
        @update:model-value="onKaratChange"
      />
      <span v-else class="quote-purity">{{ karatLabel }}</span>
    </header>

    <p class="sr-only" aria-live="polite">{{ announcement }}</p>

    <div class="quote-price-row">
      <p class="quote-price">
        <span v-if="headlineValue !== null" class="quote-price-value" :class="flash">{{ money(headlineValue) }}</span>
        <template v-else>
          <span class="quote-price-value" aria-hidden="true">–</span>
          <span class="sr-only">{{ title }} price unavailable</span>
        </template>
        <span class="quote-price-unit">{{ unitLabel }}</span>
      </p>
      <p v-if="change !== null" class="quote-move" :class="changeDirection">
        <span class="quote-move-glyph" aria-hidden="true">{{ moveGlyph }}</span>
        <span>{{ pct(change) }}</span>
        <span class="quote-move-label">today</span>
      </p>
    </div>

    <QuoteSparkline v-if="sparkValues.length > 1" :values="sparkValues" :color="seriesColor" />
    <p v-else class="quote-spark-wait">Trend builds as live readings arrive</p>

    <div class="quote-landed">
      <p class="quote-landed-label">Estimated landed <span>· {{ unitLabel }}</span></p>
      <p class="quote-landed-value data">{{ money(landedValue, 0) }}</p>
      <p class="quote-landed-note">Spot plus import duty and GST. Making charges excluded.</p>
    </div>

    <div v-if="dayRange" class="quote-range">
      <div class="quote-range-head">
        <span>Today's range</span>
        <span class="data">{{ rangeLow }} – {{ rangeHigh }} <small>/ {{ unitShort }}</small></span>
      </div>
      <div class="quote-range-track" aria-hidden="true">
        <span v-if="rangePosition !== null" class="quote-range-marker" :style="{ left: `${rangePosition}%` }"></span>
      </div>
    </div>
    <p v-else class="quote-range-missing">Range unavailable</p>

    <button
      type="button"
      class="quote-calc"
      @click="emit('calculate', { metal, purity: karat })"
    >
      Calculate for any weight
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M9 6l6 6-6 6" />
      </svg>
    </button>

    <p class="quote-footnote">
      Indicative spot conversion. See
      <a href="#calculation">how this is calculated</a> for the full breakdown.
    </p>
  </article>
</template>

<style scoped>
.quote-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 22px 24px;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel-glass);
  backdrop-filter: blur(8px);
  box-shadow: var(--shadow);
}

.quote-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 44px;
}

.quote-metal {
  margin: 0;
  color: var(--ink);
  font-family: var(--font-display);
  font-size: 24px;
  font-weight: 400;
  letter-spacing: -0.01em;
  line-height: 1;
}

.quote-purity {
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 2px 9px;
  border: 1px solid var(--line);
  border-radius: 6px;
  color: var(--ink-2);
  font-family: var(--font-data);
  font-size: 11px;
  font-weight: 600;
}

.quote-price-row {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 6px 14px;
}

.quote-price {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  min-width: 0;
}

.quote-price-value {
  display: inline-block;
  padding: 2px 4px;
  margin-left: -4px;
  border-radius: 6px;
  color: var(--ink);
  font-size: clamp(34px, 4.2vw, 46px);
  font-weight: 600;
  letter-spacing: -0.035em;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum" 1;
}

.quote-price-value.flash-up {
  animation: flashUp 600ms ease-out;
}

.quote-price-value.flash-down {
  animation: flashDown 600ms ease-out;
}

@keyframes flashUp {
  from {
    background: var(--up-bg);
  }
  to {
    background: transparent;
  }
}

@keyframes flashDown {
  from {
    background: var(--down-bg);
  }
  to {
    background: transparent;
  }
}

.quote-price-unit {
  color: var(--mute);
  font-size: 12px;
  font-weight: 550;
}

.quote-move {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin: 0 0 6px;
  color: var(--mute);
  font-family: var(--font-data);
  font-size: 12px;
  font-weight: 500;
}

.quote-move.up {
  color: var(--up);
}

.quote-move.down {
  color: var(--down);
}

.quote-move-glyph {
  font-size: 10px;
}

.quote-move-label {
  color: var(--mute);
  font-family: var(--font-ui);
  font-size: 11px;
}

.quote-landed {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--gold-soft) 45%, var(--panel));
}

.silver .quote-landed {
  background: color-mix(in srgb, var(--silver-soft) 45%, var(--panel));
}

.quote-landed-label {
  margin: 0;
  color: var(--ink-2);
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.quote-landed-label span {
  color: var(--mute);
  font-weight: 500;
  text-transform: none;
  letter-spacing: 0;
}

.quote-landed-value {
  margin: 0;
  color: var(--ink);
  font-size: 25px;
  font-weight: 500;
  letter-spacing: -0.02em;
  line-height: 1.15;
}

.quote-landed-note {
  margin: 2px 0 0;
  color: var(--mute);
  font-size: 10px;
}

.quote-spark-wait {
  display: flex;
  align-items: center;
  min-height: 32px;
  margin: 0;
  color: var(--mute);
  font-size: 10px;
}

.quote-range {
  display: grid;
  gap: 6px;
}

.quote-range-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 2px 10px;
  color: var(--mute);
  font-size: 11px;
}

.quote-range-head > span:first-child {
  white-space: nowrap;
}

.quote-range-head .data {
  margin-left: auto;
  color: var(--ink-2);
  font-size: 10px;
  white-space: nowrap;
}

.quote-range-head small {
  color: var(--mute);
  font-size: 10px;
}

.quote-range-track {
  position: relative;
  height: 4px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--chip);
}

.quote-range-marker {
  position: absolute;
  top: 50%;
  width: 9px;
  height: 9px;
  border: 2px solid var(--panel);
  border-radius: 50%;
  background: var(--ink);
  transform: translate(-50%, -50%);
  box-shadow: 0 0 0 1px var(--line-strong);
}

.quote-range-missing {
  margin: 0;
  color: var(--mute);
  font-size: 11px;
}

.quote-calc {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 44px;
  margin-top: auto;
  padding: 10px 14px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--ink);
  font-size: 12px;
  font-weight: 650;
  transition: background 0.16s ease, border-color 0.16s ease;
}

.quote-calc:hover {
  border-color: var(--ink-2);
  background: var(--bg);
}

.quote-footnote {
  margin: 0;
  color: var(--mute);
  font-size: 10px;
  line-height: 1.5;
}

.quote-footnote a {
  color: var(--ink-2);
  text-underline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  .quote-price-value.flash-up {
    animation: none;
    background: var(--up-bg);
  }

  .quote-price-value.flash-down {
    animation: none;
    background: var(--down-bg);
  }
}

@media (max-width: 1080px) {
  /* Two narrow cards wrap the movement under the price on one card but not
     the other; stack it on both so the pair stays symmetrical. */
  .quote-price-row {
    align-items: flex-start;
    flex-direction: column;
    gap: 2px;
  }

  .quote-move {
    margin-bottom: 0;
  }
}

@media (max-width: 480px) {
  .quote-card {
    padding: 18px 18px;
  }

  .quote-price-value {
    font-size: 34px;
  }

  .quote-head {
    align-items: flex-start;
    flex-direction: column;
    gap: 8px;
  }
}
</style>
