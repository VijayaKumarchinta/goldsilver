// Telegram message text, plain only.
//
// Messages are sent with no `parse_mode`, so Telegram treats them literally:
// there is no escaping to get wrong and no entity that can fail to parse.
// The formatter performs no price maths; every figure comes from the stored
// backend snapshot, the same values the dashboard shows.

// The layout is a fixed international spot report: the figures are always the
// untaxed international quotes. The "INDIA (INCL. TAX)" block is not part of
// this message, so landed prices are intentionally not printed here.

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

function note(): string[] {
  return [
    "Note:",
    "INR values represent converted",
    "international spot equivalents.",
    "Indian duties, GST and local premiums",
    "are excluded.",
  ];
}

export interface FormatOptions {
  /** Subscriber's metals. Missing or empty means both. */
  metals?: unknown;
}

/**
 * One metal's block: the international spot, in the fixed three-line layout.
 */
function metalSection(
  name: "GOLD" | "SILVER",
  metal: Snapshot["metals"]["XAU"],
): string[] {
  if (!metal) return [];
  return [
    `INTERNATIONAL ${name}`,
    `USD/oz: $${usd(metal.usd_per_oz)}`,
    `INR/gram: ₹${inr(metal.inr_per_gram)}`,
    `INR/10g: ₹${inr(metal.inr_per_10g)}`,
  ];
}

function selectedMetals(snapshot: Snapshot, options: FormatOptions): MetalName[] {
  const metals = normalizeMetals(options.metals);
  // A selection is only honoured when the snapshot actually holds that metal;
  // otherwise the message would be missing the price it claims to show.
  return metals.filter((metal) => Boolean(snapshot.metals[metal === "gold" ? "XAU" : "XAG"]));
}

function marketLines(snapshot: Snapshot, metals: MetalName[]): string[] {
  const reason = snapshot.market.closed_reason?.toLowerCase();
  const spot = reason ? `${snapshot.market.status} (${reason})` : snapshot.market.status;

  const lines = [
    "MARKET STATUS",
    `International Spot: ${spot}`,
    "",
    `Date: ${formatIstDate(snapshot.captured_at)}`,
    `Time: ${formatIstTime(snapshot.captured_at)}`,
    "",
  ];

  return lines;
}

/**
 * Periodic price message. The subscriber's `metals` select which figures are
 * printed: gold only, silver only, or both when the selection is missing,
 * empty, or not present in the snapshot.
 */
export function formatPriceMessage(
  snapshot: Snapshot,
  _kind: string,
  options: FormatOptions = {},
): string {
  const metals = selectedMetals(snapshot, options);
  if (metals.length === 0) throw new Error("snapshot_not_formattable");

  const blocks = metals.map((metal) =>
    metalSection(metal === "gold" ? "GOLD" : "SILVER", snapshot.metals[metal === "gold" ? "XAU" : "XAG"]!).join("\n"),
  );

  const lines: string[] = [title(metals), "", ...marketLines(snapshot, metals)];
  for (const block of blocks) lines.push(block, "");
  lines.push("CURRENCY", `USD/INR: ${snapshot.fx.USD_INR.toFixed(4)}`, "");

  lines.push(`Next update: ${formatIstTime(snapshot.market.next_update_at)}`);
  if (snapshot.market.status !== "OPEN" && snapshot.market.next_open_at) {
    lines.push(`Next open: ${formatIstWeekday(snapshot.market.next_open_at)}`);
  }
  lines.push("", note().join("\n"));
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
  const known = metals.filter((metal) => Boolean(snapshot.metals[metal === "gold" ? "XAU" : "XAG"]));

  const lines = [`${title(known.length > 0 ? known : metals)}`, `Date: ${formatIstDate(snapshot.captured_at)}`, "", reason, ""];
  if (known.length > 0) {
    for (const metal of known) {
      const symbol = metal === "gold" ? "XAU" : "XAG";
      const entry = snapshot.metals[symbol];
      if (!entry) continue;
      lines.push(...metalSection(metal === "gold" ? "GOLD" : "SILVER", entry));
    }
    lines.push("");
  }
  lines.push(`Reading time: ${formatIst(snapshot.metals.XAU?.updated_at ?? snapshot.captured_at)}`);
  lines.push(note().join("\n"));
  return lines.join("\n");
}

export interface DigestBar {
  bar_date: string;
  open_inr_per_gram: number;
  high_inr_per_gram: number;
  low_inr_per_gram: number;
  close_inr_per_gram: number;
  samples: number;
}

/**
 * A completed IST day for both metals, from daily bars rather than a partial
 * day. Numbers are printed, not regenerated: a digest is a record, so it must
 * not vary between two runs on the same day.
 */
export function formatDigestMessage(bars: { gold: DigestBar | null; silver: DigestBar | null }): string {
  const day = bars.gold?.bar_date ?? bars.silver?.bar_date ?? "";
  const lines = [`DAILY DIGEST`, day ? `${day} (IST)` : "No completed day available", ""];

  const section = (name: "GOLD" | "SILVER", bar: DigestBar | null): void => {
    lines.push(name);
    if (!bar) {
      lines.push("No data for this day.");
      lines.push("");
      return;
    }
    const change = bar.close_inr_per_gram - bar.open_inr_per_gram;
    const pct = bar.open_inr_per_gram > 0 ? (change / bar.open_inr_per_gram) * 100 : 0;
    const sign = change >= 0 ? "+" : "-";
    lines.push(`Open: Rs ${inr(bar.open_inr_per_gram)} /g`);
    lines.push(`Close: Rs ${inr(bar.close_inr_per_gram)} /g`);
    lines.push(`High: Rs ${inr(bar.high_inr_per_gram)} /g`);
    lines.push(`Low: Rs ${inr(bar.low_inr_per_gram)} /g`);
    lines.push(`Change: ${sign}Rs ${inr(Math.abs(change))} (${sign}${Math.abs(pct).toFixed(2)}%)`);
    lines.push(`Samples: ${bar.samples}`);
    lines.push("");
  };

  section("GOLD", bars.gold);
  section("SILVER", bars.silver);
  lines.push("Basis: international spot converted to INR, per gram. Days are IST.");
  return lines.join("\n").trimEnd();
}
