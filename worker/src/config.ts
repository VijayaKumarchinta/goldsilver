import type { Env } from "./env.js";
import { marketState } from "./market/calendar.js";
import { CHART_RANGES } from "./market/history.js";
import { effectiveTaxPercent, taxRates } from "./market/tax.js";
import { isPaused } from "./settings.js";
import { formatIstClock, formatIstDayShort, istParts } from "./time.js";

/** Fixed IST send slots for the simplified schedule. */
export const MORNING_HOUR_IST = 9;
export const EVENING_HOUR_IST = 23;
export const HOURLY_HOURS_IST: readonly [number, number] = [8, 22];

/** India has no daylight saving: UTC+05:30 all year. */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface NextSendOptions {
  /** Scheduled sends are held while true. */
  paused?: boolean;
  /** `MARKET_HOLIDAYS`, so a holiday is not promised a send. */
  holidays?: readonly string[];
}

/**
 * The next message this chat will receive, as the label for `Next update:`.
 *
 * This is derived from the subscriber's cadence and the fixed IST slots, not
 * from `snapshot.market.next_update_at` (which is a feed check interval and
 * would promise a message the chat is not subscribed to). An unknown cadence
 * returns "" so the formatter omits the line instead of lying.
 */
export function nextSendLabel(
  cadence: string,
  now: Date,
  options: NextSendOptions = {},
): string {
  if (options.paused) return "paused";
  if (cadence === "alerts_only") return "on the next alert";

  const hourly = cadence === "hourly";
  const daily = cadence === "daily" || cadence === "open_close";
  if (!hourly && !daily) return "";

  const nowParts = istParts(now);
  // UTC instant of the top of the current IST hour.
  const hourStart =
    Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day, nowParts.hour) - IST_OFFSET_MS;
  const holidays = options.holidays ?? [];

  // Eight days covers a weekend plus a holiday without unbounded walking.
  for (let step = 1; step <= 24 * 8; step += 1) {
    const at = new Date(hourStart + step * 3_600_000);
    const parts = istParts(at);
    if (hourly) {
      if (parts.hour < HOURLY_HOURS_IST[0] || parts.hour > HOURLY_HOURS_IST[1]) continue;
      if (marketState(at, holidays).status !== "OPEN") continue;
    } else {
      if (parts.hour !== MORNING_HOUR_IST && parts.hour !== EVENING_HOUR_IST) continue;
      if (marketState(at, holidays).status === "CLOSED") continue;
    }
    const clock = formatIstClock(at);
    return parts.date === nowParts.date ? clock : `${formatIstDayShort(at)} ${clock}`;
  }
  return "";
}

export const CADENCE_LABELS: Array<{ id: string; label: string }> = [
  { id: "daily", label: "Twice a day" },
  { id: "hourly", label: "Hourly" },
  { id: "alerts_only", label: "Alerts only" },
];

/**
 * Settings the dashboard needs in order to describe the product accurately.
 *
 * The rates are the ones in force for this deployment, so the page can explain
 * how a price was worked out without hardcoding a duty/GST pair that would go
 * stale the next time the budget changes it.
 */
export interface AppConfig {
  tax: {
    gold_duty_percent: number;
    silver_duty_percent: number;
    gst_percent: number;
  };
  /** Compounded levy actually applied, as a percentage. */
  effective_tax_percent: { gold: number; silver: number };
  cadences: Array<{ id: string; label: string }>;
  chart_ranges: string[];
  /** IST hours at which the twice-daily messages are sent. */
  send_hours_ist: number[];
  /** Deliveries are held while true; the feed keeps updating. */
  paused: boolean;
}

export async function appConfig(env: Env): Promise<AppConfig> {
  const rates = taxRates(env);
  return {
    tax: rates,
    // The same function that stamped tax_percent on each stored price, so the
    // page and the payload cannot disagree.
    effective_tax_percent: {
      gold: effectiveTaxPercent(rates.gold_duty_percent, rates.gst_percent),
      silver: effectiveTaxPercent(rates.silver_duty_percent, rates.gst_percent),
    },
    cadences: CADENCE_LABELS,
    chart_ranges: [...CHART_RANGES],
    send_hours_ist: [MORNING_HOUR_IST, EVENING_HOUR_IST],
    paused: await isPaused(env),
  };
}
