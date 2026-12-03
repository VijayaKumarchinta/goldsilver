import { describe, expect, it } from "vitest";
import { verifyCommentary } from "../src/ai/verifier.js";
import { snapshot } from "./fixtures.js";

describe("verifyCommentary", () => {
  it("accepts commentary built from the snapshot figures", () => {
    const text =
      "Gold is at ₹10,851.33 per gram, or ₹1,08,513.28 per 10g, with USD/INR at 92.60.";
    expect(verifyCommentary(text, snapshot).passed).toBe(true);
  });

  it("rejects a number the snapshot never contained", () => {
    const text = "Gold jumped to ₹20,000.00 per gram today.";
    const verdict = verifyCommentary(text, snapshot);
    expect(verdict.passed).toBe(false);
    expect(verdict.error).toContain("20000.00");
  });

  it("tolerates display rounding inside two percent", () => {
    expect(verifyCommentary("Gold is around ₹10,900.00 per gram.", snapshot).passed).toBe(true);
  });

  it("passes text with no numbers at all", () => {
    expect(verifyCommentary("Prices were little changed this hour.", snapshot).passed).toBe(true);
  });
});
