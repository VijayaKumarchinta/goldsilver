import { computed, toValue } from 'vue'

import {
  KARAT_FACTORS,
  SILVER_KARAT,
  karatFactor,
} from '../utils/quoteConvert.js'
import { effectiveTaxRate } from '../utils/spotEstimate.js'
import { money } from '../utils/format.js'

/**
 * One display model per quote card.
 *
 * Inputs: one spot quote (global spot in INR), the selected karat (gold only),
 * the shared price unit, today's high/low, the effective tax percent for the
 * metal and the recent live readings for the sparkline. The visible card is
 * built from these values only — the tax breakdown belongs to the calculator.
 *
 * Karat selection stays card-local: each card may show a different purity.
 */
export function useQuoteCard({
  metal = 'gold',
  quote = null,
  day = null,
  purity = null,
  karat = '24K',
  unit = 'g10',
  taxPercent = null,
  spark = [],
}) {
  // Inputs may be plain values (tests, one-shot callers) or refs (the cards),
  // so resolve each one inside the computed that reads it.
  const quoteValue = computed(() => toValue(quote))
  const purityValue = computed(() => toValue(purity))
  const dayValue = computed(() => toValue(day))
  const karatValue = computed(() => toValue(karat))
  const unitValue = computed(() => toValue(unit))
  const taxPercentValue = computed(() => toValue(taxPercent))
  const sparkValue = computed(() => toValue(spark))

  const isGold = computed(() => metal === 'gold')

  const title = computed(() => (isGold.value ? 'Gold' : 'Silver'))
  // Karat label for the card header. Gold uses the selected karat; silver
  // always shows the 999 purity label.
  const karatLabel = computed(() => (isGold.value ? karatValue.value : SILVER_KARAT))

  // The karat switch options are gold-only.
  const karatOptions = computed(() => (isGold.value ? Object.keys(KARAT_FACTORS) : []))

  // Purity row for the selected karat (gold only).
  const purityRow = computed(() =>
    isGold.value
      ? purityValue.value?.find((row) => row.label === `Gold ${karatValue.value}`) || null
      : null,
  )

  // The 24K price is the converted spot price per 10 g.
  const spotPer10g = computed(() => {
    const value = quoteValue.value?.inr_10g
    const number = Number(value)
    return Number.isFinite(number) ? number : null
  })

  // Per-10g rate for the visible karat. Gold non-24K prefers the backend's
  // preprocessed per-lot when present; otherwise the simple purity factor.
  // Silver uses the spot rate directly (factor 1).
  const per10g = computed(() => {
    if (!isGold.value) return spotPer10g.value
    if (karatValue.value === '24K') return spotPer10g.value
    const lot = purityRow.value?.per_lot
    if (lot != null) {
      const number = Number(lot)
      if (Number.isFinite(number)) return number
    }
    if (spotPer10g.value === null) return null
    return spotPer10g.value * karatFactor(karatValue.value)
  })

  // Today's change as a signed percentage, relative to the open.
  const change = computed(() => {
    const open = Number(quoteValue.value?.open)
    if (!Number.isFinite(open) || open <= 0 || spotPer10g.value === null) return null
    return ((spotPer10g.value - open) / open) * 100
  })

  const changeDirection = computed(() => {
    if (change.value === null || change.value === 0) return 'neutral'
    return change.value > 0 ? 'up' : 'down'
  })

  // Day range converted to the selected unit (the backend stores it per gram).
  const dayRange = computed(() => {
    const low = Number(dayValue.value?.low_inr_per_gram)
    const high = Number(dayValue.value?.high_inr_per_gram)
    if (!Number.isFinite(low) || !Number.isFinite(high) || high <= 0) return null
    const scale = unitValue.value === 'g10' ? 10 : 1
    const suffix = unitValue.value === 'g10' ? 'per 10 g' : 'per g'
    const lowUnit = low * scale
    const highUnit = high * scale
    return {
      low: lowUnit,
      high: highUnit,
      suffix,
      text: `Today's range ${money(lowUnit)} – ${money(highUnit)} ${suffix}`,
    }
  })

  // Headline value: per-unit rate for the visible karat, in the selected unit.
  const headlineValue = computed(() => {
    if (per10g.value === null) return null
    if (unitValue.value === 'g') return per10g.value / 10
    return per10g.value
  })

  // Estimated landed value per unit, using the effective levy for this reading.
  // The same arithmetic is broken into steps in the calculation section.
  const taxRate = computed(() => effectiveTaxRate(quoteValue.value, taxPercentValue.value))
  const landedValue = computed(() => {
    if (headlineValue.value === null) return null
    return headlineValue.value * (1 + taxRate.value)
  })

  // Where the current price sits inside today's range, for the range bar.
  const rangePosition = computed(() => {
    if (dayRange.value === null || headlineValue.value === null) return null
    const { low, high } = dayRange.value
    const span = high - low
    if (!Number.isFinite(span) || span <= 0) return null
    const position = ((headlineValue.value - low) / span) * 100
    return Math.min(100, Math.max(0, position))
  })

  // Sparkline readings, already per 10 g from the feed.
  const sparkValues = computed(() =>
    (Array.isArray(sparkValue.value) ? sparkValue.value : [])
      .filter((value) => value !== null && value !== undefined && value !== '')
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0),
  )

  return {
    title,
    headlineValue,
    unitLabel: computed(() => (unitValue.value === 'g10' ? 'per 10 g' : 'per g')),
    change,
    changeDirection,
    dayRange,
    rangePosition,
    landedValue,
    sparkValues,
    karatLabel,
    karatOptions,
  }
}
