<script setup>
import { computed, ref } from 'vue'

import SegmentedControl from './SegmentedControl.vue'
import QuantityField from './QuantityField.vue'
import { useDisplayPrefs } from '../composables/useDisplayPrefs.js'
import { useQuoteCard } from '../composables/useQuoteCard.js'
import { formatISTTime } from '../utils/time.js'
import { money, pct } from '../utils/format.js'

const props = defineProps({
  metal: { type: String, required: true }, // 'gold' | 'silver'
  quote: { type: Object, default: null },
  day: { type: Object, default: null },
  fx: { type: Number, default: null },
  // Gold only: the backend's 24K/22K/18K rows from /api/prices/purity.
  purity: { type: Array, default: () => [] },
  capturedAt: { type: String, default: null },
})

const emit = defineEmits(['update:unit', 'update:weight'])

const { unit: sharedUnit, weight: sharedWeight, setUnit: setSharedUnit, setWeight: setSharedWeight } = useDisplayPrefs()

// Card-local karat state (gold only). Silver does not own a karat switch.
const karat = ref(props.metal === 'gold' ? '24K' : '999')

const model = useQuoteCard({
  metal: props.metal,
  quote: props.quote,
  fx: props.fx,
  day: props.day,
  purity: props.purity,
  karat: karat.value,
  unit: sharedUnit.value,
  weight: sharedWeight.value,
})

const announcement = ref('')

function announcePrice() {
  if (model.headlineValue.value === null) return
  const per = sharedUnit.value === 'g10' ? 'per 10 grams' : 'per gram'
  announcement.value = `${model.title.value} ${model.karatLabel.value}, ${money(model.headlineValue.value)} ${per}`
}

function announceWeight() {
  if (!model.breakdown.value) return
  announcement.value = `${model.title.value} ${model.karatLabel.value}, ${sharedWeight.value} grams landed, ${money(model.breakdown.value.landW)}`
}

function onKaratChange(value) {
  karat.value = value
  announcePrice()
}

function onUnitChange(value) {
  setSharedUnit(value)
  emit('update:unit', value)
  announcePrice()
}

function onWeightCommit(value) {
  setSharedWeight(value)
  emit('update:weight', value)
  announceWeight()
}

const capturedTime = computed(() => formatISTTime(props.capturedAt))

const unitOptions = computed(() => [
  { value: 'g', label: 'per g' },
  { value: 'g10', label: 'per 10 g' },
])

const purityOptions = computed(() =>
  model.karatOptions.value.map((k) => ({ value: k, label: k }))
)

const hasBasis = computed(() =>
  model.spotPer10g.value != null && props.fx != null
)
</script>

<template>
  <article class="quote-card" :class="metal">
    <!-- Header row: metal name in Georgia, purity chip, capture time, stale pill -->
    <header class="quote-head">
      <div>
        <p class="quote-metal-name">{{ model.title.value }}</p>
        <span class="quote-purity-chip">{{ model.karatLabel.value }}</span>
        <span v-if="capturedTime" class="quote-capture-time">{{ capturedTime }} IST</span>
      </div>
      <span v-if="model.stale.value" class="quote-stale">Delayed</span>
    </header>

    <!-- Live region for user-initiated announcements -->
    <p class="sr-only" aria-live="polite">{{ announcement }}</p>

    <!-- Price row: headline value + unit suffix + change inline -->
    <p class="quote-value">
      <span v-if="model.headlineValue.value !== null">{{ money(model.headlineValue.value) }}</span>
      <template v-else>
        <span aria-hidden="true">–</span>
        <span class="sr-only">{{ model.title.value }} price unavailable</span>
      </template>
      <small>{{ model.unitLabel.value }}</small>
    </p>

    <!-- Change chip inline with the price -->
    <p v-if="model.change.value !== null" class="quote-change" :class="model.changeDirection.value">
      <strong>{{ pct(model.change.value) }}</strong>
      <span>today</span>
    </p>

    <!-- Control row: purity (gold only), unit segmented control, quantity field -->
    <div class="quote-controls">
      <!-- Gold purity segmented control -->
      <SegmentedControl
        v-if="purityOptions.length"
        :model-value="karat"
        :options="purityOptions"
        label="Gold purity"
        name="gold-purity"
        @update:model-value="onKaratChange"
      />

      <!-- Unit segmented control -->
      <SegmentedControl
        :model-value="sharedUnit"
        :options="unitOptions"
        label="Price unit"
        name="price-unit"
        @update:model-value="onUnitChange"
      />

      <!-- Quantity field -->
      <QuantityField
        :model-value="sharedWeight"
        :presets="[1, 10, 100]"
        label="Weight"
        suffix="g"
        @update:model-value="onWeightCommit"
      />
    </div>

    <!-- Breakdown block: always visible, three lines -->
    <dl v-if="model.breakdown.value && hasBasis" class="quote-taxes">
      <div>
        <dt class="taxes-label">Breakdown</dt>
        <dd class="taxes-values">
          <span class="tax-line">
            <span class="tax-key">Spot (ex-GST)</span>
            <span class="tax-val">{{ money(model.breakdown.value.baseW) }}</span>
          </span>
          <span class="tax-line">
            <span class="tax-key">Duty + GST</span>
            <span class="tax-val">{{ money(model.breakdown.value.taxW) }}</span>
          </span>
          <span class="tax-line tax-line-total">
            <span class="tax-key">Estimated landed</span>
            <span class="tax-val">{{ money(model.breakdown.value.landW) }}</span>
          </span>
        </dd>
      </div>
    </dl>

    <!-- Basis unavailable notice -->
    <p v-else-if="!hasBasis && model.spotPer10g.value != null" class="quote-basis-unavailable">
      Basis unavailable for this reading
    </p>

    <!-- Facts row: per gram + today's range in the selected unit -->
    <dl v-if="model.perGramFact.value != null || model.dayRange.value" class="quote-facts">
      <div v-if="model.perGramFact.value != null">
        <dt>Per gram</dt>
        <dd class="quote-fact-value">{{ money(model.perGramFact.value) }}</dd>
      </div>
      <div v-if="model.dayRange.value">
        <dt>Today's range</dt>
        <dd class="quote-fact-value">{{ model.dayRange.value.text }}</dd>
      </div>
    </dl>

    <!-- Footnote -->
    <p class="quote-footnote">
      Landed includes configured import duty and GST; dealer premium and making charges are excluded.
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
  border-top: 3px solid var(--gold);
  border-radius: 14px;
  background: var(--panel);
  box-shadow: 0 1px 2px rgba(36, 35, 31, .04), 0 6px 20px rgba(36, 35, 31, .05);
}

.quote-card.silver { border-top-color: var(--silver); }

.quote-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.quote-head > div {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.quote-metal-name {
  margin: 0;
  color: var(--ink);
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 18px;
  font-weight: 700;
}

.quote-purity-chip {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 4px;
  background: var(--chip);
  color: var(--ink-2);
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.quote-capture-time {
  color: var(--mute);
  font-size: 11px;
  font-weight: 600;
}

.quote-stale {
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--gold-soft);
  color: var(--gold);
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.quote-value {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  color: var(--ink);
  font-size: clamp(34px, 4vw, 46px);
  font-weight: 650;
  letter-spacing: -.03em;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.quote-value small {
  color: var(--mute);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0;
}

.quote-change {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 20px;
  margin: 0;
  color: var(--mute);
  font-size: 12px;
}

.quote-change.up { color: var(--up); }
.quote-change.down { color: var(--down); }
.quote-change strong { font-size: 13px; }

.quote-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 0;
}

.quote-taxes {
  margin: 0;
  padding-top: 12px;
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

.tax-line-total {
  padding-top: 6px;
  border-top: 1px solid var(--line);
  margin-top: 3px;
}

.tax-line-total .tax-key { color: var(--ink); }
.tax-line-total .tax-val { color: var(--ink); font-size: 12px; }

.quote-facts {
  display: grid;
  gap: 6px;
  margin: 0;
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

.quote-basis-unavailable {
  margin: 0;
  color: var(--gold);
  font-size: 11px;
  font-weight: 600;
}

.quote-footnote {
  margin: 0;
  color: var(--mute);
  font-size: 10px;
  line-height: 1.5;
}
</style>
