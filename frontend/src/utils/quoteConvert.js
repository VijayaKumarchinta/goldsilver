// Karat factors shared by the quote cards and the weight calculator. Purity
// arithmetic itself belongs to the snapshot and to CalcSection; this module
// only names the factors the UI displays.
//
// Written explicitly: a generated formula previously gave 18K a factor of
// 20/24, which disagreed with the Worker (18/24) and the calculation section.
export const KARAT_FACTORS = {
  '24K': 1,
  '22K': 22 / 24,
  '18K': 18 / 24,
}

export const SILVER_KARAT = '999'

export function karatFactor(label) {
  if (label in KARAT_FACTORS) return KARAT_FACTORS[label]
  if (label === SILVER_KARAT) return 1
  // Unknown karat: fall back to 24K-equivalent instead of throwing so a
  // partial purity payload does not break the card around it.
  return 1
}
