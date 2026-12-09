import { describe, it, expect } from 'vitest'
import { useQuoteCard } from '../../src/composables/useQuoteCard.js'
import { ref } from 'vue'

describe('useQuoteCard', () => {
  const goldQuote = {
    inr_10g: 70000,
    open: 69500,
    feed_status: 'LIVE',
    usd_oz: 2642.12,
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

  const fx = 83.1234

  it('returns null headline for a missing quote', () => {
    const model = useQuoteCard({ metal: 'gold', quote: null, fx, day })
    expect(model.headlineValue.value).toBe(null)
  })

  it('returns the spot per 10 g for gold 24K in g10 unit', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
      karat: '24K',
      unit: 'g10',
      weight: 10,
    })
    expect(model.headlineValue.value).toBe(70000)
  })

  it('returns the spot per gram for gold 24K in g unit', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
      karat: '24K',
      unit: 'g',
      weight: 10,
    })
    expect(model.headlineValue.value).toBe(7000)
  })

  it('returns the karat-adjusted rate for gold 22K', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      purity: goldPurity,
      karat: '22K',
      unit: 'g10',
      weight: 10,
    })
    // 22K: 22/24 of 24K spot = 70000 * 22/24 = 64166.67
    expect(model.headlineValue.value).toBeCloseTo(64166.67, 2)
  })

  it('returns the karat-adjusted rate for gold 18K', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      purity: goldPurity,
      karat: '18K',
      unit: 'g10',
      weight: 10,
    })
    // 18K: 18/24 of 24K spot = 70000 * 18/24 = 52500
    expect(model.headlineValue.value).toBe(52500)
  })

  it('returns the spot rate unchanged for silver', () => {
    const model = useQuoteCard({
      metal: 'silver',
      quote: silverQuote,
      fx,
      day,
      karat: '999',
      unit: 'g10',
      weight: 10,
    })
    expect(model.headlineValue.value).toBe(1200)
  })

  it('returns the change percentage', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
      karat: '24K',
      unit: 'g10',
      weight: 10,
    })
    // (70000 - 69500) / 69500 * 100 = 0.7194...
    expect(model.change.value).toBeCloseTo(0.7194, 4)
  })

  it('returns null change when the open is missing', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: { ...goldQuote, open: null },
      fx,
      day,
    })
    expect(model.change.value).toBe(null)
  })

  it('returns neutral direction for zero change', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: { ...goldQuote, open: 70000 },
      fx,
      day,
    })
    expect(model.changeDirection.value).toBe('neutral')
  })

  it('returns up direction for positive change', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
    })
    expect(model.changeDirection.value).toBe('up')
  })

  it('returns down direction for negative change', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: { ...goldQuote, open: 70500 },
      fx,
      day,
    })
    expect(model.changeDirection.value).toBe('down')
  })

  it('returns stale true when feed_status is not LIVE', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: { ...goldQuote, feed_status: 'STALE' },
      fx,
      day,
    })
    expect(model.stale.value).toBe(true)
  })

  it('returns stale false when feed_status is LIVE', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
    })
    expect(model.stale.value).toBe(false)
  })

  it('converts the day range to the selected unit', () => {
    const modelG10 = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
      karat: '24K',
      unit: 'g10',
      weight: 10,
    })
    expect(modelG10.dayRange.value.text).toContain('per 10 g')
    expect(modelG10.dayRange.value.low).toBe(69500)
    expect(modelG10.dayRange.value.high).toBe(70500)

    const modelG = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
      karat: '24K',
      unit: 'g',
      weight: 10,
    })
    expect(modelG.dayRange.value.text).toContain('per g')
    expect(modelG.dayRange.value.low).toBe(6950)
    expect(modelG.dayRange.value.high).toBe(7050)
  })

  it('returns null day range when low or high is missing', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day: { low_inr_per_gram: 6950 },
    })
    expect(model.dayRange.value).toBe(null)
  })

  it('returns the per-gram fact for gold 24K', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
      karat: '24K',
      unit: 'g10',
      weight: 10,
    })
    expect(model.perGramFact.value).toBe(7000)
  })

  it('returns the per-gram fact for gold 22K from the purity table', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      purity: goldPurity,
      karat: '22K',
      unit: 'g10',
      weight: 10,
    })
    expect(model.perGramFact.value).toBeCloseTo(6416.67, 2)
  })

  it('returns the breakdown for a valid quote and fx', () => {
    const quoteWithTax = { ...goldQuote, tax_percent: 18.45 }
    const model = useQuoteCard({
      metal: 'gold',
      quote: quoteWithTax,
      fx,
      day,
      karat: '24K',
      unit: 'g10',
      weight: 10,
    })
    expect(model.breakdown.value).not.toBeNull()
    // baseW = perGram * weight = 7061.01 * 10 ≈ 70610
    expect(model.breakdown.value.baseW).toBeCloseTo(70610, 0)
    expect(model.breakdown.value.landW).toBeGreaterThan(model.breakdown.value.baseW)
  })

  it('returns null breakdown when fx is missing', () => {
    const model = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx: null,
      day,
    })
    expect(model.breakdown.value).toBe(null)
  })

  it('returns karat options only for gold', () => {
    const goldModel = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
    })
    expect(goldModel.karatOptions.value).toEqual(['24K', '22K', '18K'])

    const silverModel = useQuoteCard({
      metal: 'silver',
      quote: silverQuote,
      fx,
      day,
    })
    expect(silverModel.karatOptions.value).toEqual([])
  })

  it('returns the karat label for gold and silver', () => {
    const goldModel = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
      karat: '22K',
    })
    expect(goldModel.karatLabel.value).toBe('22K')

    const silverModel = useQuoteCard({
      metal: 'silver',
      quote: silverQuote,
      fx,
      day,
    })
    expect(silverModel.karatLabel.value).toBe('999')
  })

  it('returns the title and emoji for each metal', () => {
    const goldModel = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
    })
    expect(goldModel.title.value).toBe('Gold')
    expect(goldModel.emoji.value).toBe('🥇')

    const silverModel = useQuoteCard({
      metal: 'silver',
      quote: silverQuote,
      fx,
      day,
    })
    expect(silverModel.title.value).toBe('Silver')
    expect(silverModel.emoji.value).toBe('🥈')
  })

  it('returns unit label for each unit', () => {
    const modelG10 = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
      unit: 'g10',
    })
    expect(modelG10.unitLabel.value).toBe('per 10 g')

    const modelG = useQuoteCard({
      metal: 'gold',
      quote: goldQuote,
      fx,
      day,
      unit: 'g',
    })
    expect(modelG.unitLabel.value).toBe('per g')
  })
})
