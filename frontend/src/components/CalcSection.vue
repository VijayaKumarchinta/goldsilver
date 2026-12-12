<script setup>
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'

import SegmentedControl from './SegmentedControl.vue'
import { KARAT_FACTORS } from '../utils/quoteConvert.js'
import { effectiveTaxRate } from '../utils/spotEstimate.js'
import { money } from '../utils/format.js'
import { PRESETS, UNITS, snapQuantity, unitByValue, validateQuantity } from '../utils/units.js'

// The calculator uses the same quote and configured rates as production. It is
// not a second pricing engine: spot comes from the snapshot, purity from the
// karat table, and duty/GST from /api/config.
const props = defineProps({
  gold: { type: Object, default: null },
  silver: { type: Object, default: null },
  config: { type: Object, default: null },
})

const detailsEl = ref(null)
const inputEl = ref(null)

const metal = ref('gold')
const purity = ref('24K')
const unitValue = ref('g')
const quantity = ref(10)
const draft = ref('10')
const error = ref('')

const selection = computed(() => `${metal.value}-${purity.value}`)

const purityOptions = [
  { value: 'gold-24K', label: '24K', ariaLabel: 'Gold 24K' },
  { value: 'gold-22K', label: '22K', ariaLabel: 'Gold 22K' },
  { value: 'gold-18K', label: '18K', ariaLabel: 'Gold 18K' },
  { value: 'silver-999', label: '999', ariaLabel: 'Silver 999' },
]

function onPurityChange(value) {
  calcTouched = true
  const [nextMetal, nextPurity] = value.split('-')
  metal.value = nextMetal
  purity.value = nextPurity
}

const unit = computed(() => unitByValue(unitValue.value))
const quote = computed(() => (metal.value === 'gold' ? props.gold : props.silver))

const purityFactor = computed(() =>
  metal.value === 'gold' ? (KARAT_FACTORS[purity.value] ?? 1) : 1,
)
const purityLabel = computed(() =>
  metal.value === 'gold'
    ? `${purity.value} ×${purityFactor.value.toFixed(3)}`
    : 'Silver 999 ×1.000',
)

// Duty and GST come from the configured rates. A reading captured before those
// were exposed falls back to its own effective levy, shown as one combined rate.
const rates = computed(() => {
  const tax = props.config?.tax
  const dutyKey = metal.value === 'gold' ? 'gold_duty_percent' : 'silver_duty_percent'
  const duty = Number(tax?.[dutyKey])
  const gst = Number(tax?.gst_percent)
  if (tax?.[dutyKey] != null && tax?.gst_percent != null && Number.isFinite(duty) && Number.isFinite(gst)) {
    return { duty, gst, combined: false }
  }
  const fallback = props.config?.effective_tax_percent?.[metal.value] ?? null
  return { duty: effectiveTaxRate(quote.value, fallback) * 100, gst: 0, combined: true }
})

const grams = computed(() => quantity.value * unit.value.grams)

const basePerGram = computed(() => {
  const number = Number(quote.value?.inr_per_gram)
  return Number.isFinite(number) && number > 0 ? number : null
})

const atPurity = computed(() =>
  basePerGram.value === null ? null : basePerGram.value * purityFactor.value,
)
const spotValue = computed(() => (atPurity.value === null ? null : atPurity.value * grams.value))
const dutyValue = computed(() =>
  spotValue.value === null ? null : (spotValue.value * rates.value.duty) / 100,
)
const gstValue = computed(() =>
  spotValue.value === null
    ? null
    : ((spotValue.value + dutyValue.value) * rates.value.gst) / 100,
)
const landedValue = computed(() =>
  spotValue.value === null ? null : spotValue.value + dutyValue.value + gstValue.value,
)

const hasResult = computed(() => error.value === '' && basePerGram.value !== null && quantity.value > 0)

const gramsLabel = computed(() =>
  grams.value.toLocaleString('en-IN', { maximumFractionDigits: 4 }),
)

// The unit labels are display strings ("gram", "10 grams"), so the slider's
// spoken value is built here: "10 gram" is not what a screen reader should say.
const sliderValueText = computed(() => {
  const count = quantity.value
  const label = unit.value.label
  if (label === '10 grams') return `${count} × 10 grams`
  if (label === 'gram') return `${count} ${count === 1 ? 'gram' : 'grams'}`
  if (label === 'tola') return `${count} ${count === 1 ? 'tola' : 'tolas'}`
  if (label === 'sovereign') return `${count} ${count === 1 ? 'sovereign' : 'sovereigns'}`
  if (label === 'troy ounce') return `${count} ${count === 1 ? 'troy ounce' : 'troy ounces'}`
  return `${count} ${label}`
})

// The visible total follows every slider step, so a live region on it would
// speak each step of a drag. Announce once the value has settled instead; the
// slider itself already reports its own value while it moves.
const totalAnnouncement = ref('')
let announceTimer = null
// Only a change the user made in an open panel is worth speaking; a live price
// arriving while the panel sits closed must not announce a hidden total.
let calcTouched = false
watch(
  () => [hasResult.value, landedValue.value],
  () => {
    if (announceTimer) clearTimeout(announceTimer)
    announceTimer = setTimeout(() => {
      announceTimer = null
      if (!calcTouched || !detailsEl.value?.open) return
      calcTouched = false
      totalAnnouncement.value = hasResult.value
        ? `${sliderValueText.value}, estimated landed ${money(landedValue.value, 0)}.`
        : ''
    }, 600)
  },
)

onUnmounted(() => {
  if (announceTimer) clearTimeout(announceTimer)
})

function applyDraft() {
  const result = validateQuantity(draft.value, unit.value)
  error.value = result.error
  // The slider works in whole steps; a typed value snaps to the same grid so
  // both controls describe the same physical quantity.
  if (result.value !== null) quantity.value = snapQuantity(result.value, unit.value)
}

function onInput(event) {
  calcTouched = true
  draft.value = event.target.value
  applyDraft()
}

function onSlider(event) {
  calcTouched = true
  const value = Number(event.target.value)
  quantity.value = value
  draft.value = String(value)
  error.value = ''
}

function onUnitChange(value) {
  calcTouched = true
  unitValue.value = value
  const nextUnit = unitByValue(value)
  if (quantity.value > nextUnit.max) quantity.value = nextUnit.max
  draft.value = String(quantity.value)
  applyDraft()
}

function applyPreset(preset) {
  calcTouched = true
  unitValue.value = preset.unit
  quantity.value = preset.quantity
  draft.value = String(preset.quantity)
  error.value = ''
}

function isPresetActive(preset) {
  return preset.unit === unitValue.value && preset.quantity === quantity.value
}

// Used by the quote cards: open the disclosure, preset the metal/purity, move
// focus to the quantity field and bring the calculator into view (§7.10).
// Opens the disclosure and moves focus into it, so a link that promises an
// explanation actually lands on the explanation.
function reveal() {
  if (detailsEl.value) detailsEl.value.open = true
  nextTick(() => {
    inputEl.value?.focus({ preventScroll: true })
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    detailsEl.value?.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block: 'center' })
  })
}

function openFor(nextMetal, nextPurity) {
  metal.value = nextMetal
  purity.value = nextPurity
  reveal()
}

function open() {
  reveal()
}

defineExpose({ open, openFor })
</script>

<template>
  <details id="calculation" ref="detailsEl" class="calc">
    <summary>How this is calculated</summary>

    <div class="calc-body">
      <h2 class="calc-title">Weigh &amp; calculate</h2>
      <p class="calc-lede">
        Pick a metal and a weight to see the spot value, the import duty, the GST and the
        estimated landed total.
      </p>

      <div class="calc-grid">
        <div class="calc-controls">
          <SegmentedControl
            :model-value="selection"
            :options="purityOptions"
            label="Metal and purity"
            name="calc-metal"
            @update:model-value="onPurityChange"
          />

          <div class="calc-field">
            <label class="calc-label" for="calc-unit">Unit</label>
            <select id="calc-unit" class="calc-select" :value="unitValue" @change="onUnitChange($event.target.value)">
              <option v-for="option in UNITS" :key="option.value" :value="option.value">
                {{ option.label }}
              </option>
            </select>
          </div>

          <div class="calc-field">
            <label class="calc-label" for="calc-quantity">Quantity</label>
            <div class="calc-input-row">
              <input
                id="calc-quantity"
                ref="inputEl"
                class="calc-input data"
                :class="{ 'calc-input-invalid': error }"
                type="number"
                inputmode="decimal"
                :min="unit.step"
                :max="unit.max"
                :step="unit.step"
                :value="draft"
                :aria-invalid="error ? 'true' : undefined"
                aria-describedby="calc-grams calc-quantity-error"
                @input="onInput"
              />
              <span class="calc-suffix">{{ unit.short }}</span>
            </div>
            <p id="calc-grams" class="calc-grams data">= {{ gramsLabel }} g</p>
            <p v-if="error" id="calc-quantity-error" class="calc-error" role="alert">{{ error }}</p>
          </div>

          <div class="calc-field">
            <label class="calc-label" :for="`calc-slider`">Weight slider</label>
            <input
              id="calc-slider"
              class="calc-slider"
              type="range"
              :min="unit.step"
              :max="unit.max"
              :step="unit.step"
              :value="quantity"
              :aria-valuetext="sliderValueText"
              @input="onSlider"
            />
          </div>

          <fieldset class="calc-presets">
            <legend class="calc-label">Common measures</legend>
            <div class="calc-preset-row">
              <label v-for="preset in PRESETS" :key="preset.value" class="calc-preset">
                <input
                  type="radio"
                  name="calc-preset"
                  :value="preset.value"
                  :checked="isPresetActive(preset)"
                  @change="applyPreset(preset)"
                />
                <span>{{ preset.label }}</span>
              </label>
            </div>
          </fieldset>
        </div>

        <ol class="calc-steps">
          <li class="calc-step">
            <span class="calc-step-label">Spot, pure metal</span>
            <span class="calc-step-detail">{{ metal === 'gold' ? '24K' : 'Silver 999' }}</span>
            <span class="calc-step-value data">{{ hasResult ? money(basePerGram, 2) : '–' }} <small>/ g</small></span>
          </li>
          <li class="calc-step">
            <span class="calc-step-label">× purity</span>
            <span class="calc-step-detail">{{ purityLabel }}</span>
            <span class="calc-step-value data">{{ hasResult ? money(atPurity, 2) : '–' }} <small>/ g</small></span>
          </li>
          <li class="calc-step">
            <span class="calc-step-label">× weight</span>
            <span class="calc-step-detail">{{ gramsLabel }} g</span>
            <span class="calc-step-value data">{{ hasResult ? money(spotValue, 0) : '–' }} <small>spot, ex-GST</small></span>
          </li>
          <li class="calc-step">
            <span class="calc-step-label">+ import duty</span>
            <span class="calc-step-detail">{{ rates.duty.toFixed(2) }}%</span>
            <span class="calc-step-value data">{{ hasResult ? money(dutyValue, 0) : '–' }}</span>
          </li>
          <li class="calc-step">
            <span class="calc-step-label">+ GST</span>
            <span class="calc-step-detail">
              {{ rates.combined ? 'included in the combined rate' : `${rates.gst.toFixed(2)}% on spot + duty` }}
            </span>
            <span class="calc-step-value data">{{ hasResult ? money(gstValue, 0) : '–' }}</span>
          </li>
          <li class="calc-step calc-step-total">
            <span class="calc-step-label">Estimated landed</span>
            <span class="calc-step-detail">{{ unit.label }} at {{ purityLabel }}</span>
            <span class="calc-step-value calc-total data">{{ hasResult ? money(landedValue, 0) : '–' }}</span>
          </li>
        </ol>
      </div>

      <p class="sr-only" role="status" aria-atomic="true">{{ totalAnnouncement }}</p>

      <p class="calc-assumptions">
        <strong>Assumptions.</strong> International spot is quoted per troy ounce and converted at the
        current USD/INR rate before it reaches this page. Import duty is charged on the converted
        spot value and GST is charged on the duty-paid value, so the two build on each other rather
        than adding up separately. Gold is scaled by its karat purity; silver is shown at 999.
        Rates in force: import duty {{ rates.duty.toFixed(2) }}%<template v-if="!rates.combined"> and
        GST {{ rates.gst.toFixed(2) }}%</template>. Making charges, dealer premiums and local
        premiums are excluded.
      </p>
    </div>
  </details>
</template>

<style scoped>
.calc {
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--panel-glass);
  backdrop-filter: blur(8px);
}

.calc summary {
  display: flex;
  align-items: center;
  min-height: 52px;
  padding: 12px 18px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
  cursor: pointer;
  list-style: none;
}

.calc summary::-webkit-details-marker {
  display: none;
}

.calc summary::after {
  content: '+';
  margin-left: auto;
  color: var(--mute);
  font-family: var(--font-data);
  font-size: 16px;
}

.calc[open] summary {
  border-bottom: 1px solid var(--line);
}

.calc[open] summary::after {
  content: '−';
}

.calc-body {
  padding: 18px 20px 20px;
  color: var(--ink-2);
  font-size: 12px;
}

.calc-title {
  margin: 0 0 4px;
  color: var(--ink);
  font-size: 17px;
  font-weight: 650;
  letter-spacing: -0.01em;
}

.calc-lede {
  max-width: 60ch;
  margin: 0 0 16px;
  font-size: 12px;
}

.calc-grid {
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
  gap: 20px;
  align-items: start;
}

.calc-controls {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.calc-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.calc-label {
  padding: 0;
  color: var(--mute);
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.calc-select {
  min-height: 44px;
  max-width: 220px;
  padding: 8px 10px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-control);
  background: var(--bg);
  color: var(--ink);
  font: inherit;
  font-size: 12px;
}

.calc-input-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.calc-input {
  width: 130px;
  min-height: 44px;
  padding: 8px 10px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-control);
  background: var(--bg);
  color: var(--ink);
  font-size: 15px;
  text-align: right;
}

.calc-input-invalid {
  border-color: var(--down);
}

.calc-suffix {
  color: var(--ink-2);
  font-size: 12px;
  font-weight: 600;
}

.calc-grams {
  margin: 0;
  color: var(--mute);
  font-size: 11px;
}

.calc-error {
  margin: 0;
  color: var(--down);
  font-size: 11px;
  font-weight: 600;
}

.calc-slider {
  width: 100%;
  max-width: 320px;
  min-height: 44px;
  accent-color: var(--gold);
}

.calc-presets {
  margin: 0;
  padding: 0;
  border: 0;
}

.calc-presets legend {
  margin-bottom: 8px;
}

.calc-preset-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.calc-preset {
  position: relative;
  display: inline-flex;
}

.calc-preset input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}

.calc-preset span {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 11px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-control);
  background: var(--bg);
  color: var(--ink-2);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.calc-preset input:checked + span {
  border-color: var(--gold);
  background: var(--gold-soft);
  color: var(--gold);
}

.calc-preset input:focus-visible + span {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}

.calc-steps {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg);
  overflow: hidden;
}

.calc-step {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 2px 12px;
  padding: 10px 13px;
  border-bottom: 1px solid var(--line);
}

.calc-step:last-child {
  border-bottom: 0;
}

.calc-step-label {
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
}

.calc-step-detail {
  grid-column: 1;
  color: var(--mute);
  font-size: 10px;
}

.calc-step-value {
  grid-column: 2;
  grid-row: 1 / span 2;
  align-self: center;
  color: var(--ink);
  font-size: 13px;
  text-align: right;
  white-space: nowrap;
}

.calc-step-value small {
  color: var(--mute);
  font-family: var(--font-ui);
  font-size: 10px;
}

.calc-step-total {
  background: color-mix(in srgb, var(--gold-soft) 50%, var(--panel));
}

.calc-total {
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.calc-assumptions {
  margin: 16px 0 0;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  color: var(--mute);
  font-size: 11px;
  line-height: 1.65;
}

.calc-assumptions strong {
  color: var(--ink-2);
}

@media (max-width: 860px) {
  .calc-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 480px) {
  .calc-body {
    padding: 16px 14px 18px;
  }

  .calc-step {
    grid-template-columns: 1fr;
  }

  .calc-step-value {
    grid-column: 1;
    grid-row: auto;
    text-align: left;
  }
}
</style>
