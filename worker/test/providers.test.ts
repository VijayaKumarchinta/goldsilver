import { describe, expect, it, vi } from "vitest";
import { fetchQuote } from "../src/providers/gold.js";

const nowIso = () => new Date().toISOString();

function fakeFetch(goldData: object, silverData: object, usdInrData?: object) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/silver/latest")) {
      return new Response(JSON.stringify(silverData), { status: 200 });
    }
    if (url.includes("ibja-api.vercel.app/latest")) {
      return new Response(JSON.stringify(goldData), { status: 200 });
    }
    if (url.includes("gold-api.com")) {
      return new Response(JSON.stringify(usdInrData ?? { price: 337000, exchangeRate: 92.2, updatedAt: nowIso() }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
}

const ibjaGold = {
  date: "2026-12-02",
  lblGold999_AM: "123996",
  lblGold999_PM: "124933",
  lblGold995_AM: "123500",
  lblGold995_PM: "124433",
  lblGold916_AM: "113580",
  lblGold916_PM: "114439",
  lblGold750_AM: "92997",
  lblGold750_PM: "93700",
  lblGold585_AM: "72538",
  lblGold585_PM: "73086",
};

const ibjaSilver = {
  date: "2026-12-02",
  lblSilver999_AM: "150271",
  lblSilver999_PM: "152062",
};

describe("fetchQuote (IBJA-API)", () => {
  it("returns IBJA rates per 10 grams for gold and silver", async () => {
    const quote = await fetchQuote(fakeFetch(ibjaGold, ibjaSilver));
    // Gold 999 PM rate is 124933 per 10g
    expect(quote.metals.XAU.inr_per_10g).toBe(124933);
    expect(quote.metals.XAU.inr_per_gram).toBeCloseTo(12493.3, 1);
    // Silver 999 PM is 152062 per kg, so 1520.62 per 10g
    expect(quote.metals.XAG.inr_per_10g).toBeCloseTo(1520.62, 2);
    expect(quote.metals.XAG.inr_per_gram).toBeCloseTo(152.062, 2);
    expect(quote.provider).toBe("IBJA");
    expect(quote.metals.XAU.source).toBe("IBJA");
    expect(quote.metals.XAG.source).toBe("IBJA");
  });

  it("derives USD per ounce from INR rates and USD/INR", async () => {
    const quote = await fetchQuote(fakeFetch(ibjaGold, ibjaSilver, { price: 337000, exchangeRate: 92.2 }));
    // Gold: 124933 per 10g = 12493.3 per g, * 31.1035 / 92.2
    const expectedUsdPerOz = (124933 / 10) * 31.1035 / 92.2;
    expect(quote.metals.XAU.usd_per_oz).toBeCloseTo(expectedUsdPerOz, 2);
    // Verify USD/INR is correctly used
    expect(quote.fx).toBe(92.2);
  });

  it("uses PM rate for gold when available", async () => {
    const quote = await fetchQuote(fakeFetch(ibjaGold, ibjaSilver));
    // PM rate (124933) should be used, not AM rate (123996)
    expect(quote.metals.XAU.inr_per_10g).toBe(124933);
  });

  it("rejects when IBJA gold response is missing date", async () => {
    const badData = { ...ibjaGold, date: "" };
    await expect(fetchQuote(fakeFetch(badData, ibjaSilver))).rejects.toThrow("ibja_missing_date");
  });

  it("rejects when IBJA gold response is missing gold rates", async () => {
    const badData = { ...ibjaGold, lblGold999_AM: "", lblGold999_PM: "" };
    await expect(fetchQuote(fakeFetch(badData, ibjaSilver))).rejects.toThrow("ibja_missing_gold_rates");
  });

  it("rejects when IBJA silver response is missing rates", async () => {
    const badData = { ...ibjaSilver, lblSilver999_AM: "", lblSilver999_PM: "" };
    await expect(fetchQuote(fakeFetch(ibjaGold, badData))).rejects.toThrow("ibja_silver_missing_rates");
  });

  it("surfaces an HTTP failure from IBJA gold", async () => {
    const failing = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/silver/latest")) {
        return new Response(JSON.stringify(ibjaSilver), { status: 200 });
      }
      return new Response("nope", { status: 502 });
    }) as unknown as typeof fetch;
    await expect(fetchQuote(failing)).rejects.toThrow("ibja_gold_http_502");
  });

  it("surfaces an HTTP failure from IBJA silver", async () => {
    const failing = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/silver/latest")) {
        return new Response("nope", { status: 502 });
      }
      if (url.includes("ibja-api.vercel.app/latest")) {
        return new Response(JSON.stringify(ibjaGold), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;
    await expect(fetchQuote(failing)).rejects.toThrow("ibja_silver_http_502");
  });

  it("falls back to default USD/INR when gold-api.com fails", async () => {
    const failingFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("ibja-api.vercel.app/latest")) {
        return new Response(JSON.stringify(ibjaGold), { status: 200 });
      }
      if (url.includes("/silver/latest")) {
        return new Response(JSON.stringify(ibjaSilver), { status: 200 });
      }
      if (url.includes("gold-api.com")) {
        return new Response("error", { status: 502 });
      }
      return new Response("not found", { status: 404 });
    }) as unknown as typeof fetch;
    const quote = await fetchQuote(failingFetch);
    // Should use fallback 92.97
    expect(quote.fx).toBe(92.97);
  });
});
