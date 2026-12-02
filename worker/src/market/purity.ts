// Purity breakdown derived from the 24K rate. Pure arithmetic, ported from
// rates.py, which is why it is the easiest part of the service to keep exact.

import { round2 } from "../db.js";

const KARAT_FACTORS: Record<string, number> = {
  "24K": 1.0,
  "22K": 0.916,
  "18K": 0.75,
};

export interface PurityRow {
  label: string;
  per_gram: string;
  per_lot: string;
  unit: string;
}

export function purityRows(goldPer10g: number, silverPer10g: number): PurityRow[] {
  const rows: PurityRow[] = [];
  for (const [label, factor] of Object.entries(KARAT_FACTORS)) {
    const perLot = goldPer10g * factor;
    rows.push({
      label: `Gold ${label}`,
      per_gram: round2(perLot / 10).toFixed(2),
      per_lot: round2(perLot).toFixed(2),
      unit: "/10 g",
    });
  }
  rows.push({
    label: "Silver 999",
    per_gram: round2(silverPer10g / 10).toFixed(2),
    per_lot: round2(silverPer10g).toFixed(2),
    unit: "/10 g",
  });
  return rows;
}
