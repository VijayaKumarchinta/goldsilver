import { describe, expect, it, vi } from "vitest";
import { fetchQuote } from "../src/providers/gold.js";

const now = new Date("2026-12-03T04:02:46Z");
const updatedAt = "2026-12-03T04:02:46Z";

const xau = { symbol: "XAU", price: 3644.86, updatedAt };
const xag = { symbol: "XAG", price: 43.23, updatedAt };
const fx = { symbol: "XAU", price: 341986.99, exchangeRate: 92.6, updatedAt };

function fakeFetch(
  overrides: { xau?: object | (() => Response); xag?: object; fx?: object } = {},
) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const pick = (value: object | (() => Response) | undefined, fallback: object) => {
      if (typeof value === "function") return value();
      return new Response(JSON.stringify(value ?? fallback), { status: 200 });
    };
    if (url.endsWith("/price/XAU")) return pick(overrides.xau, xau);
    if (url.endsWith("/price/XAG")) return pick(overrides.xag, xag);
    if (url.endsWith("/price/XAU/INR")) return pick(overrides.fx, fx);
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
}

describe("fetchQuote (gold-api.com)", () => {
  it("converts international spot to INR per gram and per 10g", async () => {
    const quote = await fetchQuote(fakeFetch() as typeof fetch, 180, 300, 10_000, now);

    expect(quote.provider).toBe("gold-api.com");
    expect(quote.metals.XAU.usd_per_oz).toBeCloseTo(3644.86, 2);
    expect(quote.metals.XAG.usd_per_oz).toBeCloseTo(43.23, 2);
    expect(quote.metals.XAU.inr_per_gram).toBe(10851.33);
    expect(quote.metals.XAU.inr_per_10g).toBe(108513.28);
    expect(quote.metals.XAG.inr_per_gram).toBe(128.7);
    // Decimal arithmetic: 128.702589... per gram -> 1287.03 per 10g.
    expect(quote.metals.XAG.inr_per_10g).toBe(1287.03);
    expect(quote.fx).toBe(92.6);
    expect(quote.fx_provider).toBe("gold-api.com");
    expect(quote.metals.XAU.source).toBe("gold-api.com");
  });

  it("keeps source observation and retrieval times separate", async () => {
    const quote = await fetchQuote(fakeFetch() as typeof fetch, 180, 300, 10_000, now);
    expect(quote.metals.XAU.updated_at).toBe("2026-12-03T04:02:46.000Z");
    expect(quote.metals.XAU.retrieved_at).toBe("2026-12-03T04:02:46.000Z");
    expect(quote.captured_at).toBe("2026-12-03T04:02:46.000Z");
    expect(quote.fx_observed_at).toBe("2026-12-03T04:02:46.000Z");
  });

  it("rejects a non-positive or non-numeric price", async () => {
    await expect(
      fetchQuote(fakeFetch({ xau: { ...xau, price: 0 } }) as typeof fetch, 180, 300, 10_000, now),
    ).rejects.toThrow("gold_api_invalid_price");
    await expect(
      fetchQuote(fakeFetch({ xag: { ...xag, price: "43.23" } }) as typeof fetch, 180, 300, 10_000, now),
    ).rejects.toThrow("gold_api_invalid_price");
  });

  it("rejects an unparseable or future timestamp", async () => {
    await expect(
      fetchQuote(fakeFetch({ xau: { ...xau, updatedAt: "not-a-date" } }) as typeof fetch, 180, 300, 10_000, now),
    ).rejects.toThrow("gold_api_invalid_timestamp");
    await expect(
      fetchQuote(fakeFetch({ xau: { ...xau, updatedAt: "2026-12-03T05:00:00Z" } }) as typeof fetch, 180, 300, 10_000, now),
    ).rejects.toThrow("gold_api_future_timestamp");
  });

  it("rejects a 200 response whose quote is too old to be live", async () => {
    await expect(
      fetchQuote(
        fakeFetch({ xau: { ...xau, updatedAt: "2026-12-03T03:50:00Z" } }) as typeof fetch,
        180,
        300,
        10_000,
        now,
      ),
    ).rejects.toThrow(/gold_api_xau_stale_\d+s/);
  });

  it("refuses to publish INR values on a stale FX rate", async () => {
    await expect(
      fetchQuote(
        fakeFetch({ fx: { ...fx, updatedAt: "2026-12-03T03:50:00Z" } }) as typeof fetch,
        180,
        300,
        10_000,
        now,
      ),
    ).rejects.toThrow(/gold_api_fx_stale_\d+s/);
  });

  it("surfaces an HTTP failure instead of guessing a price", async () => {
    const failing = fakeFetch({
      xag: () => new Response("upstream error", { status: 502 }),
    });
    await expect(
      fetchQuote(failing as typeof fetch, 180, 300, 10_000, now),
    ).rejects.toThrow("gold_api_http_502");
  });

  it("times out a hanging request", async () => {
    const hanging = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
          });
        }),
    ) as unknown as typeof fetch;

    await expect(fetchQuote(hanging, 180, 300, 20, now)).rejects.toThrow("gold_api_timeout");
  });

  it("recovers on the next successful read", async () => {
    let failing = true;
    const flaky = fakeFetch({
      xau: () =>
        failing
          ? new Response("boom", { status: 500 })
          : new Response(JSON.stringify(xau), { status: 200 }),
    }) as typeof fetch;

    await expect(fetchQuote(flaky, 180, 300, 10_000, now)).rejects.toThrow("gold_api_http_500");
    failing = false;
    const quote = await fetchQuote(flaky, 180, 300, 10_000, now);
    expect(quote.metals.XAU.inr_per_gram).toBe(10851.33);
  });
});
