import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchQuote } from "../src/providers/gold.js";

const now = new Date("2026-12-03T04:02:46Z");
const updatedAt = "2026-12-03T04:02:46Z";

const xau = { symbol: "XAU", price: 3644.86, updatedAt };
const xag = { symbol: "XAG", price: 43.23, updatedAt };
// The Rates API format: { success: true, base: "USD", rates: { INR: number } }.
// The exchange day arrives as a bare date in a response header, not in the body.
const fx = { success: true, base: "USD", rates: { INR: 92.6 } };
const fxDate = "2026-12-03";

function fakeFetch(
  overrides: { xau?: object | (() => Response); xag?: object; fx?: object; fxHeaders?: Record<string, string | null> } = {},
) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const pick = (value: object | (() => Response) | undefined, fallback: object) => {
      if (typeof value === "function") return value();
      return new Response(JSON.stringify(value ?? fallback), { status: 200 });
    };
    if (url.endsWith("/price/XAU")) return pick(overrides.xau, xau);
    if (url.endsWith("/price/XAG")) return pick(overrides.xag, xag);
    // The Rates API returns { success: true, base: "USD", rates: { INR: number } }
    // and a bare exchange-rate date, e.g. { date: "2026-12-03", ... }.
    if (url.includes("theratesapi.com")) {
      const fxHeaders = overrides.fxHeaders ?? { date: null, "x-exchange-rate-date": fxDate };
      const headerEntries: Array<[string, string]> = [];
      for (const [key, value] of Object.entries(fxHeaders)) {
        if (value !== null) headerEntries.push([key, value]);
      }
      return new Response(JSON.stringify(overrides.fx ?? fx), {
        status: 200,
        headers: new Headers(headerEntries),
      });
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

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
    // The exchange date is today, so the rate was observed on retrieval; the
    // published observation time is capped at now, never in the future.
    expect(quote.fx_observed_at).toBe("2026-12-03T04:02:46.000Z");
  });

  it("keeps source observation and retrieval times separate", async () => {
    const quote = await fetchQuote(fakeFetch() as typeof fetch, 180, 300, 10_000, now);
    expect(quote.metals.XAU.updated_at).toBe("2026-12-03T04:02:46.000Z");
    expect(quote.metals.XAU.retrieved_at).toBe("2026-12-03T04:02:46.000Z");
    expect(quote.captured_at).toBe("2026-12-03T04:02:46.000Z");
    // The FX date is today, so its observation time is the retrieval time.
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

  it("rejects a 200 FX response whose rate is too old to be live", async () => {
    await expect(
      fetchQuote(
        fakeFetch({
          fx: { success: true, base: "USD", rates: { INR: 92.6 } },
          fxHeaders: { date: null, "x-exchange-rate-date": "2026-12-02" },
        }) as typeof fetch,
        180,
        300,
        10_000,
        now,
      ),
    ).rejects.toThrow(/gold_api_fx_stale_\d+s/);
  });

  it("refuses to publish INR values on a stale FX rate", async () => {
    const staleNow = new Date("2026-12-03T04:02:46Z");
    const staleFxDate = "2026-12-01";
    const staleFx = { success: true, base: "USD", rates: { INR: 92.6 } };
    const staleHeaders = { date: null, "x-exchange-rate-date": staleFxDate };

    await expect(
      fetchQuote(
        fakeFetch({ fx: staleFx, fxHeaders: staleHeaders }) as typeof fetch,
        180,
        300,
        10_000,
        staleNow,
      ),
    ).rejects.toThrow(/gold_api_fx_stale/);
  });

  it("uses the exchange-rate date header for the FX observation time", async () => {
    const exchangeNow = new Date("2026-12-03T04:02:46Z");
    const fxHeaders = { date: null, "x-exchange-rate-date": "2026-12-03" };

    const quote = await fetchQuote(
      fakeFetch({ fxHeaders }) as typeof fetch,
      180,
      300,
      10_000,
      exchangeNow,
    );

    // Today's exchange date cannot be observed in the future.
    expect(new Date(quote.fx_observed_at).toISOString()).toBe("2026-12-03T04:02:46.000Z");
  });

  it("treats a past exchange date as the end of that day, not the start", async () => {
    const daySeconds = 24 * 60 * 60;
    const quote = await fetchQuote(
      fakeFetch({ fxHeaders: { date: null, "x-exchange-rate-date": "2026-12-02" } }) as typeof fetch,
      180,
      daySeconds,
      10_000,
      now,
    );

    expect(quote.fx_observed_at).toBe("2026-12-03T00:00:00.000Z");
  });

  it("uses a recent response date header as the FX observation time", async () => {
    const now = new Date("2026-12-03T04:02:46Z");
    const fxHeaders = { date: "Wed, 03 Dec 2026 04:02:00 GMT", "x-exchange-rate-date": null };

    const quote = await fetchQuote(
      fakeFetch({ fxHeaders }) as typeof fetch,
      180,
      300,
      10_000,
      now,
    );

    expect(new Date(quote.fx_observed_at).toISOString()).toBe("2026-12-03T04:02:00.000Z");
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

  it("surfaces an FX HTTP failure instead of guessing a rate", async () => {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/price/XAU")) return new Response(JSON.stringify(xau), { status: 200 });
      if (url.endsWith("/price/XAG")) return new Response(JSON.stringify(xag), { status: 200 });
      if (url.includes("theratesapi.com")) {
        return new Response("service unavailable", { status: 502 });
      }
      return new Response("not found", { status: 404 });
    });
    await expect(
      fetchQuote(fetch, 180, 300, 10_000, now),
    ).rejects.toThrow("gold_api_http_502");
  });
});
