<script setup>
import { computed, ref } from 'vue'

import {
  KARAT_FACTORS,
  SILVER_KARAT,
  cardBreakdown,
  karatBasePerGram,
  karatFactor,
} from '../utils/quoteConvert.js'
import { money, pct } from '../utils/format.js'
import { validateWeight } from '../utils/weight.js'

const props = defineProps({
  metal: { type: String, required: true }, // 'gold' | 'silver'
  quote: { type: Object, default: null },
  day: { type: Object, default: null },
  fx: { type: Number, default: null },
  // Gold only: the backend's 24K/22K/18K rows from /api/prices/purity.
  purity: { type: Array, default: () => [] },
})

const isGold = computed(() => props.metal === 'gold')
const title = computed(() => (isGold.value ? 'Gold' : 'Silver'))
const emoji = computed(() => (isGold.value ? '🥇' : '🥈'))
const KARATS = Object.keys(KARAT_FACTORS)

const karat = ref('24K')
const unit = ref('g10')
const weight = ref(10)
const announcement = ref('')

const karatLabel = computed(() => (isGold.value ? karat.value : SILVER_KARAT))

const purityRow = computed(() =>
  props.purity.find((row) => row.label === `Gold ${karat.value}`) || null,
)

// The 24K price is the converted spot price, the same one Telegram sends.
const spotPer10g = computed(() => {
  const value = Number(props.quote?.inr_10g)
  return Number.isFinite(value) ? value : null
})

const per10g = computed(() => {
  if (!isGold.value || karat.value === '24K') return spotPer10g.value
  // Prefer the backend's preprocessed per-lot when present, then fall back to
  // the simple purity factor so the card still makes sense with a partial
  // purity payload.
  const lot = Number(purityRow.value?.per_lot)
  if (Number.isFinite(lot)) return lot
  const factor = karatFactor(karat.value)
  return spotPer10g.value === null ? null : spotPer10g.value * factor
})

const perGram = computed(() => {
  if (isGold.value && karat.value !== '24K' && purityRow.value) {
    const gram = Number(purityRow.value.per_gram)
    if (Number.isFinite(gram)) return gram
  }
  return per10g.value === null ? null : per10g.value / 10
})

const change = computed(() => {
  const open = Number(props.quote?.open)
  if (!Number.isFinite(open) || open <= 0 || spotPer10g.value === null) return null
  return ((spotPer10g.value - open) / open) * 100
})

const changeClass = computed(() => {
  if (change.value === null || change.value === 0) return 'neutral'
  return change.value > 0 ? 'up' : 'down'
})

const stale = computed(() => props.quote?.feed_status !== 'LIVE')

// The backend range is per gram; convert it to the unit the card is showing
// so the range and the headline are always in the same unit.
const rangeText = computed(() => {
  const low = Number(props.day?.low_inr_per_gram)
  const high = Number(props.day?.high_inr_per_gram)
  if (!Number.isFinite(low) || !Number.isFinite(high)) return ''
  const scale = unit.value === 'g10' ? 10 : 1
  const suffix = unit.value === 'g10' ? 'per 10 g' : 'per g'
  return `Today so far ${money(low * scale)} – ${money(high * scale)} ${suffix}`
})

// Announce only user-initiated changes; the live feed must not read every
// price tick aloud. Weight changes are announced on commit, not each keystroke.
function announcePrice() {
  if (footerValue.value === null) return
  const per = unit.value === 'g10' ? 'per 10 grams' : 'per gram'
  announcement.value = `${title.value} ${karatLabel.value}, ${money(footerValue.value)} ${per}`
}

function announceWeight() {
  if (!karatBreakdown.value) return
  announcement.value = `${title.value} ${karatLabel.value}, ${weight.value} grams landed, ${money(karatBreakdown.value.landW)}`
}

function selectKarat(value) {
  karat.value = value
  announcePrice()
}

function setUnit(value) {
  unit.value = value
  announcePrice()
}

// The input keeps its own draft so an invalid entry is visible and explained
// instead of silently leaving the old weight in place.
const weightInput = ref('10')
const weightError = ref('')

function onWeightInput(event) {
  weightInput.value = event.target.value
  weightError.value = validateWeight(weightInput.value).error
}

// On blur an invalid entry snaps back to the weight the figures were computed
// from, so the field can never disagree with the price on screen.
function commitWeight() {
  const { value } = validateWeight(weightInput.value)
  if (value === null) {
    weightInput.value = String(weight.value)
    weightError.value = ''
    return
  }
  weight.value = value
  weightInput.value = String(value)
  weightError.value = ''
  announceWeight()
}

const footerWeightGrams = computed(() => weight.value)

const karatBreakdown = computed(() => {
  if (!props.quote || props.fx == null) return null
  return cardBreakdown(props.quote, props.fx, null, karatLabel.value, footerWeightGrams.value)
})

const footerPerUnit = computed(() => {
  if (per10g.value === null) return null
  return unit.value === 'g10' ? per10g.value : per10g.value / 10
})

const footerValue = computed(() => {
  if (footerPerUnit.value === null) return null
  if (unit.value === 'g' && karat.value !== '24K') {
    return karatBasePerGram(props.quote, props.fx, karat.value) ?? null
  }
  return footerPerUnit.value
})
</script>

<template>
  <article class="quote-card" :class="metal">
    <header class="quote-head">
      <div>
        <p class="quote-eyebrow"><span aria-hidden="true">{{ emoji }}</span> SPOT · {{ karatLabel }} · {{ unit === 'g10' ? '10 g' : '1 g' }}</p>
        <h2>{{ title }}</h2>
      </div>
      <span v-if="stale" class="quote-stale">Delayed</span>
    </header>

    <p class="sr-only" aria-live="polite">{{ announcement }}</p>

    <p class="quote-value">
      <span v-if="footerValue !== null">{{ money(footerValue) }}</span>
      <template v-else><span aria-hidden="true">–</span><span class="sr-only">{{ title }} price unavailable</span></template>
      <small>{{ unit === 'g10' ? 'per 10 g' : 'per g' }}</small>
    </p>

    <p class="quote-unit-row" role="group" :aria-label="`${title} price unit`">
      <span class="quote-unit-label">Unit</span>
      <button type="button" class="quote-unit-btn" :class="{ 'quote-unit-btn-active': unit === 'g' }" :aria-pressed="unit === 'g'" @click="setUnit('g')">per gram</button>
      <button type="button" class="quote-unit-btn" :class="{ 'quote-unit-btn-active': unit === 'g10' }" :aria-pressed="unit === 'g10'" @click="setUnit('g10')">per 10 grams</button>
    </p>

    <p class="quote-weight-row">
      <label class="quote-weight-label" :for="`${metal}-weight`">Weight</label>
      <input
        :id="`${metal}-weight`"
        type="number"
        class="quote-weight-input"
        min="0.1"
        step="0.1"
        :value="weightInput"
        :aria-describedby="weightError ? `${metal}-weight-unit ${metal}-weight-error` : `${metal}-weight-unit`"
        :aria-invalid="weightError ? 'true' : undefined"
        @input="onWeightInput"
        @change="commitWeight"
      />
      <span class="quote-weight-hint" :id="`${metal}-weight-unit`">grams</span>
      <span v-if="weightError" class="quote-weight-error" :id="`${metal}-weight-error`" role="alert">{{ weightError }}</span>
    </p>

    <p class="quote-change" :class="changeClass">
      <template v-if="change !== null">
        <strong>{{ pct(change) }}</strong>
        <span>today</span>
      </template>
    </p>

    <dl class="quote-facts">
      <div>
        <dt>Per gram</dt>
        <dd class="quote-fact-value">{{ perGram === null ? '–' : money(perGram) }}</dd>
      </div>
      <div v-if="rangeText">
        <dt>Day range</dt>
        <dd class="quote-fact-value">{{ rangeText }}</dd>
      </div>
    </dl>

    <dl v-if="karatBreakdown" class="quote-taxes">
      <div>
        <dt class="taxes-label">Includes</dt>
        <dd class="taxes-values">
          <span class="tax-line" data-baseline="true">
            <span class="tax-key">Ex-GST spot</span>
            <span class="tax-val">{{ money(karatBreakdown.baseW) }}</span>
          </span>
          <span class="tax-line" data-baseline="false">
            <span class="tax-key">Duty + GST</span>
            <span class="tax-val">{{ money(karatBreakdown.taxW) }}</span>
          </span>
          <span class="tax-line tax-line-total">
            <span class="tax-key">Landed incl. duty + GST</span>
            <span class="tax-val">{{ money(karatBreakdown.landW) }}</span>
          </span>
        </dd>
      </div>
    </dl>

    <div v-if="isGold" class="quote-karat-switch" role="group" aria-label="Gold purity">
      <button
        v-for="option in KARATS"
        :key="option"
        type="button"
        :aria-pressed="karat === option"
        @click="selectKarat(option)"
      >{{ option }}</button>
    </div>
  </article>
</template>

<style scoped>
.quote-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 20px 22px 18px;
  border: 1px solid var(--line);
  border-top: 3px solid var(--gold);
  border-radius: 11px;
  background: var(--panel);
}

.quote-card.silver { border-top-color: var(--silver); }

.quote-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.quote-eyebrow {
  margin: 0;
  color: var(--mute);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: .1em;
  text-transform: uppercase;
}

.quote-head h2 {
  margin: 4px 0 0;
  color: var(--ink);
  font-size: 15px;
  font-weight: 700;
}

.quote-stale {
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--gold-soft);
  color: var(--gold);
  font-size: 11px;
  font-weight: 750;
}

.quote-value {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  margin: 4px 0 0;
  color: var(--ink);
  font-size: clamp(32px, 4vw, 42px);
  font-weight: 700;
  letter-spacing: -.045em;
  line-height: 1;
}

.quote-value small {
  color: var(--mute);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0;
}

.quote-change {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 20px;
  margin: 0;
  color: var(--mute);
  font-size: 12px;
}

.quote-change.up { color: var(--up); }
.quote-change.down { color: var(--down); }
.quote-change.neutral { color: var(--ink-2); }
.quote-change strong { font-size: 13px; }

.quote-facts {
  display: grid;
  gap: 6px;
  margin: 4px 0 0;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}

.quote-facts div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.quote-facts dt { color: var(--mute); font-size: 11px; }
.quote-facts dd { margin: 0; color: var(--ink-2); font-size: 12px; font-weight: 650; text-align: right; }

.quote-taxes {
  margin: 4px 0 0;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  font-size: 11px;
}

.quote-taxes > div {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}

.taxes-label {
  color: var(--mute);
  font-weight: 700;
  letter-spacing: .08em;
  text-transform: uppercase;
  font-size: 10px;
  padding-top: 2px;
}

.taxes-values {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.tax-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}

.tax-key {
  color: var(--ink-2);
  font-weight: 600;
}

.tax-val {
  color: var(--ink);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.tax-line[data-baseline="false"] .tax-key { color: var(--gold); font-weight: 700; }
.tax-line[data-baseline="false"] .tax-val { color: var(--gold); }

.tax-line-total {
  padding-top: 5px;
  border-top: 1px solid var(--line);
  margin-top: 2px;
}

.tax-line-total .tax-key { color: var(--ink); }
.tax-line-total .tax-val { color: var(--ink); font-size: 12px; }

.quote-unit-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 6px;
  font-size: 12px;
}

.quote-unit-label {
  color: var(--ink);
  font-weight: 650;
}

.quote-unit-btn {
  min-height: 44px;
  padding: 8px 10px;
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  background: var(--bg);
  color: var(--ink);
  font: inherit;
  cursor: pointer;
}

.quote-unit-btn-active {
  border-color: var(--gold);
  color: var(--gold);
  font-weight: 700;
}

.quote-weight-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 6px;
  font-size: 12px;
}

.quote-weight-label {
  color: var(--ink);
  font-weight: 650;
}

.quote-weight-input {
  width: 64px;
  min-height: 44px;
  padding: 8px 6px;
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  background: var(--bg);
  color: var(--ink);
  font: inherit;
}

.quote-weight-hint {
  color: var(--ink-2);
}

.quote-weight-error {
  color: var(--down);
  font-size: 11px;
  font-weight: 650;
}

.quote-karat-switch {
  display: inline-flex;
  gap: 3px;
  align-self: flex-start;
  margin-top: auto;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--bg);
}

.quote-karat-switch button {
  min-width: 48px;
  min-height: 44px;
  padding: 8px 10px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--mute);
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}

.quote-karat-switch button[aria-pressed="true"] {
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 1px 3px rgba(0, 0, 0, .1);
}
</style>
