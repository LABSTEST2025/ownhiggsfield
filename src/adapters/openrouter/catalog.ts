/**
 * OpenRouter catalog fetch (Story 2.2) — adapter-level `CatalogSource`
 * (deliberately NOT a ProviderPort method: Story 2.1's v1 port shape is fixed).
 *
 * GET https://openrouter.ai/api/v1/models — PUBLIC endpoint, verified live
 * 2026-10-03: 200 with NO Authorization header (466 models). The filter is
 * `architecture.output_modalities` containing "image" (11 image-capable that
 * day); NO video-capable model exists in the API today — a future one would
 * still be mapped (modality read from output_modalities anyway). Pricing is
 * string decimals converted to branded MicroUsdInt EXACTLY ONCE here
 * (round half-even via microsFromUsd); the verbatim pricing payload is
 * retained alongside (`rawPricing`) for Story 2.3. `supported_parameters`/
 * `default_parameters` are chat-oriented (verified) — unusable for /images,
 * so they are ignored; see ./parameters.ts for the schema authority.
 *
 * Classification reuses the shared OpenRouter idiom (network/5xx → classified
 * ProviderError) — the sync handler keeps the previous catalog on failure.
 */
import { providerError } from "../../core/errors";
import { microsFromUsd, type MicroUsdInt } from "../../core/shared/micro-usd";
import type {
  CatalogSource,
  CatalogModality,
  ProviderCatalogSnapshot,
  SyncedModel,
} from "../../ports/catalog.port";

import { assertOpenRouterOk, openRouterFetch, openRouterJson } from "./adapter";

const CATALOG_ID = "openrouter";
const MODELS_URL = "https://openrouter.ai/api/v1/models";

/** GET /api/v1/models entry — only the fields this adapter consumes. */
type OpenRouterModelEntry = {
  id?: unknown;
  name?: unknown;
  architecture?: { output_modalities?: unknown } | undefined;
  pricing?: unknown;
};

type OpenRouterModelsResponse = {
  data?: unknown;
};

function modalitiesOf(entry: OpenRouterModelEntry): string[] {
  const raw = entry.architecture?.output_modalities;
  return Array.isArray(raw) ? raw.filter((m): m is string => typeof m === "string") : [];
}

/**
 * Per-image USD price from the pricing payload: `pricing.image` (per-image
 * cost, string decimal). Non-finite/negative/absent → null (never throws past
 * the catalog path — Story 2.3 treats null as "no price available").
 */
/**
 * Per-image USD price from the pricing payload: `pricing.image` (per-image
 * cost, string decimal). Non-finite/negative/absent → null; an overflowing
 * value (microsFromUsd throws on the converted overflow) degrades to null
 * too — one anomalous price row must never abort the whole provider sync.
 * Never throws past the catalog path — Story 2.3 treats null as "no price
 * available".
 */
function priceMicrosOf(pricing: unknown): MicroUsdInt | null {
  const image = typeof pricing === "object" && pricing !== null ? (pricing as { image?: unknown }).image : undefined;
  if (typeof image !== "string" || image === "") {
    // Numeric shapes tolerated too (defensive against a decimal-type change).
    if (typeof image === "number" && Number.isFinite(image) && image >= 0) return toMicrosOrNull(image);
    return null;
  }
  const parsed = Number(image);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return toMicrosOrNull(parsed);
}

function toMicrosOrNull(amount: number): MicroUsdInt | null {
  try {
    return microsFromUsd(amount);
  } catch {
    return null;
  }
}

function toSyncedModel(entry: OpenRouterModelEntry): SyncedModel | null {
  const providerModelId = typeof entry.id === "string" && entry.id !== "" ? entry.id : null;
  if (providerModelId === null) return null;
  const modalities = modalitiesOf(entry);
  // Image wins over video: a multi-modality model must stay visible to the
  // image list (the P0 surface). No video pricing basis exists yet — video
  // rows carry no price (rawPricing still retained) until Story 2.3 pins one.
  const modality: CatalogModality = modalities.includes("image") ? "image" : "video";
  return {
    providerModelId,
    label: typeof entry.name === "string" && entry.name !== "" ? entry.name : providerModelId,
    modality,
    priceMicroUsd: modality === "video" ? null : priceMicrosOf(entry.pricing),
    // Verbatim payload — scalars retained too, not just objects.
    rawPricing: entry.pricing ?? null,
  };
}

/**
 * Keyless catalog fetch. The `key` argument is accepted for the shared
 * CatalogSource shape and deliberately IGNORED: sending an Authorization
 * header to the public models endpoint would needlessly expose key material —
 * the contract test pins its absence.
 */
export async function fetchCatalog(_key: string | null): Promise<ProviderCatalogSnapshot> {
  const response = await openRouterFetch(MODELS_URL, { method: "GET" });
  await assertOpenRouterOk(response);
  const body = await openRouterJson<OpenRouterModelsResponse>(response);

  const entries = Array.isArray(body.data) ? (body.data as OpenRouterModelEntry[]) : null;
  // Malformed-but-200 tolerance ends here: a missing/non-array `data` is a
  // provider contract break, not an empty catalog — refusing it keeps the
  // previous catalog instead of soft-deactivating every row (empty-snapshot
  // wipe). An empty-but-valid array still maps to zero models (the handler
  // treats an empty snapshot as "keep previous" too).
  if (entries === null) {
    throw providerError({
      code: "provider_error",
      provider: CATALOG_ID,
      providerMessage: "the models response carries no data array",
      retryable: true,
    });
  }
  const models: SyncedModel[] = [];
  for (const entry of entries) {
    // Unknown-shape tolerance: a null/non-object entry (or one without the
    // image/video modality) is simply not a catalog row; a missing id is
    // skipped, never fatal.
    if (typeof entry !== "object" || entry === null) continue;
    const modalities = modalitiesOf(entry);
    if (!modalities.includes("image") && !modalities.includes("video")) continue;
    const model = toSyncedModel(entry);
    if (model) models.push(model);
  }
  return { provider: CATALOG_ID, models, fetchedAt: new Date() };
}

export const catalogSource: CatalogSource = { fetchCatalog };
