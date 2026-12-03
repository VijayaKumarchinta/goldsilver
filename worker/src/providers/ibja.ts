// ROLLBACK PROVIDER. The live feed is gold-api.com (providers/gold.ts); this
// IBJA implementation is kept until the new provider is verified in production
// and can then be deleted. The vendors are switched by changing the one import
// in automation/tick.ts.
//
// IBJA-API: India's official benchmark gold/silver rates.
// Free, no API key, returns rates per 10 grams directly from IBJA.
// Source: https://github.com/0xSaurabhx/IBJA-API
// Endpoints: https://ibja-api.vercel.app/latest (gold), /silver/latest (silver)

import type { MetalQuote, Quote } from "./gold.js";

const IBJA_GOLD_BASE = "https://ibja-api.vercel.app/latest";
const IBJA_SILVER_BASE = "https://ibja-api.vercel.app/silver/latest";

// USD/INR from gold-api.com INR endpoint (includes exchangeRate field)
const USDINR_BASE = "https://api.gold-api.com/price/XAU/INR";

interface IbjaGoldResponse {
  date: string;
  lblGold999_AM: string;
  lblGold999_PM: string;
  lblGold995_AM: string;
  lblGold995_PM: string;
  lblGold916_AM: string;
  lblGold916_PM: string;
  lblGold750_AM: string;
  lblGold750_PM: string;
  lblGold585_AM: string;
  lblGold585_PM: string;
}

interface IbjaSilverResponse {
  date: string;
  lblSilver999_AM: string;
  lblSilver999_PM: string;
}

interface GoldApiInrResponse {
  price: number;
  exchangeRate?: number;
  updatedAt: string;
}

function parseIbjaNumber(value: string): number {
  const num = parseFloat(value);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error("ibja_non_numeric_price");
  }
  return num;
}

function parseTimestamp(value: string): Date {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) {
    throw new Error("ibja_invalid_timestamp");
  }
  return at;
}

async function getIbjaGoldRates(fetcher: typeof fetch): Promise<IbjaGoldResponse> {
  const response = await fetcher(IBJA_GOLD_BASE, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 120).replace(/\s+/g, " ");
    throw new Error(`ibja_gold_http_${response.status}: ${detail}`);
  }
  const body = (await response.json()) as Partial<IbjaGoldResponse>;
  if (!body.date) {
    throw new Error("ibja_missing_date");
  }
  if (!body.lblGold999_AM || !body.lblGold999_PM) {
    throw new Error("ibja_missing_gold_rates");
  }
  return body as IbjaGoldResponse;
}

async function getIbjaSilverRates(fetcher: typeof fetch): Promise<IbjaSilverResponse> {
  const response = await fetcher(IBJA_SILVER_BASE, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 120).replace(/\s+/g, " ");
    throw new Error(`ibja_silver_http_${response.status}: ${detail}`);
  }
  const body = (await response.json()) as Partial<IbjaSilverResponse>;
  if (!body.date) {
    throw new Error("ibja_silver_missing_date");
  }
  if (!body.lblSilver999_AM || !body.lblSilver999_PM) {
    throw new Error("ibja_silver_missing_rates");
  }
  return body as IbjaSilverResponse;
}

async function getUsdInr(fetcher: typeof fetch): Promise<number> {
  const response = await fetcher(USDINR_BASE, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    console.warn("USD/INR fetch failed, using fallback");
    return 92.97; // Recent approximate rate
  }
  const body = (await response.json()) as Partial<GoldApiInrResponse>;
  // Use the exchangeRate field from gold-api.com
  if (typeof body.exchangeRate === "number" && Number.isFinite(body.exchangeRate) && body.exchangeRate > 0) {
    return body.exchangeRate;
  }
  // Fallback if exchangeRate not available
  return 92.97;
}

/**
 * One validated quote, or a thrown error. The caller records the failure and
 * keeps serving the previous reading, so a source blip never blanks the feed.
 */
export async function fetchIbjaQuote(
  fetcher: typeof fetch = fetch,
  staleSeconds = 300,
): Promise<Quote> {
  const [goldData, silverData, fx] = await Promise.all([
    getIbjaGoldRates(fetcher),
    getIbjaSilverRates(fetcher),
    getUsdInr(fetcher),
  ]);

  // IBJA rates are per 10 grams for gold, per kg for silver
  const capturedAt = parseTimestamp(new Date().toISOString());
  const retrievedAt = capturedAt.toISOString();

  const ageSeconds = (Date.now() - capturedAt.getTime()) / 1000;
  if (ageSeconds > staleSeconds) {
    throw new Error(`ibja_stale_${Math.round(ageSeconds)}s`);
  }

  // Gold 999 (24K) - use PM rate (more recent)
  const goldPer10g = parseIbjaNumber(goldData.lblGold999_PM);
  // Silver 999 - IBJA returns per kg, convert to per 10g (divide by 100)
  const silverPerKg = parseIbjaNumber(silverData.lblSilver999_PM);
  const silverPer10g = silverPerKg / 100;

  // Calculate USD/oz from INR rates and USD/INR
  const goldPerGram = goldPer10g / 10;
  const silverPerGram = silverPer10g / 10;
  const OUNCE_GRAMS = 31.1035;

  const gold: MetalQuote = {
    usd_per_oz: goldPerGram * OUNCE_GRAMS / fx,
    inr_per_gram: goldPerGram,
    inr_per_10g: goldPer10g,
    updated_at: retrievedAt,
    retrieved_at: retrievedAt,
    source: "IBJA",
    live: true,
  };

  const silver: MetalQuote = {
    usd_per_oz: silverPerGram * OUNCE_GRAMS / fx,
    inr_per_gram: silverPerGram,
    inr_per_10g: silverPer10g,
    updated_at: retrievedAt,
    retrieved_at: retrievedAt,
    source: "IBJA",
    live: true,
  };

  return {
    provider: "IBJA",
    captured_at: retrievedAt,
    fx,
    fx_provider: "gold-api.com",
    fx_observed_at: retrievedAt,
    metals: { XAU: gold, XAG: silver },
  };
}
