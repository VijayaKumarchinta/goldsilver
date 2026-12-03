// Telegram message text, plain only.
//
// Messages are sent with no `parse_mode`, so Telegram treats them literally:
// there is no escaping to get wrong and no entity that can fail to parse.
// The formatter performs no price maths; every figure comes from the stored
// backend snapshot, the same values the dashboard shows.

import type { Snapshot } from "../market/snapshot.js";
import { normalizeMetals, type MetalName } from "../metals.js";
import { formatIst, formatIstCompact, formatIstTime, formatIstWeekday } from "../time.js";

function metalNames(metals: MetalName[]): string {
  return metals.length === 2 ? "Gold & Silver" : metals[0] === "gold" ? "Gold" : "Silver";
}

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

function line(metal: "Gold" | "Silver", usdPerOz: number, perGram: number, per10g: number): string {
  return `${metal}: $${usd(usdPerOz)}/oz | ₹${inr(perGram)}/g | ₹${inr(per10g)}/10g`;
}

const DISCLAIMER =
  "Source: gold-api.com. INR = converted international spot; excludes duty, GST and premiums.";

export interface FormatOptions {
  /** Subscriber's metals. Missing or empty means both. */
  metals?: unknown;
}

function closedLabel(snapshot: Snapshot): string {
  const reason = snapshot.market.closed_reason?.toLowerCase();
  return reason ? `${snapshot.market.status} (${reason})` : snapshot.market.status;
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

  const lines = [`${metalNames(metals)} | ${formatIstCompact(snapshot.captured_at)}`];
  if (metals.includes("gold")) {
    lines.push(line("Gold", gold.usd_per_oz, gold.inr_per_gram, gold.inr_per_10g));
  }
  if (metals.includes("silver")) {
    lines.push(line("Silver", silver.usd_per_oz, silver.inr_per_gram, silver.inr_per_10g));
  }
  lines.push(`USD/INR: ${snapshot.fx.USD_INR.toFixed(4)}`);

  if (open) {
    lines.push(`Spot: OPEN | Feed: ${snapshot.feed_status}`);
    lines.push(`Next update: ${formatIstTime(snapshot.market.next_update_at)}`);
  } else {
    // While closed there is no next update to advertise; the next open is.
    lines.push(
      `Spot: ${closedLabel(snapshot)} | Last price: ${formatIstTime(gold.updated_at)}`,
    );
    if (snapshot.market.next_open_at) {
      lines.push(`Next open: ${formatIstWeekday(snapshot.market.next_open_at)}`);
    }
  }

  lines.push(DISCLAIMER);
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
  const lines = [
    `${metalNames(metals)} Alert | ${formatIstCompact(snapshot.captured_at)}`,
    reason,
    "",
  ];
  if (metals.includes("gold") && snapshot.metals.XAU) {
    lines.push(
      line(
        "Gold",
        snapshot.metals.XAU.usd_per_oz,
        snapshot.metals.XAU.inr_per_gram,
        snapshot.metals.XAU.inr_per_10g,
      ),
    );
  }
  if (metals.includes("silver") && snapshot.metals.XAG) {
    lines.push(
      line(
        "Silver",
        snapshot.metals.XAG.usd_per_oz,
        snapshot.metals.XAG.inr_per_gram,
        snapshot.metals.XAG.inr_per_10g,
      ),
    );
  }
  lines.push(`Reading time: ${formatIst(snapshot.metals.XAU?.updated_at ?? snapshot.captured_at)}`);
  lines.push(DISCLAIMER);
  return lines.join("\n");
}
