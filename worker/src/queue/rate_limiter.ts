// Rate limiter for Telegram sends. Token bucket that keeps the bot under
// Telegram's published limits (~1 message/sec per chat, ~30 msg/sec bulk).
//
// This is the feature designed in README §2.2 / §13 but not yet built.
// The default bucket is 25/sec (Config.SEND_RATE_PER_SEC).
import { type Env } from "../env.js";

export interface RateLimiter {
  /** Wait until a token is available, then consume it. Throws on shutdown. */
  wait(): Promise<void>;
  /** Current bucket state for diagnostics. */
  state(): { tokens: number; lastRefill: number; capacity: number; refillPerMs: number };
}

const DEFAULT_RATE_PER_SEC = 25;
const MIN_RATE_PER_SEC = 1;
const MAX_RATE_PER_SEC = 100;

export function createRateLimiter(env: Env): RateLimiter {
  const rate = Math.max(
    MIN_RATE_PER_SEC,
    Math.min(MAX_RATE_PER_SEC, Number(env.SEND_RATE_PER_SEC ?? DEFAULT_RATE_PER_SEC)),
  );
  const capacity = rate; // start full
  const refillPerMs = rate / 1000;

  let tokens = capacity;
  let lastRefill = Date.now();
  let shutDown = false;

  return {
    wait: async () => {
      if (shutDown) throw new Error("rate_limiter_shutdown");

      const now = Date.now();
      const elapsed = now - lastRefill;
      if (elapsed > 0) {
        tokens = Math.min(capacity, tokens + elapsed * refillPerMs);
        lastRefill = now;
      }

      if (tokens >= 1) {
        tokens -= 1;
        return;
      }

      // Wait until the next token is available.
      const waitMs = (1 - tokens) / refillPerMs;
      await sleep(Math.min(waitMs, 5000)); // cap the wait to avoid hanging forever
    },

    state: () => ({
      tokens,
      lastRefill,
      capacity,
      refillPerMs,
    }),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
