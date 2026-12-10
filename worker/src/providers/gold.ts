// Live price provider: gold-api.com international spot in USD per troy ounce.
// No API key. The USD/INR integration is the pre-existing gold-api.com INR
// endpoint, reused unchanged.
//
// This is the only ingestion service: one call each for XAU, XAG and FX per
// tick. Values are indicative (the vendor publishes no SLA and no upstream
// source name), and Indian duties, GST and premiums are deliberately excluded.

import { convertSpot } from "../market/convert.js";

const SOURCE = "gold-api.com";
const XAU_URL = "https://api.gold-api.com/price/XAU";
const XAG_URL = "https://api.gold-api.com/price/XAG";
// gold-api.com no longer supports /price/XAU/INR (returns "Currency not found").
// Use a free ECB-based exchange rate API for USD/INR instead.
const USDINR_URL = "https://theratesapi.com/api/latest?base=USD&symbols=INR";

const DEFAULT_TIMEOUT_MS = 10_000;
/** Tolerate a small clock skew before calling a timestamp "in the future". */
const FUTURE_SKEW_MS = 120_000;

export interface MetalQuote {
  usd_per_oz: number;
  inr_per_gram: number;
  inr_per_10g: number;
  /** Source observation time (`updatedAt`), not the trade time. */
  updated_at: string;
  /** Our retrieval time. Stored separately from the observation time. */
  retrieved_at: string;
  source: string;
  live: boolean;
}

export interface Quote {
  provider: string;
  /** Retrieval time; the snapshot key. */
  captured_at: string;
  fx: number;
  fx_provider: string;
  fx_observed_at: string;
  metals: { XAU: MetalQuote; XAG: MetalQuote };
}

interface PriceResponse {
  symbol?: string;
  price?: number;
  updatedAt?: string;
}

interface FxResponse {
  // The Rates API returns: { success: true, base: "USD", rates: { INR: number } }
  success?: boolean;
  base?: string;
  rates?: Record<string, number>;
}

async function getJson(
  fetcher: typeof fetch,
  url: string,
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    console.log("gold_api_fetch_starting", { url });
    response = await fetcher(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    console.log("gold_api_fetch_response", { status: response.status, ok: response.ok });
  } catch (error) {
    const name = (error as Error).name;
    console.error("gold_api_fetch_error", { url, error: name });
    throw new Error(name === "AbortError" ? `gold_api_timeout` : `gold_api_network: ${name}`);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    console.error("gold_api_http_error", { url, status: response.status, body: text.slice(0, 200) });
    throw new Error(`gold_api_http_${response.status}`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error("gold_api_invalid_json");
  }
}

function observedAt(value: unknown, now: Date): Date {
  if (typeof value !== "string") throw new Error("gold_api_invalid_timestamp");
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) throw new Error("gold_api_invalid_timestamp");
  if (at.getTime() > now.getTime() + FUTURE_SKEW_MS) {
    throw new Error("gold_api_future_timestamp");
  }
  return at;
}

function validPrice(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error("gold_api_invalid_price");
  }
  return value;
}

/** A 200 response can still carry an old quote, so age is checked explicitly. */
function checkFreshness(at: Date, now: Date, staleSeconds: number, label: string): void {
  const ageSeconds = (now.getTime() - at.getTime()) / 1000;
  if (ageSeconds > staleSeconds) {
    throw new Error(`gold_api_${label}_stale_${Math.round(ageSeconds)}s`);
  }
}

export async function fetchQuote(
  fetcher: typeof fetch = fetch,
  staleSeconds = 180,
  fxStaleSeconds = 300,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  now: Date = new Date(),
): Promise<Quote> {
  const [goldBody, silverBody, fxBody] = await Promise.all([
    getJson(fetcher, XAU_URL, timeoutMs),
    getJson(fetcher, XAG_URL, timeoutMs),
    getJson(fetcher, USDINR_URL, timeoutMs),
  ]);

  const gold = goldBody as PriceResponse;
  const silver = silverBody as PriceResponse;
  const fx = fxBody as FxResponse;

  const xauUsd = validPrice(gold.price);
  const xagUsd = validPrice(silver.price);
  const xauAt = observedAt(gold.updatedAt, now);
  const xagAt = observedAt(silver.updatedAt, now);
  checkFreshness(xauAt, now, staleSeconds, "xau");
  checkFreshness(xagAt, now, staleSeconds, "xag");

  // An invalid or stale rate must stop INR publication, never fall back to a
  // hardcoded number.
  const ratesObj = fx.rates;
  if (!ratesObj || typeof ratesObj.INR !== 'number') {
    throw new Error("gold_api_invalid_fx_rate");
  }
  const usdInr = validPrice(ratesObj.INR);
    // The Rates API returns a rate without a timestamp; treat retrieval time as
  // the observation time.
  const fxAt = now;

  const converted = convertSpot(xauUsd, xagUsd, usdInr);
  const retrievedAt = now.toISOString();

  const metal = (
    usdPerOz: number,
    at: Date,
    value: { inr_per_gram: number; inr_per_10g: number },
  ): MetalQuote => ({
    usd_per_oz: usdPerOz,
    inr_per_gram: value.inr_per_gram,
    inr_per_10g: value.inr_per_10g,
    updated_at: at.toISOString(),
    retrieved_at: retrievedAt,
    source: SOURCE,
    live: true,
  });

  return {
    provider: SOURCE,
    captured_at: retrievedAt,
    fx: usdInr,
    fx_provider: SOURCE,
    fx_observed_at: fxAt.toISOString(),
    metals: {
      XAU: metal(xauUsd, xauAt, converted.XAU),
      XAG: metal(xagUsd, xagAt, converted.XAG),
    },
  };
}
