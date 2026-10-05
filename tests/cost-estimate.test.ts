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

  it("tolerates an unpriced model (an image row without a synced price): closed unpriced result", () => {
    expect(estimateGeneration(UNPRICED_MODEL, { output_count: 3 })).toEqual({ kind: "unpriced" });
  });

  it("returns branded MicroUsdInt micros (integer micro-USD, money type end to end)", () => {
    const result = estimateGeneration(PRICED_MODEL, { output_count: 1 });
    expect(result.kind).toBe("priced");
    if (result.kind === "priced") expect(Number.isInteger(result.micros)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Story 5.4 (S2FR-3) — the video `pricing_skus` matcher: every I/O matrix row
// pinned over the live-verified family vocabulary (USD/s duration_seconds*,
// cents/s cents_per_*), suffix + audio + resolution resolution, and the
// closed `unpriced` tolerance (unknown family / no duration basis).
// ---------------------------------------------------------------------------

function videoModel(
  surface: Record<string, unknown>,
  overrides: Partial<CatalogModelRow> = {},
): CatalogModelRow {
  return {
    provider: "openrouter",
    providerModelId: "openrouter/veo-video-fixture",
    label: "Veo Video Fixture",
    modality: "video",
    priceMicroUsd: null,
    parameterSurface: surface,
    ...overrides,
  };
}

function videoMicros(surface: Record<string, unknown>, params: Record<string, unknown>): MicroUsdInt {
  const result = estimateGeneration(videoModel(surface), params);
  if (result.kind !== "priced") throw new Error("expected a priced video estimate");
  return result.micros;
}

describe("estimateGeneration — video pricing_skus matcher (Story 5.4, S2FR-3)", () => {
  it("duration family, resolution-suffixed SKU: 0,10 USD/s × 5 s → 500 000 micros (matrix row 1)", () => {
    expect(
      videoMicros(
        { generate_audio: false, pricing_skus: { duration_seconds_720p: "0.10", duration_seconds: "0.12" } },
        { duration: "5", resolution: "720p" },
      ),
    ).toEqual(microUsd(500_000));
  });

  it("no resolution-suffixed SKU → falls back to the plain SKU (matrix row 2)", () => {
    expect(
      videoMicros(
        { pricing_skus: { duration_seconds: "0.12" } },
        { duration: "8" },
      ),
    ).toEqual(microUsd(960_000));
  });

  it("audio variant: generate_audio true picks the with_audio SKU; false stays without (matrix row 3)", () => {
    const SKUS = {
      duration_seconds_with_audio_720p: "0.20",
      duration_seconds_with_audio: "0.18",
      duration_seconds_720p: "0.10",
      duration_seconds: "0.12",
    };
    expect(
      videoMicros(
        { generate_audio: true, pricing_skus: SKUS },
        { duration: "5", resolution: "720p" },
      ),
    ).toEqual(microUsd(1_000_000));
    // `_<audio>` (no res match — resolution absent from the params).
    expect(videoMicros({ generate_audio: true, pricing_skus: SKUS }, { duration: "5" })).toEqual(
      microUsd(900_000),
    );
    // generate_audio false → the with_audio keys are NEVER matched.
    expect(
      videoMicros(
        { generate_audio: false, pricing_skus: SKUS },
        { duration: "5", resolution: "720p" },
      ),
    ).toEqual(microUsd(500_000));
  });

  it("cents family: 3 ¢/s × 5 s = 0,15 USD in micros (matrix row 4)", () => {
    expect(
      videoMicros(
        { pricing_skus: { cents_per_second_output: "3" } },
        { duration: 5 },
      ),
    ).toEqual(microUsd(150_000));
  });

  it("family priority: duration_seconds beats text_to_video beats image_to_video beats cents families", () => {
    expect(
      videoMicros(
        {
          pricing_skus: {
            duration_seconds: "0.10",
            text_to_video_duration_seconds: "0.20",
            image_to_video_duration_seconds: "0.30",
            cents_per_second_output: "99",
            cents_per_video_output_second: "99",
          },
        },
        { duration: "5" },
      ),
    ).toEqual(microUsd(500_000));
    expect(
      videoMicros(
        {
          pricing_skus: {
            image_to_video_duration_seconds: "0.30",
            cents_per_second_output: "99",
            cents_per_video_output_second: "99",
          },
        },
        { duration: "5" },
      ),
    ).toEqual(microUsd(1_500_000));
    expect(
      videoMicros(
        {
          pricing_skus: {
            cents_per_second_output: "3",
            cents_per_video_output_second: "9",
          },
        },
        { duration: "5" },
      ),
    ).toEqual(microUsd(150_000));
  });

  it("resolution suffix matches case-insensitively (720P param, 720p key)", () => {
    expect(
      videoMicros(
        { pricing_skus: { duration_seconds_720p: "0.10", duration_seconds: "0.12" } },
        { duration: "5", resolution: "720P" },
      ),
    ).toEqual(microUsd(500_000));
  });

  it("unknown family (video_tokens, cents_per_megapixel_second, per-video-second docs style) → closed unpriced (matrix row 5)", () => {
    for (const skus of [
      { video_tokens: "1000" },
      { cents_per_megapixel_second: "3" },
      { "per-video-second": "0.10" },
      { reference_image_duration_seconds: "0.10" },
    ]) {
      expect(estimateGeneration(videoModel({ pricing_skus: skus }), { duration: "5" })).toEqual({
        kind: "unpriced",
      });
    }
  });

  it("missing / non-numeric / non-positive duration → unpriced, never a fabricated basis (matrix row 6)", () => {
    const SURFACE = { pricing_skus: { duration_seconds: "0.12" } };
    for (const params of [{}, { duration: "abc" }, { duration: "4.5" }, { duration: "0" }, { duration: "-2" }, { duration: null }, { duration: true }]) {
      expect(estimateGeneration(videoModel(SURFACE), params)).toEqual({ kind: "unpriced" });
    }
  });

  it("no surface, no pricing_skus object, or an unusable matched rate → unpriced", () => {
    expect(estimateGeneration(videoModel({}), { duration: "5" })).toEqual({ kind: "unpriced" });
    expect(estimateGeneration(videoModel({ pricing_skus: "0.10" }), { duration: "5" })).toEqual({ kind: "unpriced" });
    // A matched family whose value is not a usable number: closed tolerance.
    expect(
      estimateGeneration(videoModel({ pricing_skus: { duration_seconds: "free" } }), { duration: "5" }),
    ).toEqual({ kind: "unpriced" });
  });

  it("generate_audio absent → plain SKUs matched, `_with_audio` keys never used", () => {
    expect(
      videoMicros(
        { pricing_skus: { duration_seconds: "0.12", duration_seconds_with_audio: "0.18" } },
        { duration: "5" },
      ),
    ).toEqual(microUsd(600_000));
  });

  it("res-then-audio key shape (opposing order) matched when audio-first keys are absent", () => {
    // The live order is audio-before-res; this pin covers the opposing-order
    // tolerance (`duration_seconds_720p_with_audio`) so a differently-ordered
    // catalog still prices the with-audio rate, never the plain one.
    expect(
      videoMicros(
        { generate_audio: true, pricing_skus: { duration_seconds_720p_with_audio: "0.20", duration_seconds_720p: "0.10" } },
        { duration: "5", resolution: "720p" },
      ),
    ).toEqual(microUsd(1_000_000));
  });

  it("video row WITHOUT a pricing_skus surface falls back to its synced priceMicroUsd (WaveSpeed regression pin)", () => {
    // WaveSpeed syncs video rows with a price and a null surface — the
    // pre-5.4 per-output basis must survive the SKU-matcher reroute.
    const row = videoModel({}, { parameterSurface: null, priceMicroUsd: microUsd(500_000) });
    expect(estimateGeneration(row, { output_count: 2 })).toEqual({ kind: "priced", micros: microUsd(1_000_000) });
    // And an OpenRouter-shaped row with a surface but an unmatched family
    // still falls back to the price column when it carries one.
    const row2 = videoModel(
      { pricing_skus: { video_tokens: "1000" } },
      { priceMicroUsd: microUsd(250_000) },
    );
    expect(estimateGeneration(row2, { duration: "5" })).toEqual({ kind: "priced", micros: microUsd(250_000) });
    // Neither source → the closed unpriced tolerance, unchanged.
    expect(estimateGeneration(videoModel({}, { parameterSurface: null }), { duration: "5" })).toEqual({
      kind: "unpriced",
    });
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