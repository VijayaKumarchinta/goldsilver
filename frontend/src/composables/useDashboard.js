import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'

import { friendlyError, getJson } from '../api/client.js'
import { useFeed } from './useFeed.js'

const TODAY_MS = 5 * 60 * 1000

// The dashboard's supporting data. The live snapshot belongs to useFeed(), so
// this composable never fetches /prices/latest itself.
export function useDashboard() {
  const {
    prices,
    error: feedError,
    lastSyncAt,
    history: liveHistory,
    refresh: refreshFeed,
  } = useFeed()

  const purity = shallowRef(null)
  const today = shallowRef(null)
  const config = ref(null)
  const requestError = ref(null)
  const busy = ref(true)

  const marketOpen = computed(() => Boolean(prices.value?.market_open))

  // The feed is the only source of prices; until it has answered once (or
  // failed) the page is still loading even if the support requests finished.
  const feedSettled = ref(false)
  watch(
    [prices, feedError],
    ([snapshot, failure]) => {
      if (snapshot || failure) feedSettled.value = true
    },
    { immediate: true },
  )

  const loading = computed(() => busy.value || !feedSettled.value)

  const error = computed(() => {
    if (requestError.value) return requestError.value
    if (feedError.value) return `Price feed unavailable - ${friendlyError(feedError.value)}`
    return null
  })

  async function loadSupport() {
    busy.value = true
    requestError.value = null
    const [purityResult, configResult, todayResult] = await Promise.allSettled([
      getJson('/prices/purity', 'Purity load'),
      getJson('/config', 'Config load'),
      getJson('/prices/today', 'Today high and low'),
    ])

    if (purityResult.status === 'fulfilled') purity.value = purityResult.value
    if (configResult.status === 'fulfilled') config.value = configResult.value
    if (todayResult.status === 'fulfilled') today.value = todayResult.value

    const failure = [purityResult, configResult, todayResult]
      .find((result) => result.status === 'rejected')
    if (failure) {
      requestError.value = friendlyError(failure.reason?.message || 'Some dashboard data could not be loaded')
    }
    busy.value = false
  }

  async function retryLoad() {
    await Promise.allSettled([refreshFeed(), loadSupport()])
  }

  let todayTimer = null

  onMounted(async () => {
    // The feed already polls on creation; only the supporting data is fetched
    // here, so startup does not request /prices/latest twice.
    await loadSupport()
    todayTimer = setInterval(() => {
      getJson('/prices/today', 'Today high and low')
        .then((value) => { today.value = value })
        .catch(() => {})
    }, TODAY_MS)
  })

  onUnmounted(() => {
    if (todayTimer) clearInterval(todayTimer)
    todayTimer = null
  })

  return {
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
  }
}
