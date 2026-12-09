import { onMounted, onUnmounted, ref, shallowRef } from 'vue'

import { friendlyError, getJson, isAbort } from '../api/client.js'

const REFRESH_MS = 5 * 60 * 1000

// Saved readings change every five minutes on the backend, so the selected
// range is refetched on that cadence while the page is visible.
export function useChart() {
  const chart = shallowRef(null)
  const chartError = ref(null)
  const chartRange = ref('1D')
  const loading = ref(false)

  let abort = null
  let requestSeq = 0
  let timer = null

  // Each request aborts the previous one: a slow response for an older range
  // must not land after a newer one and overwrite the chart on screen.
  async function fetchRange() {
    abort?.abort()
    const controller = new AbortController()
    abort = controller
    try {
      return await getJson(`/prices/chart/${chartRange.value}`, 'Chart refresh', controller.signal)
    } catch (e) {
      if (!isAbort(e)) {
        // Chart failures belong to the chart panel, never to the page banner.
        chartError.value = friendlyError(e?.message ?? 'Chart refresh failed')
      }
      throw e
    } finally {
      if (abort === controller) abort = null
    }
  }

  async function refresh(range) {
    if (range) chartRange.value = range
    const seq = ++requestSeq
    loading.value = true
    try {
      const data = await fetchRange()
      if (seq !== requestSeq) return
      chart.value = data
      chartError.value = null
    } catch (e) {
      // fetchRange already recorded why; an aborted request is superseded.
      if (seq !== requestSeq || isAbort(e)) return
    } finally {
      if (seq === requestSeq) loading.value = false
    }
  }

  function retry() {
    return refresh()
  }

  function startTimer() {
    if (timer) return
    timer = setInterval(() => refresh(), REFRESH_MS)
  }

  function stopTimer() {
    if (!timer) return
    clearInterval(timer)
    timer = null
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') {
      stopTimer()
      return
    }
    refresh()
    startTimer()
  }

  onMounted(() => {
    refresh()
    startTimer()
    document.addEventListener('visibilitychange', onVisibilityChange)
  })

  onUnmounted(() => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    stopTimer()
    abort?.abort()
    abort = null
  })

  return {
    chart,
    chartError,
    chartRange,
    loading,
    refresh,
    retry,
  }
}
