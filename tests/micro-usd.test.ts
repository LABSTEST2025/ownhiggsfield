import { describe, expect, it } from "vitest";
import { formatUsd, microUsd, microsToUsd } from "../src/core/shared/micro-usd";

describe("MicroUsdInt", () => {
  it("round-trips micros to USD", () => {
    expect(microsToUsd(microUsd(1_250_000))).toBe(1.25);
  });

  it("formats French USD at the UI edge", () => {
    expect(formatUsd(microUsd(1_250_000))).toMatch(/1,25/);
  });

  it("rejects non-integer and negative amounts", () => {
    expect(() => microUsd(1.5)).toThrow(RangeError);
    expect(() => microUsd(-1)).toThrow(RangeError);
  });
});
