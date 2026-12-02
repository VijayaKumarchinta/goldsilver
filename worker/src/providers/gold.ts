// gold-api.com: the single price feeder, unchanged from the Python service.
// No key, no rate limit on real-time prices, values refresh every 30 seconds,
// so two fetches a minute is well inside what they ask for.

const BASE = "https://api.gold-api.com/price";
const OUNCE_GRAMS = 31.1035;

export interface MetalQuote {
  usd_per_oz: number;
  inr_per_gram: number;
  inr_per_10g: number;
  updated_at: string;
  source: string;
  live: boolean;
}

export interface Quote {
  provider: string;
  captured_at: string;
  fx: number;
  metals: { XAU: MetalQuote; XAG: MetalQuote };
}

interface GoldApiPrice {
  symbol: string;
  price: number;
  exchangeRate?: number;
  updatedAt: string;
}

async function getPrice(
  symbol: "XAU" | "XAG",
  fetcher: typeof fetch,
): Promise<GoldApiPrice> {
  const response = await fetcher(`${BASE}/${symbol}/INR`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    // Include a short body: a 404 here is usually a routing/proxy problem, and
    // the body is what distinguishes it from a bad symbol.
    const detail = (await response.text().catch(() => "")).slice(0, 120).replace(/\s+/g, " ");
    throw new Error(`gold_api_http_${response.status}: ${detail}`);
  }
  const body = (await response.json()) as Partial<GoldApiPrice>;
  if (body.symbol !== symbol) {
    throw new Error("gold_api_unusable_payload");
  }
  if (typeof body.price !== "number" || !Number.isFinite(body.price) || body.price <= 0) {
    throw new Error("gold_api_non_numeric_price");
  }
  if (typeof body.updatedAt !== "string") {
    throw new Error("gold_api_missing_timestamp");
  }
  return body as GoldApiPrice;
}

function parseTimestamp(value: string): Date {
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) {
    throw new Error("gold_api_invalid_timestamp");
  }
  return at;
}

/**
 * One validated quote, or a thrown error. The caller records the failure and
 * keeps serving the previous reading, so a source blip never blanks the feed.
 */
export async function fetchQuote(
  fetcher: typeof fetch = fetch,
  staleSeconds = 300,
): Promise<Quote> {
  const [gold, silver] = await Promise.all([
    getPrice("XAU", fetcher),
    getPrice("XAG", fetcher),
  ]);

  const goldAt = parseTimestamp(gold.updatedAt);
  const silverAt = parseTimestamp(silver.updatedAt);
  // The older of the two readings is the honest "as of" time.
  const capturedAt = goldAt < silverAt ? goldAt : silverAt;

  const ageSeconds = (Date.now() - capturedAt.getTime()) / 1000;
  if (ageSeconds > staleSeconds) {
    throw new Error(`gold_api_stale_${Math.round(ageSeconds)}s`);
  }

  const fx = gold.exchangeRate ?? 0;
  if (!Number.isFinite(fx) || fx <= 0) {
    throw new Error("gold_api_missing_exchange_rate");
  }

  const perGram = (usdPerOz: number) => usdPerOz / OUNCE_GRAMS;
  const metal = (entry: GoldApiPrice): MetalQuote => {
    const perGramInr = entry.price / OUNCE_GRAMS;
    return {
      // `price` is INR per troy ounce, so the USD figure is the same quote
      // divided by the cross-rate — not per gram.
      usd_per_oz: entry.price / fx,
      inr_per_gram: perGramInr,
      inr_per_10g: perGramInr * 10,
      updated_at: new Date(entry.updatedAt).toISOString(),
      source: "gold_api - spot",
      live: true,
    };
  };

  return {
    provider: "gold_api",
    captured_at: capturedAt.toISOString(),
    fx,
    metals: { XAU: metal(gold), XAG: metal(silver) },
  };
}
