// Jewellery calculator arithmetic.
//
// Pure: no database, no fetch, no formatting. The bot command and the
// dashboard endpoint both call this, so a unit or purity mistake shows up in
// one place and the same numbers reach a message and a screen.
//
// Convention: the input price is INR per gram of the *fine* metal (the price
// the bot already quotes). Purity scales the metal value only; making charges
// are a percentage of that metal value, and GST applies to metal + making.

import { TROY_OUNCE_GRAMS } from "./convert.js";

export type WeightUnit = "g" | "10g" | "kg" | "tola" | "oz";

export const GRAMS_PER_UNIT: Record<WeightUnit, number> = {
  g: 1,
  "10g": 10,
  kg: 1000,
  // One tola is 11.6638 g in the Indian bullion trade.
  tola: 11.6638,
  oz: TROY_OUNCE_GRAMS,
};

export type Purity = "24K" | "22K" | "18K";

export const PURITY_FACTOR: Record<Purity, number> = {
  "24K": 1,
  // 91.6% is the standard 22K hallmark, not 22/24.
  "22K": 0.916,
  "18K": 0.75,
};

export interface CalcInput {
  /** INR per gram of fine metal. */
  pricePerGram: number;
  quantity: number;
  unit: WeightUnit;
  purity?: Purity;
  /** Making charges as a percentage of the metal value. */
  makingPct?: number;
  /** GST as a percentage of metal + making. */
  gstPct?: number;
}

export interface CalcResult {
  grams: number;
  purity: Purity;
  metalInr: number;
  makingInr: number;
  gstInr: number;
  totalInr: number;
}

export function isWeightUnit(value: string): value is WeightUnit {
  return value in GRAMS_PER_UNIT;
}

export function isPurity(value: string): value is Purity {
  return value in PURITY_FACTOR;
}

function nonNegative(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export function calculate(input: CalcInput): CalcResult {
  const purity = input.purity ?? "24K";
  const grams = nonNegative(input.quantity) * GRAMS_PER_UNIT[input.unit];
  const metalInr = nonNegative(input.pricePerGram) * grams * PURITY_FACTOR[purity];
  const makingInr = metalInr * (nonNegative(input.makingPct) / 100);
  const gstInr = (metalInr + makingInr) * (nonNegative(input.gstPct) / 100);
  return {
    grams: Math.round(grams * 1000) / 1000,
    purity,
    metalInr,
    makingInr,
    gstInr,
    totalInr: metalInr + makingInr + gstInr,
  };
}

export interface QuantityArgs {
  quantity: number;
  unit: WeightUnit;
  purity: Purity;
  error: string | null;
}

export const CALC_USAGE = "Use: /calc 10g [22k]  - weights: g, 10g, kg, tola, oz; purity: 24k, 22k, 18k.";

/** Parses "10g", "1 kg", "5tola", "10g 22k". */
export function parseQuantityArgs(tokens: string[]): QuantityArgs {
  const fail = (error: string): QuantityArgs => ({
    quantity: 0,
    unit: "g",
    purity: "24K",
    error,
  });
  const args = tokens.map((token) => token.toLowerCase().replace(/\s/g, "")).filter(Boolean);
  if (args.length === 0) return fail(CALC_USAGE);

  const amountMatch = args[0].match(/^(\d+(?:\.\d+)?)(kg|10g|g|tola|oz)$/);
  if (!amountMatch) return fail(CALC_USAGE);
  const quantity = Number(amountMatch[1]);
  const unit = amountMatch[2] as WeightUnit;
  if (!Number.isFinite(quantity) || quantity <= 0) return fail(CALC_USAGE);

  let purity: Purity = "24K";
  if (args[1] !== undefined) {
    const word = args[1].endsWith("k") ? args[1].toUpperCase() : `${args[1].toUpperCase()}K`;
    if (!isPurity(word)) return fail(`Unknown purity "${args[1]}". ${CALC_USAGE}`);
    purity = word;
  }
  return { quantity, unit, purity, error: null };
}
