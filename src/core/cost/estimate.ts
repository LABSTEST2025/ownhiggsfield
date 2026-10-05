/**
 * The sole estimator (Story 2.3, AD-5): one module owns estimation math —
 * the selected catalog row's per-output price × the effective output count —
 * and every consumer (the chips' Generate button now, the Story 2.5 enqueue
 * transaction later) calls it, never re-derives the price. Pure math over the
 * already-synced `CatalogModelRow` present in client props: no provider call,
 * no network, so a chip change recomputes synchronously in well under 500 ms.
 *
 * P0 basis decision: `priceMicroUsd` is per output unit; ratio/duration do
 * NOT scale the estimate. The verbatim `rawPricing` stays on the synced rows
 * for Story 2.7's reconciliation — a future basis change is a one-module edit.
 *
 * No write path lives here either: the enqueue-time freeze (`estimated_cost`
 * / `priced_at` on the `generations` row) lands with Story 2.5's
 * same-transaction insert; this module only pins the `FrozenEstimate` DTO
 * that transaction will consume (the row does not exist before Story 2.5).
 */
import type { CatalogModelRow } from "../../ports/catalog.port";
import { microsFromUsd, microUsd, type MicroUsdInt } from "../shared/micro-usd";

/** Closed estimate result: priced with branded micros, or the unpriced tolerance. */
export type EstimateResult =
  | { kind: "priced"; micros: MicroUsdInt }
  | { kind: "unpriced" };

/**
 * The enqueue-time freeze contract (consumed by Story 2.5's launch
 * transaction — AD-5 sole-writer). Immutable once produced:
 * `estimatedCost` is never rewritten post-launch, `pricedAt` is the
 * freeze timestamp persisted alongside it.
 */
export interface FrozenEstimate {
  readonly estimatedCost: MicroUsdInt;
  readonly pricedAt: Date;
}

/**
 * Effective output count: a positive integer `n` (OpenRouter /images contract)
 * or `output_count` (WaveSpeed) multiplies the per-output price; anything else
 * (missing, non-integer, or < 1 — the schema validator bounds the chip but the
 * estimator never trusts its caller) falls back to a single output, never a
 * zero or negative estimate.
 */
function outputCount(params: Record<string, unknown>): number {
  const raw = params["n"] ?? params["output_count"];
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 1 ? raw : 1;
}

// ---------------------------------------------------------------------------
// Video pricing (Story 5.4, S2FR-3) — the closed `pricing_skus` matcher.
//
// Live-verified vocabulary (keyless GET /videos/models, 2026-10-05, 30/30
// models — consigned in sprint2-debug-learnings.md): the planning-time SKU
// name `pricing_skus.generate` does NOT exist on ANY live model. The real
// SKUs are family-specific with STRING values:
//  - `duration_seconds[_with_audio][_<res>]`-style — USD per second (the
//    LIVE order is audio-before-resolution: `duration_seconds_with_audio_720p`);
//  - `cents_per_second_output*` / `cents_per_video_output_second*` — cents
//    per second;
//  - out-of-scope families (`video_tokens*`, `cents_per_megapixel_second*`,
//    `reference_*`) are NEVER matched — they degrade to the closed `unpriced`
//    tolerance, never a fabricated price.
// Family priority, then suffix priority `_<audio>_<res>` → `_<audio>` →
// `_<res>` → plain; the resolution suffix is matched case-insensitively from
// the selected `resolution` param; the audio variant comes from the surface's
// `generate_audio` boolean. Money conversion rides the existing round-half-even
// micros edge (microsFromUsd) EXACTLY ONCE, at the end of the rate × duration
// product.
// ---------------------------------------------------------------------------

/** Closed, priority-ordered video SKU family vocabulary (live 2026-10-05). */
const VIDEO_SKU_FAMILIES = [
  "duration_seconds",
  "text_to_video_duration_seconds",
  "image_to_video_duration_seconds",
  "cents_per_second_output",
  "cents_per_video_output_second",
] as const;

/** Cents-denominated families convert to USD before the single micros edge. */
function isCentsFamily(family: string): boolean {
  return family.startsWith("cents_per_");
}

/**
 * Duration basis: `params.duration` under a positive-integer guard mirroring
 * the transport compose coercion (5.3's `coerceNumericParams` — the schema
 * seam stringifies the select, so "5" and 5 are both valid bases). Anything
 * else (missing, empty, non-numeric, non-integer, ≤ 0) is NO basis — unpriced,
 * never a fabricated duration.
 */
function videoDurationSeconds(params: Record<string, unknown>): number | null {
  const raw = params["duration"];
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const value = typeof raw === "number" ? raw : Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
}

/** SKU values are strings live (S2FR-3); parse to a finite non-negative rate. */
function skuRateOf(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * The single SKU pick over one family: exact key match, suffix priority
 * `_<audio>_<res>` (the live order) → `_<res>_with_audio` (opposing-order
 * tolerance) → `_<audio>` → `_<res>` → plain, resolution matched
 * case-insensitively. When `generate_audio` is false/absent, `_with_audio`
 * keys are never matched (their rate covers audio the model does not
 * generate). `reference_*` keys can never match: every candidate key starts
 * with a closed family name.
 */
function pickVideoSkuKey(
  keys: readonly string[],
  family: string,
  audio: boolean,
  resolution: string | null,
): string | null {
  const resKey = resolution !== null ? `${family}_${resolution}` : null;
  const candidates = audio
    ? [
        resKey !== null ? `${family}_with_audio_${resolution}` : null,
        resKey !== null ? `${family}_${resolution}_with_audio` : null,
        `${family}_with_audio`,
        resKey,
        family,
      ]
    : [resKey, family];
  for (const candidate of candidates) {
    if (candidate === null) continue;
    const lowered = candidate.toLowerCase();
    const hit = keys.find((key) => key.toLowerCase() === lowered);
    if (hit !== undefined) return hit;
  }
  return null;
}

/**
 * The SKU-matching leg only: `pricing_skus` rides VERBATIM inside the synced
 * `parameterSurface` to the client estimator AND every server launch
 * recompute — this matcher is the single derivation. No usable surface, no
 * usable SKU family, no duration basis, or an unusable rate → the closed
 * `unpriced` tolerance.
 */
function matchVideoSkuPrice(
  surface: Record<string, unknown>,
  params: Record<string, unknown>,
): EstimateResult {
  const pricingSkus =
    surface !== null &&
    surface["pricing_skus"] !== null &&
    typeof surface["pricing_skus"] === "object" &&
    !Array.isArray(surface["pricing_skus"])
      ? (surface["pricing_skus"] as Record<string, unknown>)
      : null;
  const duration = videoDurationSeconds(params);
  if (pricingSkus === null || duration === null) return { kind: "unpriced" };

  const audio = surface["generate_audio"] === true;
  const resolution =
    typeof params["resolution"] === "string" && params["resolution"] !== ""
      ? (params["resolution"] as string)
      : null;
  const keys = Object.keys(pricingSkus);
  for (const family of VIDEO_SKU_FAMILIES) {
    const key = pickVideoSkuKey(keys, family, audio, resolution);
    if (key === null) continue;
    const rate = skuRateOf(pricingSkus[key]);
    // A matched family with an unusable value is a contract break — the
    // closed tolerance keeps the button disabled, never a guessed price.
    if (rate === null) return { kind: "unpriced" };
    const usdPerSecond = isCentsFamily(family) ? rate / 100 : rate;
    try {
      // The ONE money edge: rate × duration converted to half-even micros once.
      return { kind: "priced", micros: microsFromUsd(usdPerSecond * duration) };
    } catch {
      return { kind: "unpriced" };
    }
  }
  return { kind: "unpriced" };
}

/**
 * Video estimate (S2FR-3): the closed SKU matcher over the verbatim surface
 * first; a video row the matcher cannot price falls back to its synced
 * `priceMicroUsd` when one exists (WaveSpeed syncs video rows with a price
 * and a null surface — the pre-5.4 per-output basis must survive).
 * « Prix indisponible » / launch refused in French only when NEITHER source
 * prices the row — never a fabricated price.
 */
function estimateVideoGeneration(
  model: CatalogModelRow,
  params: Record<string, unknown>,
): EstimateResult {
  if (
    model.parameterSurface !== null && typeof model.parameterSurface === "object"
  ) {
    const matched = matchVideoSkuPrice(model.parameterSurface as Record<string, unknown>, params);
    if (matched.kind === "priced") return matched;
  }
  if (model.priceMicroUsd !== null) {
    return { kind: "priced", micros: microUsd(model.priceMicroUsd * outputCount(params)) };
  }
  return { kind: "unpriced" };
}

export function estimateGeneration(
  model: CatalogModelRow,
  params: Record<string, unknown>,
): EstimateResult {
  // Video rows price from the verbatim `pricing_skus` when the surface
  // carries it (Story 5.4/S2FR-3); a video row WITHOUT a `pricing_skus`
  // surface falls back to its synced `priceMicroUsd` (WaveSpeed rows — see
  // estimateVideoGeneration). OpenRouter video rows keep `priceMicroUsd`
  // null (the sync defers their money to this matcher).
  if (model.modality === "video") return estimateVideoGeneration(model, params);
  if (model.priceMicroUsd === null) return { kind: "unpriced" };
  return { kind: "priced", micros: microUsd(model.priceMicroUsd * outputCount(params)) };
}
