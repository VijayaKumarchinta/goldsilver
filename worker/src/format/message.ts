// Telegram message text, plain only.
//
// Messages are sent with no `parse_mode`, so Telegram treats them literally:
// there is no escaping to get wrong and no entity that can fail to parse.
// The formatter performs no price maths beyond a display percentage; every
// price comes from the stored backend snapshot.
//
// One family of grammar across every message: each metal gets a spot line and a
// separate landed line (spot + import duty + GST), and the `Next update:` footer
// is honest about market closures and the end of the day.

import type { Snapshot, SnapshotMetal } from "../market/snapshot.js";
import { normalizeMetals, type MetalName } from "../metals.js";
import { formatIstClock, formatIstShortDate } from "../time.js";
import type { TodayStats } from "../market/bars.js";

const SYMBOL = { gold: "XAU", silver: "XAG" } as const;
const EMOJI = { gold: "🥇", silver: "🥈" } as const;
const LABEL = { gold: "Gold", silver: "Silver" } as const;

/** Column widths for aligned output. */
const SPOT_COLW = 12; // widest common ₹ price, e.g. "₹1,10,140.92"
// Spot .padStart(SPOT_COLW) aligns the ₹ across metals.
// Landed uses one space, then "Landed", then the padded landed price that aligns
// the landed ₹ under the spot ₹ on the same metal, across both metals.

function inr(value: number): string {
  return value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** High/low figures are whole rupees in the short format. */
function wholeInr(value: number): string {
  return Math.round(value).toLocaleString("en-IN");
}

function paddedInr(value: number): string {
  const text = inr(value);
  return text.padStart(SPOT_COLW, " ");
}

function change(current: number, base: number | null | undefined, suffix: string): string {
  if (typeof base !== "number" || base <= 0) return "";
  const pct = ((current - base) / base) * 100;
  const arrow = pct >= 0 ? "▲" : "▼";
  return `   ${arrow} ${Math.abs(pct).toFixed(1)}%${suffix ? ` ${suffix}` : ""}`;
}

/** Per-metal tax breakdown label, e.g. "15% duty + 3% GST = 18.45%". */
export interface TaxBreakdown {
  dutyPercent: number;
  gstPercent: number;
  effectivePercent: number;
}

function taxBreakdown(
  entry: SnapshotMetal,
  dutyPercent: number,
  gstPercent: number,
): TaxBreakdown {
  return {
    dutyPercent,
    gstPercent,
    effectivePercent: entry.tax_percent,
  };
}

function taxLabel(tb: TaxBreakdown): string {
  return `${tb.dutyPercent}% duty + ${tb.gstPercent}% GST = ${tb.effectivePercent}%`;
}

/** Compact tax label for tight contexts: "15%+3% GST=18.45%". */
export function taxLabelCompact(tb: TaxBreakdown): string {
  return `${tb.dutyPercent}%+${tb.gstPercent}% GST=${tb.effectivePercent}%`;
}

export interface FormatOptions {
  /** Subscriber's metals. Missing or empty means both. */
  metals?: unknown;
  /** Label for the `Next update:` line, computed from the chat's cadence. */
  next_update?: string;
  /** Market state at send time, so a closed market can be described honestly. */
  marketStatus?: "OPEN" | "CLOSED" | "BREAK" | null;
  /** Next open instant (UTC ISO), used when the market is closed. */
  nextOpenAt?: string | null;
  /** Closed reason, for the closed notice. */
  closedReason?: "WEEKEND" | "BREAK" | "HOLIDAY" | null;
  /** Configured tax rates, per metal so the breakdown label is exact. */
  tax?: { duty: { gold: number; silver: number }; gst: number } | null;
  /** IST hour of the current send; used to decide whether this is the last slot of the day. */
  sendHourIst?: number;
}

function selectedMetals(snapshot: Snapshot, options: FormatOptions): MetalName[] {
  const metals = normalizeMetals(options.metals);
  // A selection is only honoured when the snapshot holds that metal.
  return metals.filter((metal) => Boolean(snapshot.metals[SYMBOL[metal]]));
}

/** Metal header line: emoji + label on its own line. */
function metalHeaderLine(metal: MetalName): string {
  return `${EMOJI[metal]} ${LABEL[metal]}`;
}

/** Spot price line for one metal, prefixed with "spotted". */
function spottedLine(
  entry: SnapshotMetal,
  base: number | null | undefined,
  suffix: string,
): string {
  // Pad the price so both metals align on the ₹ column.
  return ` spotted ${paddedInr(entry.inr_per_10g)} /10g${change(entry.inr_per_10g, base, suffix)}`;
}

/** Landed price line for one metal, without per-metal tax (tax shown once below). */
function landedLineNoTax(
  entry: SnapshotMetal,
): string {
  // The landed ₹ sits under the spot ₹ for the same metal.
  const prefix = " ";
  return `${prefix}Landed ${paddedInr(entry.tax_inr_per_10g)} /10g`;
}

/**
 * One price block for the selected metals: a spot line and a landed line per
 * metal, using the same grammar as every other message family.
 */
interface MetalRates {
  duty: number;
  gst: number;
}

function priceBlock(
  snapshot: Snapshot,
  metals: MetalName[],
  base: Partial<Record<MetalName, number | null>>,
  suffix: string,
  ratesPerMetal: Partial<Record<MetalName, MetalRates>>,
): string[] {
  const lines: string[] = [];
  for (const metal of metals) {
    const entry = snapshot.metals[SYMBOL[metal]];
    if (!entry) continue;
    lines.push(metalHeaderLine(metal));
    lines.push(spottedLine(entry, base[metal], suffix));
    lines.push(landedLineNoTax(entry));
  }
  return lines;
}

export { priceBlock, nextUpdateLine, taxBreakdown, taxLabel, type MetalRates };
// `nextUpdateLine` is kept public so command replies (alert confirmation, etc.)
// build their footer with the exact same grammar as the scheduled messages.

/**
 * Footer: one `Next update:` line. When the market is closed the line states
 * the next market opening time; when it is open the line uses the cadence's
 * next-send slot. On a weekday the last message of the day also carries an
 * end-of-day closing line, the way other price apps signal wrap-up.
 */
function nextUpdateLine(options: FormatOptions, snapshot: Snapshot): string[] {
  const lines: string[] = [];
  const nextOpen = options.nextOpenAt ?? snapshot.market.next_open_at;
  const label = options.next_update?.trim();

  if (options.marketStatus === "CLOSED" || options.marketStatus === "BREAK") {
    // One line only: the next market opening time, not a separate closure
    // notice. That keeps the closed-case footer identical in shape to the
    // open-case footer (a single "Next update:" line).
    if (nextOpen) {
      const at = new Date(nextOpen);
      const weekday = formatIstWeekdayLabel(at);
      const clock = formatIstClock(at);
      lines.push(`Next update: market opens ${weekday} ${clock}`);
    } else if (label) {
      lines.push(`Next update: ${label}`);
    }
    return lines;
  }

  // Market OPEN: the cadence's next-send slot.
  if (label) lines.push(`Next update: ${label}`);

  // Last slot of the day: when the next update is tomorrow and we actually
  // sent an update today (market was open), close with the end-of-day line
  // other platforms use.
  if (label && options.sendHourIst != null) {
    const firstWord = label.split(" ")[0];
    const isTomorrow = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)$/.test(firstWord);
    if (isTomorrow) {
      // Next morning slot: for daily, 09:00 IST; for hourly, 08:00 IST.
      const morningIst = options.sendHourIst === 23 ? 9 : 8;
      lines.push(`Last update today · next at ${pad2(morningIst)}:00 IST tomorrow.`);
    }
  }
  return lines;
}

function formatIstWeekdayLabel(at: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short" }).format(at);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** Periodic price message, used by hourly sends and `/price`. */
export function formatPriceMessage(
  snapshot: Snapshot,
  _kind: string,
  options: FormatOptions = {},
): string {
  const metals = selectedMetals(snapshot, options);
  if (metals.length === 0) throw new Error("snapshot_not_formattable");

  const base: Partial<Record<MetalName, number | null>> = {};
  for (const metal of metals) {
    const entry = snapshot.metals[SYMBOL[metal]];
    if (entry) base[metal] = entry.open_per_10g;
  }

  const tbPerMetal: Partial<Record<MetalName, MetalRates>> = {};
  const tax = options.tax ?? { duty: { gold: 15, silver: 15 }, gst: 3 };
  for (const metal of metals) {
    tbPerMetal[metal] = { duty: tax.duty[metal], gst: tax.gst };
  }

  // Single tax line for all metals: "Tax included - X% duty + Y% GST = Z%"
  const goldRates = tbPerMetal["gold"] ?? { duty: 15, gst: 3 };
  const silverRates = tbPerMetal["silver"] ?? { duty: 15, gst: 3 };
  const firstMetal = metals[0];
  const firstEntry = snapshot.metals[SYMBOL[firstMetal]];
  const firstTb = firstEntry ? taxBreakdown(firstEntry, firstMetal === "gold" ? goldRates.duty : silverRates.duty, firstMetal === "gold" ? goldRates.gst : silverRates.gst) : null;
  const taxLine = firstTb ? `Tax included - ${taxLabel(firstTb)}` : "";

  return [
    ...priceBlock(snapshot, metals, base, "today", tbPerMetal),
    taxLine,
    `${formatIstClock(new Date(snapshot.captured_at))} · spot converted to INR`,
    ...nextUpdateLine(options, snapshot),
  ].join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** 09:00 IST summary: today's spot against yesterday's close. */
export function formatMorningMessage(
  snapshot: Snapshot,
  options: FormatOptions & { previous_close?: Partial<Record<MetalName, number | null>> } = {},
): string {
  const metals = selectedMetals(snapshot, options);
  if (metals.length === 0) throw new Error("snapshot_not_formattable");

  const tbPerMetal: Partial<Record<MetalName, MetalRates>> = {};
  const tax = options.tax ?? { duty: { gold: 15, silver: 15 }, gst: 3 };
  for (const metal of metals) {
    tbPerMetal[metal] = { duty: tax.duty[metal], gst: tax.gst };
  }

  const goldRates = tbPerMetal["gold"] ?? { duty: 15, gst: 3 };
  const silverRates = tbPerMetal["silver"] ?? { duty: 15, gst: 3 };
  const firstMetal = metals[0];
  const firstEntry = snapshot.metals[SYMBOL[firstMetal]];
  const firstTb = firstEntry ? taxBreakdown(firstEntry, firstMetal === "gold" ? goldRates.duty : silverRates.duty, firstMetal === "gold" ? goldRates.gst : silverRates.gst) : null;
  const taxLine = firstTb ? `Tax included - ${taxLabel(firstTb)}` : "";

  return [
    `🌅 Good morning · ${formatIstShortDate(snapshot.captured_at)}`,
    ...priceBlock(snapshot, metals, options.previous_close ?? {}, "vs yesterday", tbPerMetal),
    taxLine,
    ...nextUpdateLine(options, snapshot),
  ].join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** 23:00 IST summary: today's open/high/low/current. */
export function formatEveningMessage(
  snapshot: Snapshot,
  stats: TodayStats,
  options: FormatOptions = {},
): string {
  const metals = selectedMetals(snapshot, options);
  if (metals.length === 0) throw new Error("snapshot_not_formattable");

  const lines = [`🌙 Today's close · ${formatIstShortDate(snapshot.captured_at)}`];
  const tbPerMetal: Partial<Record<MetalName, MetalRates>> = {};
  const tax = options.tax ?? { duty: { gold: 15, silver: 15 }, gst: 3 };
  for (const metal of metals) {
    tbPerMetal[metal] = { duty: tax.duty[metal], gst: tax.gst };
  }
  for (const metal of metals) {
    const entry = snapshot.metals[SYMBOL[metal]];
    if (!entry) continue;
    const day = stats[metal];
    lines.push(metalHeaderLine(metal));
    lines.push(spottedLine(entry, day?.open_inr_per_gram ? day.open_inr_per_gram * 10 : null, ""));
    lines.push(landedLineNoTax(entry));
    if (day) {
        lines.push(
        ` High ${wholeInr(day.high_inr_per_gram * 10)} · Low ${wholeInr(day.low_inr_per_gram * 10)}`,
      );
    }
  }

  const goldRates = tbPerMetal["gold"] ?? { duty: 15, gst: 3 };
  const silverRates = tbPerMetal["silver"] ?? { duty: 15, gst: 3 };
  const firstMetal = metals[0];
  const firstEntry = snapshot.metals[SYMBOL[firstMetal]];
  const firstTb = firstEntry ? taxBreakdown(firstEntry, firstMetal === "gold" ? goldRates.duty : silverRates.duty, firstMetal === "gold" ? goldRates.gst : silverRates.gst) : null;
  const taxLine = firstTb ? `Tax included - ${taxLabel(firstTb)}` : "";
  lines.push(taxLine);
  lines.push(...nextUpdateLine(options, snapshot));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}


/**
 * Move or price-target alert. The reason is already human readable; only the
 * matching metal's spot figure is printed (alerts are set on spot, not landed).
 */
export function formatAlertMessage(
  reason: string,
  snapshot: Snapshot,
  options: FormatOptions & { symbol?: string } = {},
): string {
  const symbol = options.symbol === "XAU" ? "XAU" : options.symbol === "XAG" ? "XAG" : null;
  const entry = symbol ? snapshot.metals[symbol] : null;
  const lines = [`⚡ ${reason}`];
  if (entry) {
    lines.push(`₹${inr(entry.inr_per_10g)} /10g · ${formatIstClock(new Date(snapshot.captured_at))}`);
  }
  lines.push(...nextUpdateLine(options, snapshot));
  return lines.join("\n");
}

/** One-shot price target, with the "set another" nudge. */
export function formatTargetMessage(reason: string, options: FormatOptions = {}): string {
  const fakeSnapshot = {
    market: { status: "OPEN", closed_reason: null, next_open_at: null, closed_since: null },
  } as unknown as Snapshot;
  return [
    `🎯 ${reason}`,
    "This alert is done. Set another with /alert.",
    ...nextUpdateLine(options, fakeSnapshot),
  ].join("\n");
}
