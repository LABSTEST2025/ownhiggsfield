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
import { microUsd, type MicroUsdInt } from "../shared/micro-usd";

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

export function estimateGeneration(
  model: CatalogModelRow,
  params: Record<string, unknown>,
): EstimateResult {
  if (model.priceMicroUsd === null) return { kind: "unpriced" };
  return { kind: "priced", micros: microUsd(model.priceMicroUsd * outputCount(params)) };
}