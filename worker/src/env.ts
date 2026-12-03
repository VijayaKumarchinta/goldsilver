
export interface Env {
  // Database: D1Database only.
  // PostgreSQL is not supported in the deployed Worker; this type is sealed
  // so that db call sites cannot accidentally pass a Pool.
  DB: D1Database;

  // Secrets (wrangler secret put or environment)
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  ADMIN_TOKEN?: string;
  LLM_API_KEY?: string;

  // Vars (wrangler.toml or environment)
  UPDATE_INTERVAL_MINUTES?: string;
  CHART_SNAPSHOT_MINUTES?: string;
  /** @deprecated alias of MARKET_DATA_STALE_SECONDS; kept for older deploys. */
  FEED_STALE_SECONDS?: string;
  /** Feed is LIVE only while the source quote is at most this old. Default 180. */
  MARKET_DATA_STALE_SECONDS?: string;
  /** USD/INR is usable only while at most this old. Default 300. */
  FX_STALE_SECONDS?: string;
  /** Minimum change, in percent, before a scheduled update is sent. 0 = any. */
  MIN_PRICE_CHANGE_PERCENT?: string;
  /** Comma-separated New York holiday dates (YYYY-MM-DD), replacing the default list. */
  MARKET_HOLIDAYS?: string;

  /** Indian import duty applied to gold/silver spot, before GST. Default 15. */
  IMPORT_DUTY_GOLD_PERCENT?: string;
  IMPORT_DUTY_SILVER_PERCENT?: string;
  /** GST applied to the duty-paid value. Default 3. */
  GST_PERCENT?: string;
  SWEEP_LIMIT?: string;
  AI_MESSAGE_ENABLED?: string;
  LLM_PROVIDER?: string;
  LLM_MODEL?: string;
  LLM_BASE_URL?: string;
  LLM_TIMEOUT_SECONDS?: string;
  ALLOWED_ORIGIN?: string;

  // --- New configuration for features designed in README but not yet built ---

  /** Global send rate limit (messages/second). Default 25.
   *  Implemented as a token bucket in telegram/api.ts.
   *  When undefined or 0, rate limiting is disabled (legacy behaviour). */
  SEND_RATE_PER_SEC?: string;

  /** Daily question cap per user for /ask. Default 10.
   *  When undefined or 0, the cap is disabled. */
  ASK_DAILY_LIMIT?: string;

  /** Anomaly z-score threshold for alerts. Default 2.5.
   *  Already implemented in market/anomaly.ts; this exposes the env var. */
  ANOMALY_Z_THRESHOLD?: string;
}

export function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function flag(value: string | undefined): boolean {
  return ["1", "true", "yes"].includes((value ?? "").trim().toLowerCase());
}
