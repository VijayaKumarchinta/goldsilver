<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

import HeaderBar from './components/HeaderBar.vue'
import MarketContext from './components/MarketContext.vue'
import CalcSection from './components/CalcSection.vue'
import PanelHead from './components/PanelHead.vue'
import PriceChart from './components/PriceChart.vue'
import QuoteCard from './components/QuoteCard.vue'
import SegmentedControl from './components/SegmentedControl.vue'
import TelegramCta from './components/TelegramCta.vue'

import { useChart } from './composables/useChart.js'
import { useDashboard } from './composables/useDashboard.js'
import { useDisplayPrefs } from './composables/useDisplayPrefs.js'
import { CHART_SERIES } from './utils/chartOption.js'
import { formatDateTime, money, pct } from './utils/format.js'

const {
  prices,
  purity,
  today,
  config,
  marketOpen,
  loading,
  error,
  feedError,
  lastSyncAt,
  liveHistory,
  retryLoad,
} = useDashboard()

const {
  chart,
  chartError,
  loading: chartLoading,
  refresh: refreshChart,
  retry: retryChart,
} = useChart()

const { unit, setUnit } = useDisplayPrefs()

const gold = computed(() => prices.value?.metals?.XAU ?? null)
const silver = computed(() => prices.value?.metals?.XAG ?? null)
const goldPurity = computed(() => purity.value?.purity ?? [])
const source = computed(() => gold.value?.source || 'gold-api.com')

function toNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function purityLot(label) {
  const row = goldPurity.value.find((entry) => entry.label === label)
  return toNumber(row?.per_lot)
}

// Market strip, INR only (§6).
const gold24k = computed(() => purityLot('Gold 24K') ?? toNumber(gold.value?.inr_10g))
const gold22k = computed(() => {
  const lot = purityLot('Gold 22K')
  if (lot !== null) return lot
  const base = gold24k.value
  return base === null ? null : (base * 22) / 24
})
const silverKg = computed(() => {
  const per10 = purityLot('Silver 999')
  if (per10 !== null) return per10 * 100
  const perGram = toNumber(silver.value?.inr_per_gram)
  return perGram === null ? null : perGram * 1000
})

const goldTaxPercent = computed(() => toNumber(config.value?.effective_tax_percent?.gold))
const silverTaxPercent = computed(() => toNumber(config.value?.effective_tax_percent?.silver))

const goldSpark = computed(() => liveHistory.value.map((reading) => reading.gold))
const silverSpark = computed(() => liveHistory.value.map((reading) => reading.silver))

// Status pill (§5.2). The age is time since the last reading this client
// received, so it resets on every poll.
const now = ref(Date.now())
let clock = null
const statusAge = computed(() =>
  lastSyncAt.value ? Math.max(0, (now.value - lastSyncAt.value) / 1000) : null,
)
const statusState = computed(() => {
  if (feedError.value) return 'unavailable'
  if (!prices.value) return loading.value ? 'loading' : 'unavailable'
  // The live hub provides fresh data directly from the API, so we consider it
  // live unless the feed explicitly reports unavailable. The poll fallback may
  // report stale, but WebSocket updates override that.
  if (prices.value.feed?.status === 'UNAVAILABLE') return 'unavailable'
  if (prices.value.feed?.status === 'STALE' && !lastSyncAt.value) return 'delayed'
  if (!marketOpen.value) return 'closed'
  return 'live'
})

const unitOptions = [
  { value: 'g', label: 'per gram' },
  { value: 'g10', label: 'per 10 g' },
]

// Ticker (§18): decorative duplicate of the card values.
const tickerItems = computed(() => {
  const rows = []
  if (gold.value) {
    rows.push({
      label: 'Gold 24K',
      price: money(gold24k.value, 0),
      unit: '/ 10 g',
      move: gold.value.open ? pct(((gold24k.value - gold.value.open) / gold.value.open) * 100) : null,
      direction: gold.value.open && gold24k.value >= gold.value.open ? 'up' : 'down',
    })
  }
  if (silver.value) {
    rows.push({
      label: 'Silver 999',
      price: money(silverKg.value, 0),
      unit: '/ kg',
      move: silver.value.open
        ? pct(
            ((toNumber(silver.value.inr_10g) - silver.value.open) / silver.value.open) * 100,
          )
        : null,
      direction:
        silver.value.open && toNumber(silver.value.inr_10g) >= silver.value.open ? 'up' : 'down',
    })
  }
  return rows
})

// Chart ------------------------------------------------------------------
const selectedRange = ref('Live')
const selectedSeries = ref('24K')

const rangeOptions = [
  { value: 'Live', label: 'Live' },
  { value: '1D', label: '1D' },
  { value: '7D', label: '7D' },
  { value: '30D', label: '30D' },
]

// The series list lives in chartOption; only the theme-aware swatch colours
// are page concerns here.
const SERIES_SWATCH = {
  '24K': 'var(--series-24k)',
  '22K': 'var(--series-22k)',
  '18K': 'var(--series-18k)',
  999: 'var(--series-999)',
}

const seriesOptions = CHART_SERIES.map((series) => ({
  value: series.value,
  label: series.value,
  ariaLabel: series.value === '999' ? 'Silver 999' : `Gold ${series.value}`,
  swatch: {
    color: SERIES_SWATCH[series.value],
    dashed: series.line === 'dashed',
    dotted: series.line === 'dotted',
  },
}))

const seriesDef = computed(
  () => CHART_SERIES.find((entry) => entry.value === selectedSeries.value) || CHART_SERIES[0],
)

const liveMode = computed(() => selectedRange.value === 'Live')

// Rows normalise both sources to per-10 g gold and per-kg silver.
const chartRows = computed(() => {
  const cap = 500
  if (liveMode.value) {
    const rows = liveHistory.value.map((reading) => ({
      at: reading.at,
      gold: reading.gold,
      silver: reading.silver === null ? null : reading.silver * 100,
    }))
    return rows.slice(-cap)
  }
  const labels = chart.value?.labels
  if (!Array.isArray(labels)) return []
  const rows = labels.map((label, index) => {
    const silverPerGram = toNumber(chart.value.silver?.[index])
    return {
      at: label,
      gold: toNumber(chart.value.gold?.[index]),
      silver: silverPerGram === null ? null : silverPerGram * 1000,
    }
  })
  return rows.slice(-cap)
})

const selectedValues = computed(() =>
  chartRows.value.map((row) =>
    selectedSeries.value === '999'
      ? row.silver
      : row.gold === null
        ? null
        : row.gold * seriesDef.value.factor,
  ),
)

const chartLabels = computed(() => chartRows.value.map((row) => row.at))

const chartEmptyText = computed(() =>
  liveMode.value ? 'Waiting for the next live reading.' : 'No saved prices for this range yet.',
)

// The chart panel keeps one persistent polite region. Rendering a live region
// together with its first message is unreliable, and a range change that
// fails or finds no readings must not pass silently.
const chartStatus = ref('')
const chartStateMessage = computed(() => {
  // Loading first: a retry has to announce itself even while the previous
  // error is still on screen, otherwise repeating a failure stays silent.
  if (chartLoading.value) return 'Loading saved prices.'
  if (chartError.value) return 'Price history could not load. Prices above are unaffected.'
  if (chartLabels.value.length > 1) return ''
  return liveMode.value ? 'Waiting for the next live reading.' : 'No saved prices for this range yet.'
})
// The first load already speaks the prices and the market state, so the chart
// only announces once the user has driven it (range change or retry).
let chartTouched = false
watch(chartStateMessage, (message) => {
  if (!chartTouched) return
  chartStatus.value = message
})

function retryChartNow() {
  chartTouched = true
  retryChart()
}

// Every "how this is calculated" link should open the disclosure, not scroll
// to a summary that is still collapsed.
function openCalculation() {
  calcRef.value?.open()
}

function onAppClick(event) {
  const target = event.target
  if (!(target instanceof Element) || !target.closest('a[href="#calculation"]')) return
  event.preventDefault()
  if (window.location.hash !== '#calculation') {
    window.history.pushState(null, '', '#calculation')
  }
  openCalculation()
}

function syncCalculationHash() {
  if (window.location.hash === '#calculation') openCalculation()
}

function onRangeChange(range) {
  if (range === selectedRange.value) return
  chartTouched = true
  selectedRange.value = range
  if (range !== 'Live') refreshChart(range)
}

function changePct(value, latest) {
  if (value === null || latest === null || !latest) return '–'
  const change = ((value - latest) / latest) * 100
  return `${change >= 0 ? '+' : '−'}${Math.abs(change).toFixed(2)}%`
}

const tableRows = computed(() => {
  const values = selectedValues.value
  const latest = [...values].reverse().find((value) => value !== null) ?? null
  const rows = chartRows.value.map((row, index) => {
    const value = values[index] ?? null
    return {
      key: `${row.at}-${index}`,
      time: formatDateTime(row.at) + ' IST',
      value: value === null ? '–' : money(value, 0),
      change: changePct(value, latest),
    }
  })
  return rows.slice(-200)
})

// Calculator -------------------------------------------------------------
const calcRef = ref(null)

function openCalculator({ metal, purity: karat }) {
  calcRef.value?.openFor(metal, karat)
}

// Prices are announced here; the market state is announced by StatusPill, so
// a transition is never spoken twice. The summary is rewritten only when a
// value changes: the age ticks every second and would otherwise turn this
// polite region into a repeating interruption.
const statusSummary = ref('')
let lastSummaryKey = ''

function refreshSummary() {
  if (!prices.value) return
  const key = [gold24k.value, silverKg.value].join('|')
  if (key === lastSummaryKey) return
  lastSummaryKey = key
  const goldText = money(gold24k.value, 0)
  const silverText = money(silverKg.value, 0)
  statusSummary.value = `Gold ${goldText} per 10 grams, Silver ${silverText} per kilogram.`
}

// Covers the first snapshot (even one seeded before mount) and every later
// price change; unchanged values announce nothing.
watch(prices, refreshSummary, { immediate: true })

onMounted(() => {
  clock = setInterval(() => {
    now.value = Date.now()
  }, 1000)
  // A direct visit to /#calculation should land on the open panel.
  syncCalculationHash()
  window.addEventListener('hashchange', syncCalculationHash)
})

onUnmounted(() => {
  clearInterval(clock)
  window.removeEventListener('hashchange', syncCalculationHash)
})
</script>

<template>
  <div class="app" @click="onAppClick">
    <a class="skip-link" href="#main">Skip to prices</a>

    <HeaderBar
      :state="statusState"
      :age="statusAge"
      :captured-at="prices?.captured_at ?? null"
      :retry="retryLoad"
    />

    <div v-if="tickerItems.length" class="ticker" aria-hidden="true">
      <div class="ticker-track">
        <div v-for="copy in 2" :key="copy" class="ticker-group">
          <span v-for="item in tickerItems" :key="`${copy}-${item.label}`" class="ticker-item">
            <b>{{ item.label }}</b>
            <span class="ticker-price">{{ item.price }}</span>
            <span>{{ item.unit }}</span>
            <span v-if="item.move" :class="item.direction">{{ item.move }}</span>
          </span>
        </div>
      </div>
    </div>

    <main id="main" class="main" tabindex="-1" :aria-busy="loading && !prices ? 'true' : undefined">
      <section class="intro">
        <p class="eyebrow">PRECIOUS METALS · INDIA</p>
        <h1>Bullion prices in India</h1>
        <p class="lede">International spot converted to INR · All timestamps in IST.</p>
      </section>

      <p class="sr-only" aria-live="polite">{{ statusSummary }}</p>

      <div v-if="error" class="error-banner" role="alert">
        {{ error }}
        <button type="button" @click="retryLoad">Try again</button>
      </div>

      <MarketContext
        :gold24k="gold24k"
        :gold22k="gold22k"
        :silver-kg="silverKg"
        :source="source"
      />

      <div class="unit-row">
        <span class="unit-row-label">Price unit</span>
        <SegmentedControl
          :model-value="unit"
          :options="unitOptions"
          label="Price unit"
          name="price-unit"
          @update:model-value="setUnit"
        />
      </div>

      <section class="quote-grid" aria-label="Current prices">
        <template v-if="prices">
          <QuoteCard
            metal="gold"
            :quote="gold"
            :day="today?.gold"
            :purity="goldPurity"
            :unit="unit"
            :tax-percent="goldTaxPercent"
            :spark="goldSpark"
            @calculate="openCalculator"
          />
          <QuoteCard
            metal="silver"
            :quote="silver"
            :day="today?.silver"
            :unit="unit"
            :tax-percent="silverTaxPercent"
            :spark="silverSpark"
            @calculate="openCalculator"
          />
        </template>

        <template v-else-if="loading">
          <div class="skeleton" aria-hidden="true">
            <span class="skeleton-line short"></span>
            <span class="skeleton-line price"></span>
            <span class="skeleton-line"></span>
            <span class="skeleton-line block"></span>
          </div>
          <div class="skeleton" aria-hidden="true">
            <span class="skeleton-line short"></span>
            <span class="skeleton-line price"></span>
            <span class="skeleton-line"></span>
            <span class="skeleton-line block"></span>
          </div>
        </template>

        <template v-else>
          <div v-for="metal in ['gold', 'silver']" :key="metal" class="quote-unavailable">
            <p class="quote-unavailable-metal">{{ metal === 'gold' ? 'Gold' : 'Silver' }}</p>
            <p class="quote-unavailable-value" aria-hidden="true">–</p>
            <p class="quote-unavailable-note">
              Price unavailable. The feed could not be reached.
            </p>
          </div>
        </template>
      </section>

      <section class="panel chart-panel" aria-label="Saved price history">
        <PanelHead
          eyebrow="PRICE HISTORY"
          title="Saved prices over time"
          caption="Each point is a saved reading, not a live quote."
        >
          <template #control>
            <SegmentedControl
              :model-value="selectedRange"
              :options="rangeOptions"
              label="Chart range"
              name="chart-range"
              size="sm"
              @update:model-value="onRangeChange"
            />
          </template>
        </PanelHead>

        <div class="series-row">
          <SegmentedControl
            :model-value="selectedSeries"
            :options="seriesOptions"
            label="Chart series"
            name="chart-series"
            size="sm"
            @update:model-value="selectedSeries = $event"
          />
          <span class="series-unit data">{{ seriesDef.value }} · {{ seriesDef.unit }}</span>
        </div>

        <div class="chart-area">
          <div v-if="!liveMode && chartError" class="chart-empty">
            <strong>Price history couldn't load</strong>
            <span>Prices above are unaffected.</span>
            <button type="button" @click="retryChartNow">Retry</button>
          </div>

          <div v-else-if="chartLabels.length > 1" class="chart-graphic">
            <PriceChart
              :labels="chartLabels"
              :values="selectedValues"
              :name="selectedSeries"
              :unit="seriesDef.unit"
              :line="seriesDef.line"
              describedby="chart-table"
            />
          </div>

          <div v-else class="chart-empty">
            <strong>{{ chartLoading && !liveMode ? 'Loading saved prices' : chartEmptyText }}</strong>
            <span v-if="chartLoading && !liveMode">Fetching the selected range…</span>
            <span v-else>Readings appear here once they are recorded.</span>
          </div>
        </div>

        <p class="sr-only" role="status" aria-atomic="true">{{ chartStatus }}</p>

        <details v-if="tableRows.length" class="chart-data">
          <summary>View these readings as a table</summary>
          <div class="chart-data-scroll" role="region" aria-label="Historical prices" tabindex="0">
            <table id="chart-table">
              <caption class="sr-only">Saved prices for the selected series and range</caption>
              <thead>
                <tr>
                  <th scope="col">Date and time (IST)</th>
                  <th scope="col">Series</th>
                  <th scope="col">Price</th>
                  <th scope="col">Unit</th>
                  <th scope="col">% change</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in tableRows" :key="row.key">
                  <th scope="row">{{ row.time }}</th>
                  <td>{{ seriesDef.value }}</td>
                  <td>{{ row.value }}</td>
                  <td>{{ seriesDef.unit }}</td>
                  <td>{{ row.change }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <TelegramCta />

      <CalcSection ref="calcRef" :gold="gold" :silver="silver" :config="config" />

      <p class="disclaimer">
        Prices are indicative spot conversions. Dealer premiums, making charges and local taxes vary.
        They are information, not investment advice.
      </p>
    </main>

    <footer class="site-footer">
      <span v-if="prices">Last update {{ formatDateTime(prices.captured_at) }} IST</span>
      <span v-else>Waiting for the price feed</span>
      <span>{{ source }}</span>
      <a class="footer-link" href="#calculation">How this is calculated</a>
    </footer>
  </div>
</template>

<style scoped>
.main {
  display: flex;
  flex-direction: column;
  gap: 20px;
  max-width: var(--max-width);
  margin: 0 auto;
  padding: 28px 24px 40px;
}

.intro {
  padding: 4px 0 0;
}

.eyebrow {
  margin: 0 0 6px;
  color: var(--gold);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.intro h1 {
  margin: 0;
  color: var(--ink);
  font-family: var(--font-display);
  font-size: clamp(32px, 4vw, 44px);
  font-weight: 400;
  letter-spacing: -0.02em;
  line-height: 1.05;
}

.lede {
  margin: 8px 0 0;
  color: var(--mute);
  font-size: 12px;
}

.unit-row {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 12px;
  margin-top: 2px;
}

.unit-row-label {
  color: var(--mute);
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.ticker-item .up {
  color: var(--up);
}

.ticker-item .down {
  color: var(--down);
}

.quote-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: stretch;
  gap: 16px;
}

.quote-unavailable {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 320px;
  padding: 22px 24px;
  border: 1px dashed var(--line-strong);
  border-radius: var(--radius-card);
  background: color-mix(in srgb, var(--panel) 70%, transparent);
}

.quote-unavailable-metal {
  margin: 0;
  color: var(--ink);
  font-family: var(--font-display);
  font-size: 24px;
  line-height: 1;
}

.quote-unavailable-value {
  margin: 0;
  color: var(--mute);
  font-size: 40px;
  line-height: 1;
}

.quote-unavailable-note {
  margin: auto 0 0;
  max-width: 34ch;
  color: var(--mute);
  font-size: 11px;
  line-height: 1.55;
}

.skeleton {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 340px;
  padding: 22px 24px;
  border: 1px solid var(--line);
  border-radius: var(--radius-card);
  background: var(--panel-glass);
}

.skeleton-line {
  display: block;
  height: 12px;
  border-radius: 6px;
  background: var(--chip);
  animation: shimmer 1.4s ease-in-out infinite;
}

.skeleton-line.short {
  width: 34%;
}

.skeleton-line.price {
  width: 70%;
  height: 38px;
}

.skeleton-line.block {
  height: 84px;
}

@keyframes shimmer {
  0%,
  100% {
    opacity: 0.65;
  }

  50% {
    opacity: 1;
  }
}

.panel {
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: var(--radius-panel);
  background: var(--panel-glass);
  backdrop-filter: blur(8px);
}

.series-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 10px 18px;
  border-bottom: 1px solid var(--line);
}

.series-unit {
  color: var(--ink-2);
  font-size: 11px;
}

.chart-area {
  min-height: 320px;
  padding: 6px 8px 0;
}

.chart-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 280px;
  padding: 24px;
  color: var(--mute);
  text-align: center;
}

.chart-empty strong {
  color: var(--ink-2);
  font-size: 13px;
}

.chart-empty span {
  max-width: 380px;
  font-size: 12px;
}

.chart-empty button {
  min-height: 44px;
  margin-top: 4px;
  padding: 8px 16px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-control);
  background: var(--bg);
  color: var(--ink);
  font: inherit;
  font-size: 12px;
  font-weight: 650;
}

.chart-data {
  margin: 0 17px 15px;
  color: var(--ink-2);
  font-size: 11px;
}

.chart-data summary {
  min-height: 44px;
  padding: 12px 0;
  cursor: pointer;
  font-weight: 650;
}

.chart-data-scroll {
  max-height: 280px;
  overflow: auto;
}

.chart-data-scroll:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: -2px;
}

.disclaimer {
  margin: 0;
  padding: 0 4px;
  color: var(--mute);
  font-size: 11px;
  line-height: 1.6;
}

.site-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: 6px 24px;
  max-width: var(--max-width);
  margin: 0 auto;
  padding: 0 24px 28px;
  color: var(--mute);
  font-size: 11px;
}

.footer-link {
  /* A standalone link needs a 24 px pointer target; the text alone is 17 px. */
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  color: var(--ink-2);
  text-underline-offset: 3px;
}

@media (max-width: 760px) {
  .main {
    gap: 14px;
    padding: 20px 16px 28px;
  }

  .site-footer {
    padding: 0 16px 24px;
  }

  .quote-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .series-row {
    align-items: flex-start;
    flex-direction: column;
  }
}

@media (max-width: 400px) {
  .main {
    padding-left: 12px;
    padding-right: 12px;
  }

  .site-footer {
    padding: 0 12px 24px;
  }

  .unit-row {
    align-items: flex-start;
    flex-direction: column;
    gap: 8px;
  }
}
</style>
