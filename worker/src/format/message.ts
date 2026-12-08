// Telegram message text, plain only.
//
// Messages are sent with no `parse_mode`, so Telegram treats them literally:
// there is no escaping to get wrong and no entity that can fail to parse.
// The formatter performs no price maths beyond a display percentage; every
// price comes from the stored backend snapshot.

import type { Snapshot } from "../market/snapshot.js";
import { normalizeMetals, type MetalName } from "../metals.js";
import { formatIstClock, formatIstShortDate } from "../time.js";
import type { TodayStats } from "../market/bars.js";

const SYMBOL = { gold: "XAU", silver: "XAG" } as const;
const EMOJI = { gold: "🥇", silver: "🥈" } as const;
const LABEL = { gold: "Gold", silver: "Silver" } as const;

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

function change(current: number, base: number | null | undefined, suffix: string): string {
  if (typeof base !== "number" || base <= 0) return "";
  const pct = ((current - base) / base) * 100;
  const arrow = pct >= 0 ? "▲" : "▼";
  return `   ${arrow} ${Math.abs(pct).toFixed(1)}%${suffix ? ` ${suffix}` : ""}`;
}

export interface FormatOptions {
  /** Subscriber's metals. Missing or empty means both. */
  metals?: unknown;
  /** Label for the `Next update:` line, computed from the chat's cadence. */
  next_update?: string;
}

function selectedMetals(snapshot: Snapshot, options: FormatOptions): MetalName[] {
  const metals = normalizeMetals(options.metals);
  // A selection is only honoured when the snapshot holds that metal.
  return metals.filter((metal) => Boolean(snapshot.metals[SYMBOL[metal]]));
}

function priceLines(
  snapshot: Snapshot,
  metals: MetalName[],
  base: Partial<Record<MetalName, number | null>>,
  suffix: string,
): string[] {
  return metals.map((metal) => {
    const entry = snapshot.metals[SYMBOL[metal]]!;
    return `${EMOJI[metal]} ${LABEL[metal].padEnd(8)}₹${inr(entry.inr_per_10g)} /10g${change(
      entry.inr_per_10g,
      base[metal],
      suffix,
    )}`;
  });
}

function nextUpdateLine(options: FormatOptions): string[] {
  const label = options.next_update?.trim();
  return label ? [`Next update: ${label}`] : [];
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
  for (const metal of metals) base[metal] = snapshot.metals[SYMBOL[metal]]!.open_per_10g;

  return [
    ...priceLines(snapshot, metals, base, "today"),
    `${formatIstClock(new Date(snapshot.captured_at))} · spot converted to INR`,
    ...nextUpdateLine(options),
  ].join("\n");
}

/** 09:00 IST summary: today's spot against yesterday's close. */
export function formatMorningMessage(
  snapshot: Snapshot,
  options: FormatOptions & { previous_close?: Partial<Record<MetalName, number | null>> } = {},
): string {
  const metals = selectedMetals(snapshot, options);
  if (metals.length === 0) throw new Error("snapshot_not_formattable");

  return [
    `🌅 Good morning · ${formatIstShortDate(snapshot.captured_at)}`,
    ...priceLines(snapshot, metals, options.previous_close ?? {}, "vs yesterday"),
    ...nextUpdateLine(options),
  ].join("\n");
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
  for (const metal of metals) {
    const entry = snapshot.metals[SYMBOL[metal]]!;
    const day = stats[metal];
    lines.push(
      `${EMOJI[metal]} ${LABEL[metal].padEnd(8)}₹${inr(entry.inr_per_10g)} /10g${change(
        entry.inr_per_10g,
        day?.open_inr_per_gram ? day.open_inr_per_gram * 10 : null,
        "",
      )}`,
    );
    if (day) {
      lines.push(
        `           High ${wholeInr(day.high_inr_per_gram * 10)} · Low ${wholeInr(day.low_inr_per_gram * 10)}`,
      );
    }
  }
  lines.push(...nextUpdateLine(options));
  return lines.join("\n");
}

/**
 * Move or price-target alert. The reason is already human readable; only the
 * matching metal's figure is printed.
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
  lines.push(...nextUpdateLine(options));
  return lines.join("\n");
}

/** One-shot price target, with the "set another" nudge. */
export function formatTargetMessage(reason: string, options: FormatOptions = {}): string {
  return [`🎯 ${reason}`, "This alert is done. Set another with /alert.", ...nextUpdateLine(options)].join(
    "\n",
  );
}
