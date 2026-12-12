export interface Env {
  // Database: D1Database only.
  DB: D1Database;

  // Secrets (wrangler secret put or environment)
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  ADMIN_TOKEN?: string;

  // Vars (wrangler.toml or environment)
  /** @deprecated alias of MARKET_DATA_STALE_SECONDS; kept for older deploys. */
  FEED_STALE_SECONDS?: string;
  /** Feed is LIVE only while the source quote is at most this old. Default 180. */
  MARKET_DATA_STALE_SECONDS?: string;
  /** USD/INR is usable only while at most this old. Default 345600 (4 days), because the source publishes one reference rate per business day. */
  FX_STALE_SECONDS?: string;
  /** Comma-separated New York holiday dates (YYYY-MM-DD), replacing the default list. */
  MARKET_HOLIDAYS?: string;

  /** Indian import duty applied to gold/silver spot, before GST. Default 15. */
  IMPORT_DUTY_GOLD_PERCENT?: string;
  IMPORT_DUTY_SILVER_PERCENT?: string;
  /** GST applied to the duty-paid value. Default 3. */
  GST_PERCENT?: string;
  SWEEP_LIMIT?: string;
  ALLOWED_ORIGIN?: string;

  /** Percent move in 60 minutes that triggers an alerts-only message. Default 1. */
  ALERT_MOVE_PERCENT?: string;
  /** Scheduled price messages per chat per IST day. Default 15. */
  DAILY_MESSAGE_CAP?: string;

  // Phase 1: Durable Object that broadcasts the latest quote to live clients.
  LIVE_HUB?: DurableObjectNamespace;

  // Live streaming: direct API fetch configuration.
  /** Timeout for live stream API fetch, in milliseconds. Default 10000. */
  LIVE_STREAM_TIMEOUT_MS?: string;
  /** Maximum age of API quote before it's considered stale for live streaming. Default 60. */
  LIVE_STREAM_STALE_SECONDS?: string;
}

export function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
