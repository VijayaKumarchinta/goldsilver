// Telegram message text, plain only.
//
// Messages are sent with no `parse_mode`, so Telegram treats them literally:
// there is no escaping to get wrong and no entity that can fail to parse.
// The formatter performs no price maths; every figure comes from the stored
// backend snapshot, the same values the dashboard shows.

import type { Snapshot } from "../market/snapshot.js";
import { normalizeMetals, type MetalName } from "../metals.js";
import {
  formatIst,
  formatIstDate,
  formatIstTime,
  formatIstWeekday,
} from "../time.js";

function usd(value: number): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function inr(value: number): string {
  return value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function title(metals: MetalName[]): string {
  if (metals.length === 2) return "GOLD & SILVER MARKET UPDATE";
  return metals[0] === "gold" ? "GOLD MARKET UPDATE" : "SILVER MARKET UPDATE";
}

function note(taxPercent: number): string[] {
  return [
    "Note:",
    "INR values are converted",
    "international spot equivalents.",
    `India prices include ${taxPercent.toFixed(2)}% import`,
    "duty and GST on the spot value.",
    "Making charges and local premiums",
    "are excluded.",
  ];
}

export interface FormatOptions {
  /** Subscriber's metals. Missing or empty means both. */
  metals?: unknown;
}

function metalSection(
  name: "GOLD" | "SILVER",
  usdPerOz: number,
  perGram: number,
  per10g: number,
  taxPerGram: number,
  taxPer10g: number,
): string[] {
  return [
    `INTERNATIONAL ${name}`,
    `USD/oz: $${usd(usdPerOz)}`,
    `INR/gram: ₹${inr(perGram)}`,
    `INR/10g: ₹${inr(per10g)}`,
    "",
    `INDIA (INCL. TAX)`,
    `INR/gram: ₹${inr(taxPerGram)}`,
    `INR/10g: ₹${inr(taxPer10g)}`,
    "",
  ];
}

export function formatPriceMessage(
  snapshot: Snapshot,
  _kind: string,
  options: FormatOptions = {},
): string {
  const gold = snapshot.metals.XAU;
  const silver = snapshot.metals.XAG;
  if (!gold || !silver) throw new Error("snapshot_not_formattable");

  const metals = normalizeMetals(options.metals);
  const open = snapshot.market.status === "OPEN";
  const reason = snapshot.market.closed_reason?.toLowerCase();
  const spot = reason ? `${snapshot.market.status} (${reason})` : snapshot.market.status;

  // One "Last updated" for the message: the newest source observation among the
  // metals this subscriber receives.
  const observed = (metals.includes("gold") ? [gold.updated_at] : [])
    .concat(metals.includes("silver") ? [silver.updated_at] : [])
    .map((value) => Date.parse(value))
    .filter((value) => Number.isFinite(value));
  const lastUpdated = observed.length ? new Date(Math.max(...observed)).toISOString() : snapshot.captured_at;

  const lines: string[] = [
    title(metals),
    `Date: ${formatIstDate(snapshot.captured_at)}`,
    `Time: ${formatIstTime(snapshot.captured_at)}`,
    "",
  ];

  if (metals.includes("gold")) {
    lines.push(
      ...metalSection(
        "GOLD",
        gold.usd_per_oz,
        gold.inr_per_gram,
        gold.inr_per_10g,
        gold.tax_inr_per_gram,
        gold.tax_inr_per_10g,
      ),
    );
  }
  if (metals.includes("silver")) {
    lines.push(
      ...metalSection(
        "SILVER",
        silver.usd_per_oz,
        silver.inr_per_gram,
        silver.inr_per_10g,
        silver.tax_inr_per_gram,
        silver.tax_inr_per_10g,
      ),
    );
  }

  lines.push("CURRENCY", `USD/INR: ${snapshot.fx.USD_INR.toFixed(4)}`, "");

  lines.push("MARKET STATUS", `International Spot: ${spot}`);
  if (metals.includes("gold")) lines.push(`Gold Feed: ${gold.feed_status}`);
  if (metals.includes("silver")) lines.push(`Silver Feed: ${silver.feed_status}`);
  if (!open && snapshot.market.next_open_at) {
    lines.push(`Next open: ${formatIstWeekday(snapshot.market.next_open_at)}`);
  }
  lines.push("");

  const taxPercent = metals.includes("gold") ? gold.tax_percent : silver.tax_percent;
  lines.push(`Last updated: ${formatIstTime(lastUpdated)}`, "");
  lines.push(note(taxPercent).join("\n"));
  return lines.join("\n");
}

/** Plain-text alert body; the alert reason is already human readable. */
export function formatAlertMessage(
  reason: string,
  snapshot: Snapshot,
  options: { symbol?: string } = {},
): string {
  const metals = normalizeMetals(
    options.symbol === "XAU" ? ["gold"] : options.symbol === "XAG" ? ["silver"] : [],
  );
  const lines = [`${title(metals)}`, `Date: ${formatIstDate(snapshot.captured_at)}`, "", reason, ""];
  if (metals.includes("gold") && snapshot.metals.XAU) {
    const gold = snapshot.metals.XAU;
    lines.push(
      ...metalSection(
        "GOLD",
        gold.usd_per_oz,
        gold.inr_per_gram,
        gold.inr_per_10g,
        gold.tax_inr_per_gram,
        gold.tax_inr_per_10g,
      ),
    );
  }
  if (metals.includes("silver") && snapshot.metals.XAG) {
    const silver = snapshot.metals.XAG;
    lines.push(
      ...metalSection(
        "SILVER",
        silver.usd_per_oz,
        silver.inr_per_gram,
        silver.inr_per_10g,
        silver.tax_inr_per_gram,
        silver.tax_inr_per_10g,
      ),
    );
  }
  lines.push(`Reading time: ${formatIst(snapshot.metals.XAU?.updated_at ?? snapshot.captured_at)}`);
  const taxPercent = metals.includes("gold")
    ? snapshot.metals.XAU?.tax_percent ?? 0
    : snapshot.metals.XAG?.tax_percent ?? 0;
  lines.push("", note(taxPercent).join("\n"));
  return lines.join("\n");
}
