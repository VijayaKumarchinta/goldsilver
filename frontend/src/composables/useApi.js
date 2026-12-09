import { ref, onMounted, onUnmounted, shallowRef, watch } from 'vue'
import { usePricePoller } from './usePricePoller'

const apiBase = (import.meta.env.VITE_API_BASE || '/api').replace(/\/+$/, '')

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

// The REST endpoint reports `gold`/`silver` with a per-10g close, while the
// poller's `/prices/latest` body reports `metals.XAU`/`metals.XAG` with a
// per-gram rate. Normalise both into the single quote shape the page renders.
function normalizeQuote(quote) {
  if (!quote) return null
  const perGram = toNumber(quote.inr_per_gram) ?? toNumber(quote.inr_gram)
  const per10g = toNumber(quote.inr_10g)
    ?? toNumber(quote.inr_per_10g)
    ?? toNumber(quote.close)
    ?? (perGram === null ? null : perGram * 10)
  return {
    ...quote,
    inr_per_gram: perGram,
    inr_10g: per10g,
    inr_tax_gram: toNumber(quote.tax_inr_per_gram) ?? toNumber(quote.inr_tax_gram),
    inr_tax_10g: toNumber(quote.tax_inr_per_10g) ?? toNumber(quote.inr_tax_10g),
    tax_percent: toNumber(quote.tax_percent),
    usd_oz: toNumber(quote.usd_oz) ?? toNumber(quote.usd_per_oz),
    close: per10g,
    open: toNumber(quote.open) ?? toNumber(quote.open_per_10g),
    feed_status: quote.feed_status || (quote.live ? 'LIVE' : 'STALE'),
    live: Boolean(quote.live),
  }
}

function normalizeSnapshot(data) {
  if (!data || typeof data !== 'object') return null
  const metals = data.metals && typeof data.metals === 'object'
    ? data.metals
    : { XAU: data.gold, XAG: data.silver }
  return {
    ...data,
    metals: {
      XAU: normalizeQuote(metals.XAU),
      XAG: normalizeQuote(metals.XAG),
    },
    fx: data.fx || {},
    market: data.market || null,
    feed: data.feed || null,
  }
}

async function getJson(path, label, signal) {
  const response = await fetch(apiBase + path, signal ? { signal } : undefined)
  if (!response.ok) {
    throw new Error(`${label} failed (${response.status})`)
  }
  return response.json()
}

// A superseded request is not a failure: it is the intended outcome of starting
// a newer one.
function isAbort(error) {
  return error?.name === 'AbortError'
}

export function useApi() {
  const prices = shallowRef(null)
  const chart = shallowRef(null)
  const purity = shallowRef(null)
  const today = shallowRef(null)
  const config = ref(null)
  const loading = ref(false)
  const error = ref(null)
  const marketOpen = ref(false)
  const chartError = ref(null)
  const chartRange = ref('1D')
  const { latest, connected } = usePricePoller()

  // Live updates win over the initial REST snapshot. When a poll omits the
  // feed health block, keep the one we already have.
  watch(
    latest,
    (snapshot) => {
      if (!snapshot) return
      const normalized = normalizeSnapshot(snapshot)
      if (!normalized) return
      prices.value = { ...normalized, feed: normalized.feed ?? prices.value?.feed ?? null }
      marketOpen.value = Boolean(normalized.market_open)
    },
    { immediate: true },
  )

  watch(connected, (isConnected) => {
    if (isConnected) loadAll()
  })

  // Each loader aborts its own previous request. Without this a slow response
  // for an older range can land after a newer one and overwrite the chart the
  // user is now looking at.
  let chartAbort = null

  async function loadChart() {
    chartAbort?.abort()
    const controller = new AbortController()
    chartAbort = controller
    try {
      return await getJson(`/prices/chart/${chartRange.value}`, 'Chart refresh', controller.signal)
    } catch (e) {
      if (!isAbort(e)) {
        const message = friendlyError(e?.message ?? 'Chart refresh failed')
        error.value = message
        chartError.value = message
      }
      throw e
    } finally {
      if (chartAbort === controller) chartAbort = null
    }
  }

  // A browser network failure says only "Failed to fetch", which tells a reader
  // nothing. Keep server-provided messages, replace transport jargon.
  function friendlyError(message) {
    if (/failed to fetch|networkerror|load failed/i.test(String(message))) {
      return 'Could not reach the price service. Check the connection and try again.'
    }
    return message
  }

  async function loadAll() {
    loading.value = true
    error.value = null
    const [latestResult, chartResult, purityResult, configResult, todayResult] =
      await Promise.allSettled([
        getJson('/prices/latest', 'Price feed'),
        loadChart(),
        getJson('/prices/purity', 'Purity load'),
        getJson('/config', 'Config load'),
        getJson('/prices/today', 'Today high and low'),
      ])

    if (latestResult.status === 'fulfilled') {
      const snapshot = normalizeSnapshot(latestResult.value)
      if (snapshot) {
        prices.value = snapshot
        marketOpen.value = Boolean(snapshot.market_open)
      }
    }
    if (chartResult.status === 'fulfilled') {
      chart.value = chartResult.value
      chartError.value = null
    }
    if (purityResult.status === 'fulfilled') purity.value = purityResult.value
    if (configResult.status === 'fulfilled') config.value = configResult.value
    if (todayResult.status === 'fulfilled') today.value = todayResult.value

    const failure = [latestResult, chartResult, purityResult]
      .find((result) => result.status === 'rejected' && !isAbort(result.reason))
    if (failure) {
      const message = friendlyError(failure.reason?.message || 'Some dashboard data could not be loaded')
      error.value = connected.value ? message : `Price feed unavailable - ${message}`
    }
    loading.value = false
  }

  // The backend records a chart snapshot every 5 minutes, so refetch the
  // selected range on the same cadence while the page stays open.
  async function refreshChartData() {
    const previousChartError = chartError.value
    try {
      chart.value = await loadChart()
      chartError.value = null
      if (previousChartError && error.value === previousChartError) error.value = null
    } catch (e) {
      // Keep the last good chart hidden behind the error state; loadChart has
      // already recorded why the request failed.
      if (isAbort(e)) return
    }
  }

  function refreshChart(range) {
    chartRange.value = range
    return refreshChartData()
  }

  function retryChart() {
    return refreshChartData()
  }

  async function retryLoad() {
    await loadAll()
  }

  let chartTimer = null

  onMounted(async () => {
    await retryLoad()
    chartTimer = setInterval(() => {
      refreshChartData()
      getJson('/prices/today', 'Today high and low')
        .then((value) => { today.value = value })
        .catch(() => {})
    }, 5 * 60 * 1000)
  })

  onUnmounted(() => {
    if (chartTimer) clearInterval(chartTimer)
    chartTimer = null
  })

  return {
    config,
    today,
    prices,
    chart,
    purity,
    marketOpen,
    loading,
    error,
    chartError,
    chartRange,
    connected,
    refreshChart,
    retryChart,
    retryLoad,
  }
}
