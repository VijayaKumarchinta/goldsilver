import { describe, expect, it } from "vitest";
import { purityRows } from "../src/market/purity.js";

describe("purityRows", () => {
  it("derives 24K, 22K and 18K from the 24K rate", () => {
    const rows = purityRows(82000, 980);

    expect(rows.map((row) => row.label)).toEqual([
      "Gold 24K",
      "Gold 22K",
      "Gold 18K",
      "Silver 999",
    ]);
    expect(rows[0]).toMatchObject({ per_gram: "8200.00", per_lot: "82000.00", unit: "/10 g" });
    expect(rows[1].per_lot).toBe("75112.00");
    expect(rows[2].per_lot).toBe("61500.00");
    expect(rows[3].per_lot).toBe("980.00");
  });

  it("rounds to two decimals without floating point noise", () => {
    const rows = purityRows(1999.25, 98.4);
    expect(rows[0].per_lot).toBe("1999.25");
    expect(rows[0].per_gram).toBe("199.93");
  });
});
