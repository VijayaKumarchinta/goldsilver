// Telegram message text. MarkdownV2 escaping is applied exactly once, here,
// so no other module has to remember which characters are reserved.

import { round2 } from "../db.js";
import type { Snapshot } from "../market/snapshot.js";
import { formatIst, nextSlotLabel } from "../time.js";

const TITLES: Record<string, string> = {
  periodic_update: "Gold & Silver Update",
  periodic: "Gold & Silver Update",
  hourly_update: "Gold & Silver Update",
  hourly: "Gold & Silver Update",
  market_open: "Market Open: Gold & Silver",
  market_close: "Market Close: Gold & Silver",
  weekly_close: "Weekly Close: Gold & Silver",
  alert: "Price Alert: Gold & Silver",
};

// Only the ASCII set Telegram documents. The Python version also escaped
// non-ASCII characters such as ₹, but MarkdownV2 only defines escaping for
// characters with code 1-126, so a backslash there is not a valid escape.
const RESERVED = "_*[]()~`>#+-=|{}.!";

function escapeMarkdownV2(text: string): string {
  let out = "";
  for (const char of text) {
    out += RESERVED.includes(char) ? `\\${char}` : char;
  }
  return out;
}

function money(value: number): string {
  return round2(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export interface FormatOptions {
  now?: Date;
  intervalMinutes?: number;
}

export function formatPriceMessage(
  snapshot: Snapshot,
  kind: string,
  options: FormatOptions = {},
): string {
  const gold = snapshot.metals.XAU?.inr_per_gram;
  const silver = snapshot.metals.XAG?.inr_per_gram;
  if (typeof gold !== "number" || typeof silver !== "number") {
    throw new Error("snapshot_not_formattable");
  }

  const now = options.now ?? new Date();
  const interval = options.intervalMinutes ?? 10;
  const title = TITLES[kind] ?? TITLES.periodic_update;

  const lines = [
    title,
    "",
    `Gold 24K: ₹${money(gold)}/g (₹${money(gold * 10)}/10g)`,
    `Silver 999: ₹${money(silver)}/g (₹${money(silver * 10)}/10g)`,
    `USD/INR: ${money(snapshot.fx.USD_INR)}`,
    `Market state: ${snapshot.market_open ? "open" : "closed"}`,
    `Reading time: ${formatIst(snapshot.captured_at)}`,
  ];

  if (["periodic_update", "periodic", "hourly_update", "hourly"].includes(kind)) {
    lines.push(`Next update at: ${nextSlotLabel(now, interval)}`);
  }

  return escapeMarkdownV2(lines.join("\n"));
}

/** Plain-text alert body; the alert reason is already human readable. */
export function formatAlertMessage(reason: string, snapshot: Snapshot): string {
  const gold = snapshot.metals.XAU?.inr_per_gram ?? 0;
  const silver = snapshot.metals.XAG?.inr_per_gram ?? 0;
  return escapeMarkdownV2(
    [
      TITLES.alert,
      "",
      reason,
      "",
      `Gold 24K: ₹${money(gold)}/g`,
      `Silver 999: ₹${money(silver)}/g`,
      `Reading time: ${formatIst(snapshot.captured_at)}`,
    ].join("\n"),
  );
}
