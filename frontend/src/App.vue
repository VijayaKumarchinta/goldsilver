<script setup>
import { computed } from 'vue'

import HeaderBar from './components/HeaderBar.vue'
import StatusCard from './components/StatusCard.vue'
import MarketContext from './components/MarketContext.vue'
import CalcSection from './components/CalcSection.vue'
import PriceChart from './components/PriceChart.vue'
import QuoteCard from './components/QuoteCard.vue'
import TelegramCta from './components/TelegramCta.vue'
import { toNumber } from './api/client.js'
import { useChart } from './composables/useChart'
import { useDashboard } from './composables/useDashboard'
import { formatDateTime, formatTime, money } from './utils/format.js'

const {
  config,
  today,
  prices,
  purity,
  marketOpen,
  loading,
  error,
  retryLoad,
} = useDashboard()

const {
  chart,
  chartError,
  chartRange,
  loading: chartLoading,
  refresh: refreshChart,
  retry: retryChart,
} = useChart()

const gold = computed(() => prices.value?.metals?.XAU ?? null)
const silver = computed(() => prices.value?.metals?.XAG ?? null)
const goldPurity = computed(() => purity.value?.purity || [])
const usdInrRate = computed(() => {
  return toNumber(prices.value?.fx?.USD_INR) ?? null
})

const usdInr = computed(() => {
  const rate = usdInrRate.value
  return rate === null ? '–' : rate.toFixed(4)
})
const source = computed(() => gold.value?.source || 'gold-api.com')

// One status word for the header, plus its full wording for the live region.
const statusText = computed(() => {
  if (!prices.value) return loading.value ? 'Connecting…' : 'Prices unavailable'
  const time = prices.value.captured_at ? `${formatTime(prices.value.captured_at)} IST` : 'unknown time'
  if (prices.value.feed?.stale) return `Delayed · last update ${time}`
  if (marketOpen.value) return 'Live'
  return `Market closed · last price ${time}`
})

const statusTone = computed(() => {
  if (!prices.value) return 'unknown'
  if (prices.value.feed?.stale) return 'delayed'
  return marketOpen.value ? 'live' : 'closed'
})

// Chart values are saved readings, not live quotes.
function chartValue(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

const CHART_ROW_CAP = 500

const chartRows = computed(() => {
  if (!Array.isArray(chart.value?.labels)) return []
  const rows = chart.value.labels.map((label, index) => ({
    key: `${label}-${index}`,
    label: formatDateTime(label) + ' IST',
    gold: chartValue(chart.value.gold?.[index]),
    silver: chartValue(chart.value.silver?.[index]),
  })).filter((row) => row.gold !== null || row.silver !== null)
  if (rows.length > CHART_ROW_CAP) {
    return rows.slice(-CHART_ROW_CAP)
  }
  return rows
})

const chartRowsCapped = computed(() => chartRows.value.length >= CHART_ROW_CAP && chart.value?.labels?.length > CHART_ROW_CAP)

const chartSummary = computed(() => {
  if (chartError.value) {
    return `Saved prices could not be loaded. ${chartError.value}`
  }
  if (chartLoading.value && !chart.value) return 'Loading saved prices.'
  if (!chartRows.value.length) {
    return chart.value?.note || `No saved readings for the ${chartRange.value} range yet.`
  }
  const last = chartRows.value[chartRows.value.length - 1]
  const parts = []
  if (last.gold !== null) parts.push(`gold ${money(last.gold)} per 10 g`)
  if (last.silver !== null) parts.push(`silver ${money(last.silver)} per g`)
  return `${chartRange.value} saved prices: ${chartRows.value.length} readings, latest ${last.label}. ${parts.join('; ')}.`
})

function onRangeChange(range) {
  if (range === chartRange.value) return
  refreshChart(range)
}
</script>

<template>
  <div class="app">
    <a class="skip-link" href="#main">Skip to prices</a>
    <HeaderBar :market-status="statusText" />

    <main id="main" class="main" tabindex="-1" :aria-busy="loading && !prices ? 'true' : undefined">
            <section class="intro">
        <div>
          <p class="eyebrow">PRECIOUS METALS · INDIA</p>
          <h1>Gold &amp; silver prices in India</h1>
          <p class="lede">International spot converted to INR · All timestamps in IST.</p>
        </div>
        <StatusCard
          status="{{ statusText }}"
          :tone="statusTone"
          :captured-at="prices?.captured_at ?? null"
        />
      </section>

      <p class="sr-only" aria-live="polite">{{ statusText }}</p>
            <div v-if="error" class="error-banner" role="alert">
        {{ error }}
        <button type="button" @click="retryLoad">Try again</button>
      </div>

      <MarketContext
        :usd-inr="usdInrRate"
        :gold-usd-oz="gold?.usd_oz ?? null"
        :silver-usd-oz="silver?.usd_oz ?? null"
        :source="source"
        :captured-at="prices?.captured_at ?? null"
      />

      <section class="quote-grid" aria-label="Current prices">
        <template v-if="prices">
          <QuoteCard metal="gold" :quote="gold" :day="today?.gold" :purity="goldPurity" :fx="usdInrRate" />
          <QuoteCard metal="silver" :quote="silver" :day="today?.silver" :fx="usdInrRate" />
        </template>
        <template v-else-if="loading">
          <div class="quote-card skeleton" aria-hidden="true">
            <span class="skeleton-line short"></span>
            <span class="skeleton-line price"></span>
            <span class="skeleton-line"></span>
          </div>
          <div class="quote-card skeleton" aria-hidden="true">
            <span class="skeleton-line short"></span>
            <span class="skeleton-line price"></span>
            <span class="skeleton-line"></span>
          </div>
        </template>
      </section>

      <section class="panel chart-panel" aria-labelledby="chart-title">
        <div class="panel-head">
          <div>
            <p class="eyebrow">PRICE HISTORY</p>
            <h2 id="chart-title">Saved gold and silver prices</h2>
            <p class="caption">Each point is a saved reading, not a live quote.</p>
          </div>
          <div class="range-switch" role="group" aria-label="Chart range">
            <button
              v-for="range in ['1D', '7D', '30D']"
              :key="range"
              type="button"
              :aria-pressed="chartRange === range"
              @click="onRangeChange(range)"
            >
              {{ range }}<span class="sr-only">, {{ range === '1D' ? 'last 1 day' : range === '7D' ? 'last 7 days' : 'last 30 days' }}</span>
            </button>
          </div>
        </div>

        <p class="sr-only" aria-live="polite">{{ chartSummary }}</p>
        <div class="chart-area">
          <div v-if="chartError" class="chart-empty">
            <strong>Could not load saved prices</strong>
            <span>{{ chartError }}</span>
            <button type="button" @click="retryChart">Try again</button>
          </div>
          <div
            v-else-if="chart?.labels?.length"
            class="chart-graphic"
            role="img"
            :aria-label="`Saved ${chartRange} history: gold in rupees per 10 grams, silver in rupees per gram`"
          >
            <PriceChart
              :labels="chart.labels"
              :gold-data="chart.gold"
              :silver-data="chart.silver"
            />
          </div>
          <div v-else class="chart-empty">
            <strong>{{ chartLoading ? 'Loading saved prices' : 'No saved readings in this range' }}</strong>
            <span>{{ chartLoading ? 'Fetching the selected range…' : (chart?.note || 'Readings appear once the backend records them.') }}</span>
          </div>
        </div>

        <details v-if="chartRows.length && !chartError" class="chart-data">
          <summary>View these readings as a table</summary>
          <div class="chart-data-scroll" role="region" aria-label="Historical gold and silver prices" tabindex="0">
            <table>
              <caption class="sr-only">Saved prices for the selected range</caption>
              <thead>
                <tr>
                  <th scope="col">Date and time (IST)</th>
                  <th scope="col">Gold, ₹ / 10 g</th>
                  <th scope="col">Silver, ₹ / g</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in chartRows" :key="row.key">
                  <th scope="row">{{ row.label }}</th>
                  <td>{{ row.gold === null ? '–' : money(row.gold) }}</td>
                  <td>{{ row.silver === null ? '–' : money(row.silver) }}</td>
                </tr>
              </tbody>
            </table>
            <p v-if="chartRowsCapped" class="chart-data-cap-note" aria-live="polite">
              Showing the latest 500 of {{ chart.value.labels.length }} readings.
            </p>
          </div>
        </details>
      </section>

      <TelegramCta />

              <details class="calc-details">
          <summary>How these prices are worked out</summary>
        <CalcSection
          :gold="gold"
          :fx="toNumber(prices?.fx?.USD_INR)"
          :gold-tax-percent="config?.effective_tax_percent?.gold ?? gold?.tax_percent ?? null"
          :config="config"
        />
        <p class="disclaimer">Prices are indicative spot conversions. Dealer premiums, making charges and local taxes vary. They are information, not investment advice.</p>
      </details>

    </main>

                <footer class="site-footer">
      <span v-if="prices">Last update {{ formatDateTime(prices.captured_at) }} IST</span>
      <span v-else>Waiting for the price feed</span>
      <span>{{ source }} · USD/INR {{ usdInr }}</span>
      <span class="footer-disclaimer">Indicative spot conversions. Not investment advice.</span>
    </footer>
  </div>
</template>

<style scoped>
.main {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 1120px;
  margin: 0 auto;
  padding: 28px 24px 40px;
}

.intro {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
}

.eyebrow {
  margin: 0 0 6px;
  color: var(--gold);
  font-size: 11px;
  font-weight: 800;
  letter-spacing: .12em;
  text-transform: uppercase;
}

.intro h1 {
  margin: 0;
  color: var(--ink);
  font-size: clamp(25px, 3vw, 34px);
  font-weight: 720;
  letter-spacing: -.04em;
  line-height: 1.1;
}

.lede {
  margin: 8px 0 0;
  color: var(--mute);
  font-size: 13px;
}

.status {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 250px;
  padding: 11px 14px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel);
}

.status > div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.status strong { color: var(--ink); font-size: 12px; }
.status span:not(.status-dot) { color: var(--mute); font-size: 11px; }

.status-dot {
  width: 9px;
  height: 9px;
  flex: none;
  border-radius: 50%;
  background: var(--up);
}

.status.delayed .status-dot { background: var(--gold); }
.status.closed .status-dot { background: var(--silver); }
.status.unknown .status-dot { background: var(--mute); }

.quote-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 16px;
}

.skeleton { gap: 14px; border-top-color: var(--line); }
.skeleton-line {
  display: block;
  height: 12px;
  border-radius: 6px;
  background: var(--chip);
  animation: shimmer 1.4s ease-in-out infinite;
}
.skeleton-line.short { width: 34%; }
.skeleton-line.price { width: 70%; height: 38px; }

@keyframes shimmer {
  0%, 100% { opacity: .65; }
  50% { opacity: 1; }
}

.panel {
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--panel);
  overflow: hidden;
}

.panel-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  padding: 17px 18px 13px;
  border-bottom: 1px solid var(--line);
}

.panel-head h2 {
  margin: 0;
  color: var(--ink);
  font-size: 17px;
  font-weight: 750;
  letter-spacing: -.02em;
}

.caption { margin: 5px 0 0; color: var(--mute); font-size: 11px; }

.range-switch {
  display: flex;
  flex: none;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--bg);
}

.range-switch button {
  min-width: 44px;
  min-height: 44px;
  padding: 6px 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--mute);
  font-size: 11px;
  font-weight: 700;
}

.range-switch button[aria-pressed="true"] {
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 1px 3px rgba(0, 0, 0, .1);
}

.chart-area { min-height: 320px; padding: 7px 8px 0; }
.chart-area :deep(.chart-wrap) { height: 340px; }

.chart-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 290px;
  padding: 24px;
  color: var(--mute);
  text-align: center;
}

.chart-empty strong { color: var(--ink-2); font-size: 13px; }
.chart-empty span { max-width: 380px; font-size: 12px; }

.chart-empty button {
  min-height: 44px;
  margin-top: 4px;
  padding: 8px 16px;
  border: 1px solid var(--line-strong);
  border-radius: 8px;
  background: var(--bg);
  color: var(--ink);
  font: inherit;
  font-weight: 700;
}

.chart-data { margin: 0 17px 15px; color: var(--ink-2); font-size: 11px; }
.chart-data summary {
  min-height: 44px;
  padding: 12px 0;
  cursor: pointer;
  font-weight: 650;
}
.chart-data-scroll { max-height: 280px; overflow: auto; }
.chart-data table { width: 100%; }
.chart-data-cap-note {
  margin: 6px 0 0;
  color: var(--mute);
  font-size: 10px;
  font-style: italic;
}

.calc-details {
  padding: 14px 18px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--panel);
}

.calc-details summary {
  min-height: 44px;
  padding: 12px 0;
  cursor: pointer;
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
}
.calc-details :deep(.calc-section) { max-width: none; margin-top: 12px; padding: 0; border: 0; background: transparent; }
.disclaimer { margin: 12px 0 0; color: var(--mute); font-size: 11px; line-height: 1.6; }

.site-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 6px 16px;
  max-width: 1180px;
  margin: 0 auto;
  padding: 0 24px 28px;
  color: var(--mute);
  font-size: 11px;
}

.footer-disclaimer {
  color: var(--mute);
  font-size: 10px;
  font-style: italic;
}

@media (max-width: 760px) {
  .main { gap: 14px; padding: 20px 14px 24px; }
  .site-footer { padding: 0 14px 24px; }
  .intro { align-items: stretch; flex-direction: column; gap: 12px; }
  .status { min-width: 0; }
  .quote-grid { grid-template-columns: minmax(0, 1fr); }
  .panel-head { align-items: flex-start; flex-direction: column; }
}
</style>
