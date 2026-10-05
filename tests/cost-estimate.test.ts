/**
 * Story 2.3 — the sole estimator (AD-5): pure matrix over
 * `estimateGeneration` (per-output price × integer output_count, missing/
 * non-integer count = 1, ratio/duration never scale, unpriced tolerance) and
 * the pinned immutable `FrozenEstimate` DTO Story 2.5's enqueue transaction
 * will consume. Plus the grep pin: no UI module re-derives a price —
 * estimation math lives only in src/core/cost/estimate.ts.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { estimateGeneration, type FrozenEstimate } from "../src/core/cost/estimate";
import { microUsd, type MicroUsdInt } from "../src/core/shared/micro-usd";
import type { CatalogModelRow } from "../src/ports/catalog.port";

const PRICED_MODEL: CatalogModelRow = {
  provider: "openrouter",
  providerModelId: "openrouter/z-image-fixture",
  label: "Z-Image Fixture",
  modality: "image",
  priceMicroUsd: microUsd(10_000),
  parameterSurface: null,
};

const UNPRICED_MODEL: CatalogModelRow = { ...PRICED_MODEL, priceMicroUsd: null };

function microsOf(result: ReturnType<typeof estimateGeneration>): MicroUsdInt {
  if (result.kind !== "priced") throw new Error("expected a priced estimate");
  return result.micros;
}

describe("estimateGeneration (Story 2.3 — the AD-5 sole estimator)", () => {
  it("multiplies the per-output price by a positive integer output_count", () => {
    expect(estimateGeneration(PRICED_MODEL, { ratio: "1:1", output_count: 3 })).toEqual({
      kind: "priced",
      micros: microUsd(30_000),
    });
  });

  it("reads the OpenRouter n field first (documented /images contract), output_count as the WaveSpeed fallback", () => {
    expect(estimateGeneration(PRICED_MODEL, { aspect_ratio: "1:1", n: 2 })).toEqual({
      kind: "priced",
      micros: microUsd(20_000),
    });
  });

  it("falls back to a single output when output_count is missing", () => {
    expect(estimateGeneration(PRICED_MODEL, { ratio: "1:1" })).toEqual({
      kind: "priced",
      micros: microUsd(10_000),
    });
    expect(estimateGeneration(PRICED_MODEL, {})).toEqual({
      kind: "priced",
      micros: microUsd(10_000),
    });
  });

  it("falls back to a single output for non-integer and out-of-range counts", () => {
    // Non-integer (the chips convert number chips to real Numbers; the
    // estimator never trusts its caller — spec: non-integer count = 1).
    expect(microsOf(estimateGeneration(PRICED_MODEL, { output_count: 2.5 }))).toEqual(microUsd(10_000));
    // A string count is not an integer count (no silent coercion).
    expect(microsOf(estimateGeneration(PRICED_MODEL, { output_count: "3" }))).toEqual(microUsd(10_000));
    // Zero/negative counts would produce a zero/negative estimate — never:
    // they fall back to one output like any other invalid count.
    expect(microsOf(estimateGeneration(PRICED_MODEL, { output_count: 0 }))).toEqual(microUsd(10_000));
    expect(microsOf(estimateGeneration(PRICED_MODEL, { output_count: -2 }))).toEqual(microUsd(10_000));
  });

  it("ratio and duration do NOT scale the P0 estimate (per-output basis)", () => {
    const base = microsOf(estimateGeneration(PRICED_MODEL, { output_count: 2 }));
    for (const params of [
      { ratio: "16:9", output_count: 2 },
      { ratio: "21:9", duration: "10", output_count: 2 },
      { duration: "5", output_count: 2 },
    ]) {
      expect(microsOf(estimateGeneration(PRICED_MODEL, params))).toEqual(base);
    }
  });

  it("tolerates an unpriced model (video rows today): closed unpriced result", () => {
    expect(estimateGeneration(UNPRICED_MODEL, { output_count: 3 })).toEqual({ kind: "unpriced" });
  });

  it("returns branded MicroUsdInt micros (integer micro-USD, money type end to end)", () => {
    const result = estimateGeneration(PRICED_MODEL, { output_count: 1 });
    expect(result.kind).toBe("priced");
    if (result.kind === "priced") expect(Number.isInteger(result.micros)).toBe(true);
  });
});

describe("FrozenEstimate (the enqueue-time freeze contract, consumed by Story 2.5)", () => {
  it("pins exactly the two immutable fields: estimatedCost + pricedAt", () => {
    const frozen: FrozenEstimate = { estimatedCost: microUsd(19_000), pricedAt: new Date(0) };
    expect(Object.keys(frozen).sort()).toEqual(["estimatedCost", "pricedAt"]);
    expect(frozen.estimatedCost).toBe(microUsd(19_000) as number);
    expect(frozen.pricedAt).toEqual(new Date(0));
    // The readonly modifiers are compile-time (typecheck enforces them);
    // the shape pin here is the runtime half of the contract.
  });
});

describe("AD-5 grep pin: no module outside core/cost re-derives a price", () => {
  it("src/app, src/components and src/core (except the estimator's home) never touch priceMicroUsd", () => {
    const violations: string[] = [];
    // src/core/cost is the sole-writer module's own home; src/ports is the
    // type-definition site — both legitimately mention `priceMicroUsd`.
    const COST_DIR = resolve(process.cwd(), "src/core/cost");
    function walk(dir: string): void {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          if (full === COST_DIR) continue;
          walk(full);
        } else if (/\.(ts|tsx)$/.test(entry) && readFileSync(full, "utf8").includes("priceMicroUsd")) {
          violations.push(full);
        }
      }
    }
    walk(resolve(process.cwd(), "src/app"));
    walk(resolve(process.cwd(), "src/components"));
    walk(resolve(process.cwd(), "src/core"));
    expect(violations).toEqual([]);
  });
});