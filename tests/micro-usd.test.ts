import { describe, expect, it } from "vitest";
import { formatUsd, microUsd, microsToUsd } from "../src/core/shared/micro-usd";

describe("MicroUsdInt", () => {
  it("round-trips micros to USD", () => {
    expect(microsToUsd(microUsd(1_250_000))).toBe(1.25);
  });

  it("formats French USD at the UI edge", () => {
    expect(formatUsd(microUsd(1_250_000))).toMatch(/1,25/);
  });

  it("formats with the narrow symbol (Story 1.4 golden format)", () => {
    // fr-FR separates the amount from the symbol with a no-break space
    // (U+00A0 / U+202F depending on ICU) — normalize for the assertion.
    expect(formatUsd(microUsd(12_400_000)).replace(/\s/g, " ")).toBe("12,40 $");
  });

  it("keeps two decimals for cent amounts, adds a third for sub-cent micros (Story 2.3 golden « 0,019 $ »)", () => {
    expect(formatUsd(microUsd(950_000)).replace(/\s/g, " ")).toBe("0,95 $");
    expect(formatUsd(microUsd(19_000)).replace(/\s/g, " ")).toBe("0,019 $");
  });

  it("drops the « ,00 » tail on whole amounts (Story 2.3 golden shortfall « 4 $ »)", () => {
    expect(formatUsd(microUsd(4_000_000)).replace(/\s/g, " ")).toBe("4 $");
  });

  it("rejects non-integer and negative amounts", () => {
    expect(() => microUsd(1.5)).toThrow(RangeError);
    expect(() => microUsd(-1)).toThrow(RangeError);
  });
});
