<script setup>
import { computed, ref, watch } from 'vue'

import PanelHead from './PanelHead.vue'
import SegmentedControl from './SegmentedControl.vue'
import QuantityField from './QuantityField.vue'
import { useDisplayPrefs } from '../composables/useDisplayPrefs.js'
import { money } from '../utils/format.js'
import { TROY_OUNCE_GRAMS } from '../utils/spotEstimate.js'
import {
  spotQuoteFx,
  spotBasePerGram,
  spotTaxedPerGram,
  spotTaxed10g,
  spotTaxAmount10g,
} from '../utils/spotEstimate.js'

const props = defineProps({
  gold: { type: Object, default: null },
  fx: { type: Number, default: null },
  goldTaxPercent: { type: Number, default: null },
  config: { type: Object, default: null },
})

const { unit: sharedUnit, weight: sharedWeight, setUnit: setSharedUnit, setWeight: setSharedWeight } = useDisplayPrefs()

// Derived FX rate for display; a missing rate leaves the example unrendered.
const rateFx = computed(() => (props.fx == null ? 0 : props.fx))
const hasFx = computed(() => Number.isFinite(Number(props.fx)) && Number(props.fx) > 0)

// Short wrappers so the template reads like the description: converted quote,
// base per gram, taxed per gram, taxed per 10 g, tax amount on 10 g.
const quoteFxValue = computed(() => spotQuoteFx(props.gold, props.fx) ?? 0)
const basePerGramValue = computed(() => spotBasePerGram(props.gold, props.fx) ?? 0)
const taxedPerGramValue = computed(() => spotTaxedPerGram(props.gold, props.fx, props.goldTaxPercent) ?? 0)
const taxed10gValue = computed(() => spotTaxed10g(props.gold, props.fx, props.goldTaxPercent) ?? 0)
const taxAmount10gValue = computed(() => spotTaxAmount10g(props.gold, props.fx, props.goldTaxPercent) ?? 0)

// USD amounts use the same two-decimal formatter the page uses for the quote
// cards. Leave any non-finite value as '-' so a missing quote never prints
// a broken number.
const usd = (value) => {
  const number = Number(value)
  if (!Number.isFinite(number)) return '-'
  return '$' + new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(number)
}

// The 24K base per gram is the converted spot divided by the troy ounce.
const base24K = computed(() => basePerGramValue.value)

// Karat table rows. Each row scales the 24K base and the 24K landed 10 g by
// the karat fraction: 22K = 22/24, 18K = 18/24. The landed 10 g figure scales
// the same way, so every column stays internally consistent.
const karatTableRows = computed(() => {
  if (!props.gold || !hasFx.value) return []
  const base = base24K.value
  const landed10g24K = taxed10gValue.value
  return [
    { karat: '24K', purity: '100%', perGram: base, landed10g: landed10g24K },
    { karat: '22K', purity: '91.7%', perGram: base * 22 / 24, landed10g: landed10g24K * 22 / 24 },
    { karat: '18K', purity: '75%', perGram: base * 18 / 24, landed10g: landed10g24K * 18 / 24 },
  ]
})

// Scale a landed 10 g price to the entered weight.
const weightLanded = (landed10g) => {
  if (landed10g == null) return null
  const w = Number(sharedWeight.value)
  if (!Number.isFinite(w) || w <= 0) return null
  const gramsPerUnit = sharedUnit.value === 'g10' ? 10 : 1
  const perGram = landed10g / gramsPerUnit
  return perGram * w
}

// Convert a per-gram figure to the displayed unit.
const perUnit = (value) => {
  if (value == null) return null
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return sharedUnit.value === 'g10' ? number * 10 : number
}

const unitOptions = computed(() => [
  { value: 'g', label: 'per g' },
  { value: 'g10', label: 'per 10 g' },
])

// Sync the shared prefs back to the calc section when they change externally.
watch(sharedUnit, () => {})
watch(sharedWeight, () => {})
</script>

<template>
  <details class="calc-details">
    <summary>How this is calculated</summary>

    <section class="calc-section" aria-labelledby="calc-title">
      <PanelHead
        eyebrow="CALCULATION"
        title="How these prices are worked out"
        caption="International spot converted to INR, with import duty and GST added."
      />

      <p class="calc-intro">
        International spot is quoted in US dollars per troy ounce. Bullion Desk
        converts it to rupees with the current USD/INR rate, then adds import duty
        and GST. Duty is charged on the converted price, and GST is charged on the
        duty-paid price, so they build on each other rather than adding up
        separately.
      </p>

      <p class="calc-constant">1 troy ounce = 31.1034768 grams</p>

      <!-- Step-by-step worked example -->
      <div v-if="gold && hasFx" class="calc-steps">
        <p class="calc-step">
          <strong>Step 1 — Convert USD/oz at USD/INR</strong>
          {{ usd(gold.usd_oz) }} × {{ rateFx.toFixed(4) }} =
          <strong>{{ money(quoteFxValue.value) }}</strong> per troy ounce.
        </p>
        <p class="calc-step">
          <strong>Step 2 — Divide by the troy ounce</strong>
          ÷ {{ TROY_OUNCE_GRAMS.toFixed(5) }} ≈
          <strong>{{ money(basePerGramValue.value) }}</strong> / g before tax.
        </p>
        <p class="calc-step">
          <strong>Step 3 — Add duty, then GST</strong>
          duty 15% then 3% GST = 18.45% effective →
          <strong>{{ money(taxedPerGramValue.value) }}</strong> / g,
          <strong>{{ money(taxed10gValue.value) }}</strong> / 10 g.
          {{ money(taxAmount10gValue.value) }} of that is duty and GST.
        </p>
      </div>

      <!-- Karat table: per-gram spot and landed 10 g for each purity -->
      <div v-if="karatTableRows.length" class="calc-karat-table">
        <h3 class="calc-table-title">Karat table</h3>
        <table class="calc-table" aria-label="Gold karat prices">
          <thead>
            <tr>
              <th scope="col">Karat</th>
              <th scope="col">Purity</th>
              <th scope="col">Spot ₹/g</th>
              <th scope="col">Duty + GST</th>
              <th scope="col">Estimated landed 10 g</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in karatTableRows" :key="row.karat">
              <td>{{ row.karat }}</td>
              <td>{{ row.purity }}</td>
              <td>{{ money(perUnit(row.perGram)) }}</td>
              <td>{{ money(row.landed10g - row.perGram * 10) }}</td>
              <td><strong>{{ money(row.landed10g) }}</strong></td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Current rates from config -->
      <p class="calc-rates">
        Current rates: import duty {{ config?.tax?.gold_duty_percent ?? '-' }}% on
        gold and {{ config?.tax?.silver_duty_percent ?? '-' }}% on silver, with
        {{ config?.tax?.gst_percent ?? '-' }}% GST charged on the duty-paid value.
        Making charges, dealer premiums and local premiums are not included. The
        rates above are the ones in force for this reading and can change.
      </p>

      <!-- Controls: unit and weight from shared prefs -->
      <fieldset class="calc-controls">
        <legend>Your calculation</legend>
        <div class="calc-controls-row">
          <SegmentedControl
            :model-value="sharedUnit"
            :options="unitOptions"
            label="Unit"
            name="calc-unit"
            @update:model-value="setSharedUnit"
          />
        </div>
        <div class="calc-controls-row">
          <QuantityField
            :model-value="sharedWeight"
            :presets="[1, 10, 100]"
            label="Weight"
            suffix="g"
            @update:model-value="setSharedWeight"
          />
        </div>
      </fieldset>

      <!-- Worked result for the selected unit and weight -->
      <div v-if="karatTableRows.length && hasFx" class="calc-result">
        <h3 class="calc-result-title">Your result</h3>
        <p v-for="row in karatTableRows" :key="row.karat" class="calc-result-row">
          <strong>{{ row.karat }}</strong>:
          {{ money(perUnit(row.perGram)) }} per {{ sharedUnit === 'g10' ? '10 g' : 'g' }} before tax,
          <strong>{{ money(weightLanded(row.landed10g)) }}</strong> landed for {{ sharedWeight }} g.
        </p>
      </div>
    </section>
  </details>
</template>

<style scoped>
.calc-details {
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  box-shadow: 0 1px 2px rgba(36, 35, 31, .04), 0 6px 20px rgba(36, 35, 31, .05);
}

.calc-details summary {
  min-height: 44px;
  padding: 12px 18px;
  cursor: pointer;
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
}

.calc-section {
  padding: 18px 20px 20px;
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.7;
}

.calc-intro { margin: 0 0 10px; color: var(--ink-2); }
.calc-constant { color: var(--gold); font-weight: 700; margin: 0 0 12px; }

.calc-steps {
  margin: 0 0 14px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg);
}

.calc-step { margin: 0 0 8px; }
.calc-step:last-child { margin: 0; }

.calc-karat-table {
  margin: 0 0 12px;
  padding: 0;
}

.calc-table-title {
  margin: 0 0 6px;
  color: var(--ink);
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.calc-table {
  width: 100%;
  border: 1px solid var(--line);
  border-radius: 8px;
  border-collapse: collapse;
}

.calc-table th,
.calc-table td {
  padding: 7px 10px;
  text-align: right;
  border-bottom: 1px solid var(--line);
  font-size: 12px;
}

.calc-table th {
  color: var(--ink-2);
  font-weight: 700;
  text-align: right;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.calc-table th:first-child,
.calc-table td:first-child {
  text-align: left;
}

.calc-table tbody tr:last-child td {
  border-bottom: 0;
}

.calc-table strong {
  color: var(--ink);
  font-weight: 700;
}

.calc-rates { margin: 0 0 12px; }

.calc-controls {
  margin: 0 0 12px;
  padding: 0;
  border: 0;
}

.calc-controls legend {
  padding: 0;
  font-weight: 700;
  color: var(--ink);
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.calc-controls-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 0 8px;
}

.calc-controls-row:last-child { margin: 0; }

.calc-result {
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--bg);
  margin: 0;
}

.calc-result-title {
  margin: 0 0 6px;
  color: var(--ink);
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.calc-result-row {
  margin: 0 0 4px;
}

.calc-result-row:last-child { margin: 0; }
</style>
