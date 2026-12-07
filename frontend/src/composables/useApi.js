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
// per-gram rate. Normalise both into the single quote shape the dashboard renders.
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
    // The backend computes the landed price at capture and ships it as
    // tax_inr_per_gram / tax_inr_per_10g (market/snapshot.ts). Read it rather
    // than recomputing: the rates are a property of the reading, and a local
    // multiplier would drift from the prices Telegram delivers.
    inr_tax_gram: toNumber(quote.tax_inr_per_gram) ?? toNumber(quote.inr_tax_gram),
    inr_tax_10g: toNumber(quote.tax_inr_per_10g) ?? toNumber(quote.inr_tax_10g),
    tax_percent: toNumber(quote.tax_percent),
    usd_oz: toNumber(quote.usd_oz) ?? toNumber(quote.usd_per_oz),
    close: per10g,
    open: toNumber(quote.open) ?? toNumber(quote.open_per_10g),
    // Backend feed state is authoritative; `live` remains for older payloads.
    feed_status: quote.feed_status || (quote.live ? 'LIVE' : 'STALE'),
    live: Boolean(quote.live),
  }
}

// The newest reading wins when both transports carry a snapshot.
function snapshotTime(snapshot) {
  const time = Date.parse(snapshot?.captured_at ?? '')
  return Number.isFinite(time) ? time : 0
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
// a newer one. Callers use this to avoid reporting an abort as an error.
function isAbort(error) {
  return error?.name === 'AbortError'
}

export function useApi() {
  const prices = shallowRef(null)
  const chart = shallowRef(null)
  const logsData = shallowRef(null)
  const purity = shallowRef(null)
  const loading = ref(false)
  const error = ref(null)
  const dataAnnouncement = ref('')
  const marketOpen = ref(false)
  const chartRange = ref('1D')
  // Duty/GST and cadence labels come from the server, so the page cannot
  // describe rates that differ from the ones baked into the stored prices.
  const config = ref(null)
  // Today's open/high/low from stored snapshots, refreshed with the rest.
  const today = ref(null)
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
  let logsAbort = null

  async function loadChart() {
    chartAbort?.abort()
    const controller = new AbortController()
    chartAbort = controller
    try {
      return await getJson(`/prices/chart/${chartRange.value}`, 'Chart refresh', controller.signal)
    } catch (e) {
      if (!isAbort(e)) error.value = e?.message ?? 'Chart refresh failed'
      throw e
    } finally {
      if (chartAbort === controller) chartAbort = null
    }
  }

  async function loadLogs() {
    logsAbort?.abort()
    const controller = new AbortController()
    logsAbort = controller
    try {
      return await getJson('/logs', 'Delivery log load', controller.signal)
    } catch (e) {
      if (!isAbort(e)) error.value = e?.message ?? 'Failed to load logs'
      throw e
    } finally {
      if (logsAbort === controller) logsAbort = null
    }
  }

  async function loadConfig() {
    return await getJson('/config', 'Config load')
  }

  async function loadToday() {
    return await getJson('/prices/today', 'Today high and low')
  }

  // The admin credential is typed into the dashboard and kept only in this tab.
  // It is the same ADMIN_TOKEN the API expects; nothing is bundled.
  async function saveAdminConfig(token, paused) {
    const response = await fetch(`${apiBase}/admin/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Admin-Token': token },
      body: JSON.stringify({ paused }),
    })
    if (!response.ok) {
      const status = response.status
      throw new Error(
        status === 403 ? 'Token rejected' : status === 503 ? 'ADMIN_TOKEN is not configured' : `Save failed (${status})`,
      )
    }
    config.value = await response.json()
    return config.value
  }

  async function loadPurity() {
    try {
      return await getJson('/prices/purity', 'Purity load')
    } catch (e) {
      error.value = e?.message ?? 'Failed to load purity'
      throw e
    }
  }

  async function loadAll() {
    loading.value = true
    dataAnnouncement.value = 'Loading chart data'
    error.value = null
    const [latestResult, chartResult, logsResult, purityResult, configResult, todayResult] =
      await Promise.allSettled([
        getJson('/prices/latest', 'Price feed'),
        loadChart(),
        loadLogs(),
        loadPurity(),
        loadConfig(),
        loadToday(),
      ])

    // The REST snapshot and the poller's snapshot are two views of the same
    // quote. Keep the newer prices, but always take the feed-health block:
    // a later poll may be missing it if it landed before the first poll
    // completed.
    if (latestResult.status === 'fulfilled') {
      const snapshot = normalizeSnapshot(latestResult.value)
      if (snapshot) {
        const polledSnapshot = latest.value ? normalizeSnapshot(latest.value) : null
        const polledIsNewer = polledSnapshot
          && snapshotTime(polledSnapshot) > snapshotTime(snapshot)
        prices.value = polledIsNewer
          ? { ...polledSnapshot, feed: snapshot.feed ?? polledSnapshot.feed }
          : snapshot
        marketOpen.value = Boolean(prices.value.market_open)
      }
    }
    if (chartResult.status === 'fulfilled') chart.value = chartResult.value
    if (logsResult.status === 'fulfilled') logsData.value = logsResult.value
    if (purityResult.status === 'fulfilled') purity.value = purityResult.value
    if (configResult.status === 'fulfilled') config.value = configResult.value
    if (todayResult.status === 'fulfilled') today.value = todayResult.value

    const failure = [latestResult, chartResult, logsResult, purityResult]
      .find((result) => result.status === 'rejected' && !isAbort(result.reason))
    if (failure) {
      const message = failure.reason?.message || 'Some dashboard data could not be loaded'
      error.value = connected.value ? message : `Price feed unavailable - ${message}`
    }
    loading.value = false
    dataAnnouncement.value = chart.value?.labels?.length ? 'Data loaded' : ''
    if (!error.value && !loading.value) {
      dataAnnouncement.value = 'Data loaded'
    }
  }

  // The backend records a chart snapshot every 5 minutes, so refetch the
  // selected range on the same cadence while the page stays open.
  async function refreshChartData() {
    try {
      chart.value = await loadChart()
    } catch (e) {
      // A newer chart request aborted this one and now owns the chart; leave it
      // alone. Clearing here would blank a chart that is about to be filled.
      if (isAbort(e)) return
      // loadChart() already surfaced the failure through `error`; treat this
      // refresh as best-effort so callers never see a rejection. Clearing the
      // series matters for a rejected range: keeping the previous chart would
      // show one range's data under the newly selected range's label.
      chart.value = { labels: [], gold: [], silver: [], live: false }
    }
  }

  // Delivery status changes server-side every interval, so refresh the panel
  // without touching the page-wide error state: a transient log failure must
  // not replace a dashboard that is otherwise rendering fine.
  async function refreshLogs() {
    try {
      logsData.value = await getJson('/logs', 'Delivery log refresh')
    } catch {
      // Keep the last good panel; the next tick retries.
    }
  }

  async function refreshFeedHealth() {
    try {
      const snapshot = normalizeSnapshot(await getJson('/prices/latest', 'Feed health'))
      if (!snapshot) return
      if (prices.value) {
        prices.value = { ...prices.value, feed: snapshot.feed ?? prices.value.feed ?? null }
      } else {
        prices.value = snapshot
      }
      marketOpen.value = Boolean(snapshot.market_open)
    } catch {
      // Keep the previous banner; the next tick retries.
    }
  }

  function refreshChart(range) {
    chartRange.value = range
    return refreshChartData()
  }

  // Called on mount and by App.vue's retry button. loadAll() already resets
  // `error`, so a second read of /prices/latest would only duplicate work.
  async function retryLoad() {
    await loadAll()
  }

  let chartTimer = null
  let logsTimer = null

  onMounted(async () => {
    await retryLoad()
    // History is written every 5 minutes; the delivery panel changes on its
    // own 10-minute cadence, so poll it more often than the chart.
    chartTimer = setInterval(() => {
      refreshChartData()
      refreshFeedHealth()
    }, 5 * 60 * 1000)
    logsTimer = setInterval(refreshLogs, 60 * 1000)
  })

  onUnmounted(() => {
    if (chartTimer) clearInterval(chartTimer)
    if (logsTimer) clearInterval(logsTimer)
    chartTimer = null
    logsTimer = null
  })

  return {
    config,
    today,
    prices,
    chart,
    logsData,
    purity,
    marketOpen,
    loading,
    error,
    chartRange,
    connected,
    loadAll,
    saveAdminConfig,
    refreshChart,
    dataAnnouncement,
  }
}
