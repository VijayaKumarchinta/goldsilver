<script setup>
import { computed } from 'vue'

import { money } from '../utils/format.js'
import { TROY_OUNCE_GRAMS } from '../utils/spotEstimate.js'
import {
  spotBasePerGram,
  spotQuoteFx,
  spotTaxAmount10g,
  spotTaxed10g,
  spotTaxedPerGram,
} from '../utils/spotEstimate.js'

// Pure presentation: everything it needs is passed in, so the arithmetic can be
// unit-tested without mounting this component.
const props = defineProps({
  gold: { type: Object, default: null },
  fx: { type: Number, default: null },
  goldTaxPercent: { type: Number, default: null },
  config: { type: Object, default: null },
})

// Local controls for the worked example. These are intentionally separate from the
// live quote so the section stays a clean reference, but they recompute the visible
// price the same way the cards do.
const unit = ref('g10')
const weight = ref(10)

// 0 rather than a thrown render error when the rate is missing: a partial
// payload should leave this example blank, not break the page around it.
const rateFx = computed(() => (props.fx == null ? 0 : props.fx))
const quoteFx = (quote) => spotQuoteFx(quote, props.fx) ?? 0
const basePerGram = (quote) => spotBasePerGram(quote, props.fx) ?? 0
const taxedPerGram = (quote) => spotTaxedPerGram(quote, props.fx, props.goldTaxPercent) ?? 0
const taxed10g = (quote) => spotTaxed10g(quote, props.fx, props.goldTaxPercent) ?? 0
const taxAmount10g = (quote) => spotTaxAmount10g(quote, props.fx, props.goldTaxPercent) ?? 0

// The rate is shown at the same precision it is calculated with; rounding the
// label to two decimals made the printed multiplication disagree with its own
// product. Rupee amounts use the page's en-IN formatter so they group the same
// way as the quote cards.
const usd = (value) => {
  const number = Number(value)
  if (!Number.isFinite(number)) return '-'
  return '$' + new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(number)
}

const karatRows = computed(() => {
  if (!props.gold) return []
  const base24K = basePerGram(props.gold)
  const base24K10g = taxed10g(props.gold)
  // Show the same measurement basis as the rest of the dashboard: INR per gram
  // and INR per 10 grams, with the 24K line using the converted spot before tax
  // and the landed line below it.
  return [
    { label: 'Gold 24K', perGram: basePerGram(props.gold), landed10g: base24K10g },
    { label: 'Gold 22K', perGram: base24K * 22 / 24, landed10g: base24K10g * 22 / 24 },
    { label: 'Gold 18K', perGram: base24K * 18 / 24, landed10g: base24K10g * 18 / 24 },
  ]
})

const exampleWeightPerUnit = (per10g) => {
  if (per10g == null) return null
  const w = Number(weight.value)
  if (!Number.isFinite(w) || w <= 0) return null
  const perUnitValue = unit.value === 'g10' ? per10g : per10g / 10
  return perUnitValue * w
}

const silverRow = computed(() => {
  // Silver is shown as 999 fine, in INR per gram and per 10 grams, landed.
  // The quote shape passed to this section currently carries gold; silver is
  // handled on the cards and in the Telegram messages. Keep this example about
  // the measurement basis, not a second hardcoded metal.
  return null
})

const perUnit = (value, unit) => {
  if (value == null) return null
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  return unit === 'g10' ? number * 10 : number
}
</script>

<template>
  <section class="calc-section" aria-labelledby="calc-title">
    <h2 id="calc-title">How These Prices Are Worked Out</h2>
    <p>
      International spot is quoted in US dollars per troy ounce. Bullion Desk
      converts it to rupees with the current USD/INR rate, then adds import duty and
      GST. Duty is charged on the converted price, and GST is charged on the
      duty-paid price, so they build on each other rather than adding up separately.
    </p>

    <p class="calc-constant">1 troy ounce = 31.1034768 grams</p>

    <p class="calc-example">
      <template v-if="gold">
        Gold is quoted in the open market in US dollars per troy ounce and then converted
        to rupees. Silver is quoted the same way, as 999 fine silver. Bullion Desk shows the
        Indian read in rupees per gram and rupees per 10 grams, and adds import duty and GST on
        top.

        For gold at <strong>{{ usd(gold.usd_oz) }}/oz</strong> with a USD/INR rate of
        <strong>{{ rateFx.toFixed(4) }}</strong>:
        {{ usd(gold.usd_oz) }} × {{ rateFx.toFixed(4) }} =
        <strong>{{ money(quoteFx(gold)) }}</strong> per troy ounce,
        or <strong>{{ money(basePerGram(gold)) }}</strong> per gram before tax.
        After {{ goldTaxPercent ?? 0 }}% effective duty and GST that becomes
        <strong>{{ money(taxedPerGram(gold)) }}</strong> per gram and
        <strong>{{ money(taxed10g(gold)) }}</strong> per 10 g —
        {{ money(taxAmount10g(gold)) }} of that is duty and GST.

        Lower purities for gold are a fraction of the 24K price: 22K is 22/24 and 18K is
        18/24 of 24K. Silver is shown as 999, which is the standard 99.9% fine purity.
        Whenever you change the unit, the weight, or the karat here, the worked price changes with
        it.
      </template>
    </p>

    <p class="calc-note">
      Current rates: import duty {{ config?.tax?.gold_duty_percent ?? '-' }}% on gold and
      {{ config?.tax?.silver_duty_percent ?? '-' }}% on silver, with
      {{ config?.tax?.gst_percent ?? '-' }}% GST charged on the duty-paid value.
      Making charges, dealer premiums and local premiums are not included. The rates
      above are the ones in force for this reading and can change.
    </p>

    <p v-if="unit === 'g' && gold" class="calc-example">
      <template v-for="row in karatRows" :key="row.label">
        <strong>{{ row.label }}</strong>: {{ money(perUnit(row.perGram, unit)) }} per gram before tax,
        <strong>{{ money(exampleWeightPerUnit(row.landed10g)) }}</strong> landed for the entered weight.
      </template>
    </p>

    <p v-if="unit === 'g10' && gold" class="calc-example">
      <template v-for="row in karatRows" :key="row.label">
        <strong>{{ row.label }}</strong>: {{ money(perUnit(row.perGram, unit)) }} per 10 grams before tax,
        <strong>{{ money(exampleWeightPerUnit(row.landed10g)) }}</strong> landed for the entered weight.
      </template>
    </p>

    <p v-if="silverRow && unit === 'g'" class="calc-example">
      <strong>Silver 999</strong>: {{ money(perUnit(silverRow.perGram, unit)) }} per gram before tax,
      <strong>{{ money(exampleWeightPerUnit(silverRow.landed10g)) }}</strong> landed for the entered weight.
    </p>

    <p v-if="silverRow && unit === 'g10'" class="calc-example">
      <strong>Silver 999</strong>: {{ money(perUnit(silverRow.perGram, unit)) }} per 10 grams before tax,
      <strong>{{ money(exampleWeightPerUnit(silverRow.landed10g)) }}</strong> landed for the entered weight.
    </p>
  </section>
</template>

<style scoped>
.calc-section {
  max-width: 96ch;
  padding: 16px 18px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel);
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.7;
}

.calc-section h2 { margin: 0 0 8px; color: var(--ink); font-size: 14px; font-weight: 750; }
.calc-section p { margin: 0 0 8px; }
.calc-constant { color: var(--gold); font-weight: 700; }
.calc-example { margin: 0 0 8px; }

.calc-controls {
  margin: 0 0 8px;
  padding: 0;
  border: 0;
  font-size: 12px;
}

.calc-controls legend {
  padding: 0;
  font-weight: 700;
  color: var(--ink);
}

.calc-radio {
  display: inline-block;
  margin-right: 16px;
  cursor: pointer;
}

.calc-controls-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px;
  font-size: 12px;
}

.calc-controls-row label {
  color: var(--ink);
  font-weight: 650;
}

.calc-controls-row input {
  width: 64px;
  padding: 2px 4px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg);
  color: var(--ink);
  font: inherit;
}

.calc-controls-hint {
  color: var(--ink-2);
}
</style>
