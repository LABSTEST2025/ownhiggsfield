/**
 * Catalog port (Story 2.2) — the single definition of the synced-catalog
 * vocabulary. Defined BEFORE any adapter/implementation code (AD-2 discipline,
 * same file-first practice as Story 2.1's ProviderPort).
 *
 * Two concerns, one file:
 *  - `CatalogSource` (adapter-side): `fetchCatalog` pulls a provider's model
 *    catalog over its public/keyed API and returns a neutral snapshot. It is
 *    deliberately NOT a `ProviderPort` method — Story 2.1 fixed the v1 port
 *    shape ("extend, don't re-shape"); catalog/pricing fetch is a system-job
 *    concern, reached through the `ProviderModule` registry value instead.
 *  - `CatalogStore` (persistence-side): the idempotent, additive-safe write
 *    path (upsert by (provider, providerModelId), soft-deactivate absent
 *    models, NEVER delete) plus the core read paths (active models, staleness).
 *
 * AD-10: catalog rows carry DISPLAY metadata (label, modality, price) plus the
 * VERBATIM per-model parameter surface (`parameterSurface`, Story 5.1) —
 * stored as the provider returned it, never interpreted or validated here.
 * The adapter-exported `ParameterSchema` (also pinned here) stays the single
 * validation authority until Story 5.2 switches the source to the stored
 * surface; the generic core validator (src/core/providers/validate.ts) runs
 * over schema DATA.
 */
import type { MicroUsdInt } from "../core/shared/micro-usd";

/** Closed modality of a synced catalog row (video arrives with Story 2.5). */
export type CatalogModality = "image" | "video";

/**
 * One model as fetched from a provider API. `priceMicroUsd` was converted
 * from the provider USD float EXACTLY ONCE at the adapter edge (round
 * half-even via `microsFromUsd`); `rawPricing` retains the verbatim provider
 * pricing payload alongside for Story 2.3's estimator/reconciliation.
 */
export interface SyncedModel {
  /** Provider-side model path/id ("openrouter/…", "wavespeed-ai/…"). */
  providerModelId: string;
  /** Human label (provider name when exposed, else the id). */
  label: string;
  modality: CatalogModality;
  /** null when the provider payload carries no usable price. */
  priceMicroUsd: MicroUsdInt | null;
  /** Verbatim provider pricing payload (never re-parsed for money decisions). */
  rawPricing: unknown;
  /**
   * Verbatim per-model provider parameter surface (Story 5.1): exactly the
   * payload the discovery endpoint exposed (`supported_parameters` enums/
   * ranges for images; `supported_aspect_ratios`/`supported_durations`/
   * `supported_resolutions`/`supported_frame_images`/… for videos). No
   * interpretation, no renaming, no validation here — Story 5.2 owns
   * consuming it. null when the endpoint exposes none.
   */
  parameterSurface: unknown;
}

/** One provider's catalog as of a fetch (the adapter's `fetchCatalog` output). */
export interface ProviderCatalogSnapshot {
  provider: string;
  models: SyncedModel[];
  /**
   * The modalities this snapshot actually covers (Story 5.1, NFR-1): only the
   * endpoints that succeeded AND contributed models. A modality absent from
   * this list had a failed (or empty-but-valid) endpoint — its rows must keep
   * their previous state, including `is_active` (drives the store's scoped
   * soft-deactivation).
   */
  modalities: readonly CatalogModality[];
  /** When the fetch completed (the store bumps `providers.synced_at` with it). */
  fetchedAt: Date;
}

/** Adapter-side fetch contract. `key` is null for keyless (public) endpoints. */
export type CatalogSource = {
  fetchCatalog(key: string | null): Promise<ProviderCatalogSnapshot>;
};

/**
 * One active catalog row as read by core consumers (the Créer surface).
 * Display metadata only — no schema, no validation authority (AD-10).
 */
export interface CatalogModelRow {
  provider: string;
  providerModelId: string;
  label: string;
  modality: CatalogModality;
  priceMicroUsd: MicroUsdInt | null;
}

/**
 * Catalog persistence port. Write path contract: `replaceProviderCatalog`
 * upserts every model of the snapshot by (provider, providerModelId), bumps
 * the provider's `synced_at`, and soft-deactivates (`is_active: false`) the
 * models absent from the snapshot — never deletes. Soft-deactivation applies
 * ONLY to rows whose `modality` ∈ the passed `modalities` (the snapshot's
 * covered modalities, Story 5.1 NFR-1): a modality the snapshot does not
 * cover keeps its rows exactly as-is, including `is_active`. The caller
 * invokes it only after a successful fetch, so a failed provider fetch never
 * touches the previous catalog.
 */
export interface CatalogStore {
  replaceProviderCatalog(
    provider: string,
    models: SyncedModel[],
    modalities: readonly CatalogModality[],
  ): Promise<void>;

  /** Active rows of one modality (newest sync), for the Créer surface. */
  listActiveModels(modality: CatalogModality): Promise<CatalogModelRow[]>;

  /**
   * True when no provider row carries a `synced_at` within the freshness
   * window (empty catalog or a deployment-day stale one) — the worker's
   * first-run bootstrap uses it to enqueue an immediate sync.
   */
  isCatalogStale(): Promise<boolean>;
}

/**
 * Closed parameter-field vocabulary (AD-10 — the schema the ADAPTER exports is
 * the single validation authority). Closed ids keep the chips row generic: the
 * core validator and the chips component interpret this data, never a
 * hand-built per-form validation. Serializable end to end (server → client
 * props). `label` is the French label shown on the chip.
 */
export type ParameterField =
  | { id: "ratio"; label: string; kind: "select"; options: readonly string[]; default: string }
  | { id: "duration"; label: string; kind: "select"; options: readonly string[]; default: string }
  | { id: "output_count"; label: string; kind: "number"; min: number; max: number; default: number }
  | { id: "aspect_ratio"; label: string; kind: "select"; options: readonly string[]; default: string }
  | { id: "n"; label: string; kind: "number"; min: number; max: number; default: number };

/** A model's parameter schema — adapter-exported, closed, serializable. */
export interface ParameterSchema {
  readonly fields: readonly ParameterField[];
}
