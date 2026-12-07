import type { Env } from "./env.js";
import { CHART_RANGES } from "./market/history.js";
import { effectiveTaxPercent, taxRates } from "./market/tax.js";
import { isPaused } from "./settings.js";

/**
 * The hour (IST) at which the daily digest is queued. Kept here as well as used
 * by the tick, so the dashboard can state the time it actually runs.
 */
export const DIGEST_HOUR_IST = 9;

export const CADENCE_LABELS: Array<{ id: string; label: string }> = [
  { id: "10m", label: "Every 10 minutes" },
  { id: "hourly", label: "Hourly" },
  { id: "open_close", label: "Market open and close" },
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
  digest_hour_ist: number;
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
    digest_hour_ist: DIGEST_HOUR_IST,
    paused: await isPaused(env),
  };
}
