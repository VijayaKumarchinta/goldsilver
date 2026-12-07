<script setup>
import { computed } from 'vue'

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

// 0 rather than a thrown render error when the rate is missing: a partial
// payload should leave this example blank, not break the page around it.
const rateFx = computed(() => (props.fx == null ? 0 : props.fx))
const quoteFx = (quote) => spotQuoteFx(quote, props.fx) ?? 0
const basePerGram = (quote) => spotBasePerGram(quote, props.fx) ?? 0
const taxedPerGram = (quote) => spotTaxedPerGram(quote, props.fx, props.goldTaxPercent) ?? 0
const taxed10g = (quote) => spotTaxed10g(quote, props.fx, props.goldTaxPercent) ?? 0
const taxAmount10g = (quote) => spotTaxAmount10g(quote, props.fx, props.goldTaxPercent) ?? 0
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
        For gold at <strong>${{ gold.usd_oz }}/oz</strong> with a USD/INR rate of
        <strong>{{ rateFx.toFixed(2) }}</strong>:
        ${{ gold.usd_oz }} × {{ rateFx.toFixed(2) }} =
        <strong>₹{{ quoteFx(gold).toFixed(2) }}</strong> per troy ounce,
        or <strong>₹{{ basePerGram(gold).toFixed(2) }}</strong> per gram before tax.
        After {{ goldTaxPercent ?? 0 }}% effective duty and GST that becomes
        <strong>₹{{ taxedPerGram(gold).toFixed(2) }}</strong> per gram and
        <strong>₹{{ taxed10g(gold).toFixed(2) }}</strong> per 10 g —
        ₹{{ taxAmount10g(gold).toFixed(2) }} of that is duty and GST.
      </template>
    </p>

    <p class="calc-note">
      Current rates: import duty {{ config?.tax?.gold_duty_percent ?? '-' }}% on gold and
      {{ config?.tax?.silver_duty_percent ?? '-' }}% on silver, with
      {{ config?.tax?.gst_percent ?? '-' }}% GST charged on the duty-paid value.
      Making charges, dealer premiums and local premiums are not included. The rates
      above are the ones in force for this reading and can change.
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
</style>
