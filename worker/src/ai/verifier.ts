// Guards against an AI commentary quoting a price the snapshot never had.
// Ported from verifier.py: every number in the text must be one of the
// snapshot's figures (or a straightforward 10x / 0.1x of one) within 2%.

import type { Snapshot } from "../market/snapshot.js";

const NUMBER_PATTERN = /(?:₹\s*)?([\d,]+\.\d{2})/g;

function extractNumbers(text: string): number[] {
  const found: number[] = [];
  for (const match of text.matchAll(NUMBER_PATTERN)) {
    const value = Number(match[1].replace(/,/g, ""));
    if (Number.isFinite(value)) found.push(value);
  }
  return found;
}

function expectedNumbers(snapshot: Snapshot): number[] {
  const expected: number[] = [];
  for (const symbol of ["XAU", "XAG"] as const) {
    const perGram = snapshot.metals[symbol]?.inr_per_gram;
    if (typeof perGram === "number" && perGram > 0) {
      expected.push(perGram, perGram * 10);
    }
  }
  const fx = snapshot.fx.USD_INR;
  if (typeof fx === "number" && fx > 0) expected.push(fx);
  return expected;
}

function matches(found: number, expected: number, tolerance = 0.02): boolean {
  if (expected === 0) return found === 0;
  return Math.abs(found - expected) / Math.abs(expected) <= tolerance;
}

export function verifyCommentary(
  text: string,
  snapshot: Snapshot,
): { passed: boolean; error?: string } {
  const expected = expectedNumbers(snapshot);
  const unmatched: number[] = [];

  for (const found of extractNumbers(text)) {
    const direct = expected.some((value) => matches(found, value));
    const derived = expected.some((value) => {
      if (value === 0) return false;
      const ratio = found / value;
      return Math.abs(ratio - 10) < 0.02 || Math.abs(ratio - 0.1) < 0.02;
    });
    if (!direct && !derived) unmatched.push(found);
  }

  if (unmatched.length === 0) return { passed: true };
  return {
    passed: false,
    error: `unmatched numbers: ${unmatched.slice(0, 3).map((n) => n.toFixed(2)).join(", ")}`,
  };
}
