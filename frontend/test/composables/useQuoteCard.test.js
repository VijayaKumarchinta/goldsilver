import { describe, it, expect } from 'vitest'
import { useQuoteCard } from '../../src/composables/useQuoteCard.js'

describe('useQuoteCard', () => {
  const goldQuote = {
    inr_10g: 70000,
    open: 69500,
    feed_status: 'LIVE',
    usd_oz: 2642.12,
    tax_percent: 18.45,
  }

  const silverQuote = {
    inr_10g: 1200,
    open: 1190,
    feed_status: 'LIVE',
    usd_oz: 31.24,
  }

  const goldPurity = [
    { label: 'Gold 24K', per_lot: 70000, per_gram: 7000 },
    { label: 'Gold 22K', per_lot: 64166.67, per_gram: 6416.67 },
    { label: 'Gold 18K', per_lot: 52500, per_gram: 5250 },
  ]

  const day = {
    low_inr_per_gram: 6950,
    high_inr_per_gram: 7050,
  }

  it('returns null headline for a missing quote', () => {
    const model = useQuoteCard({ metal: 'gold', quote: null, day })
    expect(model.headlineValue.value).toBe(null)
    expect(model.landedValue.value).toBe(null)
  })

  it('returns the spot per 10 g for gold 24K in g10 unit', () => {
    const model = useQuoteCard({ metal: 'gold', quote: goldQuote, day, karat: '24K', unit: 'g10' })
    expect(model.headlineValue.value).toBe(70000)
  })

  it('returns the spot per gram for gold 24K in g unit', () => {
    const model = useQuoteCard({ metal: 'gold', quote: goldQuote, day, karat: '24K', unit: 'g' })
    expect(model.headlineValue.value).toBe(7000)
  })

  it('returns the karat-adjusted rate for gold 22K', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      purity: goldPurity,
      karat: '22K',
      unit: 'g10',
    })
    expect(model.headlineValue.value).toBeCloseTo(64166.67, 2)
  })

  it('returns the karat-adjusted rate for gold 18K', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      purity: goldPurity,
      karat: '18K',
      unit: 'g10',
    })
    expect(model.headlineValue.value).toBe(52500)
  })

  it('returns the spot rate unchanged for silver', () => {
    const model = useQuoteCard({ metal: 'silver', quote: silverQuote, day, karat: '999' })
    expect(model.headlineValue.value).toBe(1200)
  })

  it('adds the effective levy to the estimated landed value', () => {
    const model = useQuoteCard({ metal: 'gold', quote: goldQuote, day, unit: 'g10' })
    expect(model.landedValue.value).toBeCloseTo(70000 * 1.1845, 4)
  })

  it('uses the config percent when the reading has no stored tax', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: { ...goldQuote, tax_percent: null },
      day,
      taxPercent: 10,
    })
    expect(model.landedValue.value).toBeCloseTo(77000, 4)
  })

  it('returns the change percentage', () => {
    const model = useQuoteCard({ metal: 'gold', quote: goldQuote, day })
    expect(model.change.value).toBeCloseTo(0.7194, 4)
  })

  it('returns null change when the open is missing', () => {
    const model = useQuoteCard({ metal: 'gold', quote: { ...goldQuote, open: null }, day })
    expect(model.change.value).toBe(null)
  })

  it('returns neutral, up and down directions', () => {
    expect(useQuoteCard({ metal: 'gold', quote: { ...goldQuote, open: 70000 } }).changeDirection.value).toBe('neutral')
    expect(useQuoteCard({ metal: 'gold', quote: goldQuote }).changeDirection.value).toBe('up')
    expect(useQuoteCard({ metal: 'gold', quote: { ...goldQuote, open: 70500 } }).changeDirection.value).toBe('down')
  })

  it('converts the day range to the selected unit', () => {
    const g10 = useQuoteCard({ metal: 'gold', quote: goldQuote, day, unit: 'g10' })
    expect(g10.dayRange.value.text).toContain('per 10 g')
    expect(g10.dayRange.value.low).toBe(69500)
    expect(g10.dayRange.value.high).toBe(70500)

    const grams = useQuoteCard({ metal: 'gold', quote: goldQuote, day, unit: 'g' })
    expect(grams.dayRange.value.text).toContain('per g')
    expect(grams.dayRange.value.low).toBe(6950)
  })

  it('returns null day range when low or high is missing', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      day: { low_inr_per_gram: 6950 },
    })
    expect(model.dayRange.value).toBe(null)
    expect(model.rangePosition.value).toBe(null)
  })

  it('places the price inside the range bar', () => {
    const model = useQuoteCard({ metal: 'gold', quote: goldQuote, day, unit: 'g10' })
    expect(model.rangePosition.value).toBeCloseTo(50, 6)
  })

  it('clamps the range marker at the ends', () => {
    const above = useQuoteCard({
      metal: 'gold',
      quote: { ...goldQuote, inr_10g: 80000 },
      day,
      unit: 'g10',
    })
    expect(above.rangePosition.value).toBe(100)
    const below = useQuoteCard({
      metal: 'gold',
      quote: { ...goldQuote, inr_10g: 60000 },
      day,
      unit: 'g10',
    })
    expect(below.rangePosition.value).toBe(0)
  })

  it('filters unusable sparkline readings', () => {
    const model = useQuoteCard({ metal: 'gold', quote: goldQuote, spark: [1, null, 'x', 2] })
    expect(model.sparkValues.value).toEqual([1, 2])
  })

  it('returns karat options only for gold', () => {
    expect(useQuoteCard({ metal: 'gold', quote: goldQuote }).karatOptions.value).toEqual([
      '24K',
      '22K',
      '18K',
    ])
    expect(useQuoteCard({ metal: 'silver', quote: silverQuote }).karatOptions.value).toEqual([])
  })

  it('returns the karat label for gold and silver', () => {
    expect(useQuoteCard({ metal: 'gold', quote: goldQuote, karat: '22K' }).karatLabel.value).toBe('22K')
    expect(useQuoteCard({ metal: 'silver', quote: silverQuote }).karatLabel.value).toBe('999')
  })

  it('returns the title for each metal', () => {
    expect(useQuoteCard({ metal: 'gold', quote: goldQuote }).title.value).toBe('Gold')
    expect(useQuoteCard({ metal: 'silver', quote: silverQuote }).title.value).toBe('Silver')
  })

  it('returns the unit label for each unit', () => {
    expect(useQuoteCard({ metal: 'gold', quote: goldQuote, unit: 'g10' }).unitLabel.value).toBe('per 10 g')
    expect(useQuoteCard({ metal: 'gold', quote: goldQuote, unit: 'g' }).unitLabel.value).toBe('per g')
  })
})
