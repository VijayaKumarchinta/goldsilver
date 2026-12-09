import { computed } from 'vue'

import {
  KARAT_FACTORS,
  SILVER_KARAT,
  karatFactor,
  karatBasePerGram,
  cardBreakdown,
} from '../utils/quoteConvert.js'
import { money, pct } from '../utils/format.js'

/**
 * One display model per quote card.
 *
 * The card's visible values come from one spot quote (global spot, converted at
 * the snapshot's USD/INR rate), the selected karat (gold only), the shared unit
 * and weight, and the day range from /prices/today. This composable turns those
 * inputs into the derived figures the template renders: headline value, change,
 * per-gram rate, unit-aware day range, and the tax breakdown.
 *
 * Karat selection is card-local: the composable receives it as a parameter
 * rather than owning it, because each card may be on a different purity and
 * the calc section does not own karats at all.
 */
export function useQuoteCard({
  metal = 'gold',
  quote = null,
  fx = null,
  day = null,
  purity = null,
  karat = '24K',
  unit = 'g10',
  weight = 10,
}) {
  const isGold = computed(() => metal === 'gold')

  const title = computed(() => (isGold.value ? 'Gold' : 'Silver'))
  const emoji = computed(() => (isGold.value ? '🥇' : '🥈'))

  // Karat label for the card header. Gold uses the selected karat; silver
  // always shows the 999 purity label.
  const karatLabel = computed(() =>
    isGold.value ? karat : SILVER_KARAT,
  )

  // The karat switch options are gold-only.
  const karatOptions = computed(() =>
    isGold.value ? Object.keys(KARAT_FACTORS) : [],
  )

  // Purity row for the selected karat (gold only).
  const purityRow = computed(() =>
    isGold.value
      ? purity?.find((row) => row.label === `Gold ${karat}`) || null
      : null,
  )

  // The 24K price is the converted spot price per 10 g.
  const spotPer10g = computed(() => {
    const value = quote?.inr_10g
    const number = Number(value)
    return Number.isFinite(number) ? number : null
  })

  // Per-10g rate for the visible karat. Gold non-24K prefers the backend's
  // preprocessed per-lot when present; otherwise the simple purity factor.
  // Silver uses the spot rate directly (factor 1).
  const per10g = computed(() => {
    if (!isGold.value) return spotPer10g.value
    if (karat === '24K') return spotPer10g.value
    const lot = purityRow.value?.per_lot
    if (lot != null) {
      const number = Number(lot)
      if (Number.isFinite(number)) return number
    }
    const base = spotPer10g.value
    if (base === null) return null
    return base * karatFactor(karat)
  })

  // Per-gram rate for the visible karat.
  const perGram = computed(() => {
    if (per10g.value === null) return null
    if (isGold.value && karat !== '24K') {
      const gram = purityRow.value?.per_gram
      if (gram != null) {
        const number = Number(gram)
        if (Number.isFinite(number)) return number
      }
    }
    return per10g.value / 10
  })

  // Today's change as a signed percentage, relative to the open.
  const change = computed(() => {
    const open = Number(quote?.open)
    if (!Number.isFinite(open) || open <= 0 || spotPer10g.value === null) return null
    return ((spotPer10g.value - open) / open) * 100
  })

  // Change direction for styling.
  const changeDirection = computed(() => {
    if (change.value === null || change.value === 0) return 'neutral'
    return change.value > 0 ? 'up' : 'down'
  })

  // Stale marker: the feed is not reporting LIVE.
  const stale = computed(() => quote?.feed_status !== 'LIVE')

  // Day range converted to the selected unit. The backend stores it per gram;
  // the card shows it in whatever unit the user picked.
  const dayRange = computed(() => {
    const low = Number(day?.low_inr_per_gram)
    const high = Number(day?.high_inr_per_gram)
    if (!Number.isFinite(low) || !Number.isFinite(high)) return null
    const scale = unit === 'g10' ? 10 : 1
    const suffix = unit === 'g10' ? 'per 10 g' : 'per g'
    return {
      low: low * scale,
      high: high * scale,
      suffix,
      text: `Today's range ${money(low * scale)} – ${money(high * scale)} ${suffix}`,
    }
  })

  // Headline value: per-unit rate for the visible karat, in the selected unit.
  const headlineValue = computed(() => {
    if (per10g.value === null) return null
    if (unit === 'g') return per10g.value / 10
    return per10g.value
  })

  // The tax breakdown for the selected karat, weight and FX rate.
  const breakdown = computed(() => {
    if (!quote || fx == null) return null
    return cardBreakdown(quote, fx, null, karatLabel.value, weight)
  })

  // Per-gram figure for the "Per gram" fact line.
  const perGramFact = computed(() => perGram.value)

  return {
    metal: computed(() => metal),
    title,
    emoji,
    headlineValue,
    unitLabel: computed(() => (unit === 'g10' ? 'per 10 g' : 'per g')),
    change,
    changeDirection,
    stale,
    dayRange,
    breakdown,
    perGramFact,
    karatLabel,
    karatOptions,
    spotPer10g,
    per10g,
  }
}
