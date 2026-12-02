import { describe, expect, it, vi } from "vitest";
import { fetchQuote } from "../src/providers/gold.js";

const nowIso = () => new Date().toISOString();

function fakeFetch(payloads: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const symbol = url.includes("/XAU/") ? "XAU" : "XAG";
    return new Response(JSON.stringify(payloads[symbol]), { status: 200 });
  }) as unknown as typeof fetch;
}

const gold = { symbol: "XAU", price: 311000, exchangeRate: 92.2, updatedAt: nowIso() };
const silver = { symbol: "XAG", price: 3070, exchangeRate: 92.2, updatedAt: nowIso() };

describe("fetchQuote", () => {
  it("converts INR per troy ounce to per gram", async () => {
    const quote = await fetchQuote(fakeFetch({ XAU: gold, XAG: silver }));
    expect(quote.metals.XAU.inr_per_gram).toBeCloseTo(311000 / 31.1035, 4);
    expect(quote.metals.XAU.inr_per_10g).toBeCloseTo((311000 / 31.1035) * 10, 4);
    expect(quote.metals.XAG.inr_per_gram).toBeCloseTo(3070 / 31.1035, 4);
    expect(quote.fx).toBe(92.2);
    expect(quote.provider).toBe("gold_api");
  });

  it("derives USD per ounce from the same INR quote", async () => {
    const quote = await fetchQuote(fakeFetch({ XAU: gold, XAG: silver }));
    // The source quotes INR per troy ounce, so dividing by the cross-rate
    // gives USD per ounce directly. A per-gram figure here would be ~31x low.
    expect(quote.metals.XAU.usd_per_oz).toBeCloseTo(311000 / 92.2, 4);
  });

  it("rejects a stale reading", async () => {
    const stale = { ...gold, updatedAt: new Date(Date.now() - 600_000).toISOString() };
    await expect(fetchQuote(fakeFetch({ XAU: stale, XAG: silver }), 300)).rejects.toThrow(
      /gold_api_stale/,
    );
  });

  it("rejects a payload for the wrong symbol", async () => {
    await expect(
      fetchQuote(fakeFetch({ XAU: { ...gold, symbol: "XAG" }, XAG: silver })),
    ).rejects.toThrow("gold_api_unusable_payload");
  });

  it("rejects a non-numeric price", async () => {
    await expect(
      fetchQuote(fakeFetch({ XAU: { ...gold, price: "n/a" }, XAG: silver })),
    ).rejects.toThrow("gold_api_non_numeric_price");
  });

  it("surfaces an HTTP failure", async () => {
    const failing = vi.fn(async () => new Response("nope", { status: 502 })) as unknown as typeof fetch;
    await expect(fetchQuote(failing)).rejects.toThrow("gold_api_http_502");
  });
});
