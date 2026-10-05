/**
 * OpenRouter catalog fetch (Stories 2.2 + 5.1) — adapter-level `CatalogSource`
 * (deliberately NOT a ProviderPort method: Story 2.1's v1 port shape is fixed).
 *
 * Story 5.1 moved the fetch to the two DEDICATED discovery endpoints, fetched
 * and committed independently (per-endpoint failure isolation, NFR-1):
 *  - GET {API_BASE}/images/models — PUBLIC, verified live 2026-10-04, fetched
 *    KEYLESS always: the Authorization header is NEVER sent, even when a key
 *    is available (NFR-2, pinned by test).
 *  - GET {API_BASE}/videos/models — Bearer when the caller resolved a key
 *    (`key !== null`), keyless otherwise; a 401/keyless failure is an ENDPOINT
 *    failure (video rows keep their previous state), not a sync abort.
 *
 * Each endpoint's model entry payload is stored VERBATIM as the model's
 * `parameterSurface` (`supported_parameters` enums/ranges for images;
 * `supported_aspect_ratios`/`supported_durations`/`supported_resolutions`/
 * `supported_frame_images`/… for videos) — no interpretation, no renaming, no
 * validation here; Story 5.2 owns consuming it. Image pricing is string
 * decimals converted to branded MicroUsdInt EXACTLY ONCE (round half-even via
 * microsFromUsd); the verbatim pricing payload is retained alongside
 * (`rawPricing`). Video rows carry `priceMicroUsd: null` (video pricing
 * consumption is Story 5.4/S2FR-3 — `rawPricing` stays retained verbatim).
 *
 * Coverage: `snapshot.modalities` lists ONLY the endpoints that succeeded AND
 * contributed models — an empty-but-valid endpoint payload keeps that
 * modality's previous rows (empty-snapshot keep-previous, scoped per
 * endpoint). A failing endpoint is classified and simply not covered; the
 * adapter throws a classified ProviderError only when BOTH endpoints fail
 * (the handler then keeps the whole previous catalog, `synced_at` not bumped).
 * Image-wins dedupe: a model id returned by both endpoints keeps its image
 * row — exactly one row per (provider, providerModelId).
 */
import { providerError } from "../../core/errors";
import { createLogger } from "../../core/observability/logger";
import { microsFromUsd, type MicroUsdInt } from "../../core/shared/micro-usd";
import type {
  CatalogSource,
  CatalogModality,
  ProviderCatalogSnapshot,
  SyncedModel,
} from "../../ports/catalog.port";

import { assertOpenRouterOk, openRouterFetch, openRouterJson } from "./adapter";

const CATALOG_ID = "openrouter";
const API_BASE = "https://openrouter.ai/api/v1";
const IMAGES_MODELS_URL = `${API_BASE}/images/models`;
const VIDEOS_MODELS_URL = `${API_BASE}/videos/models`;

/** Discovery-endpoint entry — only the fields this adapter consumes (the
 *  WHOLE entry is also retained verbatim as `parameterSurface`). */
type OpenRouterModelEntry = {
  id?: unknown;
  name?: unknown;
  architecture?: { output_modalities?: unknown } | undefined;
  pricing?: unknown;
};

type OpenRouterModelsResponse = {
  data?: unknown;
};

/** One endpoint's outcome inside a sync — classified failure kept, never thrown past the endpoint. */
type EndpointOutcome =
  | { ok: true; models: SyncedModel[] }
  | { ok: false; error: unknown };

/** Adapter-local catalog logger: a PARTIAL sync must carry the failing
 *  endpoint's classified error (the handler only sees the coverage list). */
const catalogLog = createLogger({ service: "nova-worker", bindings: { domain: "catalog" } });

function modalitiesOf(entry: OpenRouterModelEntry): string[] {
  const raw = entry.architecture?.output_modalities;
  return Array.isArray(raw) ? raw.filter((m): m is string => typeof m === "string") : [];
}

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

function labelOf(entry: OpenRouterModelEntry, providerModelId: string): string {
  return typeof entry.name === "string" && entry.name !== "" ? entry.name : providerModelId;
}

/** `/images/models` entry → SyncedModel (image wins over video, as before). */
function toSyncedModel(entry: OpenRouterModelEntry): SyncedModel | null {
  const providerModelId = typeof entry.id === "string" && entry.id !== "" ? entry.id : null;
  if (providerModelId === null) return null;
  const modalities = modalitiesOf(entry);
  // Image wins over video: a multi-modality model must stay visible to the
  // image list (the P0 surface). Video pricing consumption is Story 5.4 —
  // video rows carry no price (rawPricing still retained).
  const modality: CatalogModality = modalities.includes("image") ? "image" : "video";
  return {
    providerModelId,
    label: labelOf(entry, providerModelId),
    modality,
    priceMicroUsd: modality === "video" ? null : priceMicrosOf(entry.pricing),
    // Verbatim payload — scalars retained too, not just objects.
    rawPricing: entry.pricing ?? null,
    // Verbatim per-model parameter surface (Story 5.1) — stored as returned.
    parameterSurface: entry,
  };
}

/** `/videos/models` entry → SyncedModel: the dedicated endpoint IS the video
 *  authority — every id-bearing entry maps to modality "video", no price
 *  (Story 5.4/S2FR-3), the whole entry stored verbatim as the surface. */
function toVideoSyncedModel(entry: OpenRouterModelEntry): SyncedModel | null {
  const providerModelId = typeof entry.id === "string" && entry.id !== "" ? entry.id : null;
  if (providerModelId === null) return null;
  return {
    providerModelId,
    label: labelOf(entry, providerModelId),
    modality: "video",
    priceMicroUsd: null,
    rawPricing: entry.pricing ?? null,
    parameterSurface: entry,
  };
}

/** Parse one discovery endpoint's body into models (missing/non-array `data`
 *  = provider contract break → classified, that endpoint treated as failed). */
async function parseEndpointModels(
  response: Response,
  toModel: (entry: OpenRouterModelEntry) => SyncedModel | null,
  requireImageOrVideoModality: boolean,
): Promise<SyncedModel[]> {
  const body = await openRouterJson<OpenRouterModelsResponse>(response);
  const entries = Array.isArray(body.data) ? (body.data as OpenRouterModelEntry[]) : null;
  // Malformed-but-200 tolerance ends here: a missing/non-array `data` is a
  // provider contract break, not an empty catalog — treating it as a failed
  // endpoint keeps the previous rows of that modality (NFR-1). An
  // empty-but-valid array still maps to zero models (the endpoint is then
  // simply not covered — empty-but-valid per-endpoint payload keeps previous).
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
    // Unknown-shape tolerance: a null/non-object entry is simply not a
    // catalog row; a missing id is skipped, never fatal.
    if (typeof entry !== "object" || entry === null) continue;
    if (requireImageOrVideoModality) {
      // The IMAGES discovery endpoint is the IMAGE authority only: a
      // video-only entry on it is skipped — the videos endpoint is the sole
      // source of video rows, so an images-only commit can never upsert a
      // video row outside the deactivation scope (NFR-1 coverage stays
      // truthful: images covered ⇒ ≥1 image row exists).
      const modalities = modalitiesOf(entry);
      if (!modalities.includes("image")) continue;
    }
    const model = toModel(entry);
    if (model) models.push(model);
  }
  return models;
}

/**
 * Run one endpoint fetch, classifying any failure into the outcome (never
 * thrown past this point): network/5xx/401/malformed `data` all mark that
 * endpoint failed — the OTHER modality's rows are never touched (NFR-1).
 * The classified error is LOGGED here: on a partial failure the handler only
 * receives the coverage list, so this is the one place the cause survives.
 */
async function runEndpoint(
  endpoint: string,
  fetchModels: () => Promise<SyncedModel[]>,
): Promise<EndpointOutcome> {
  try {
    return { ok: true, models: await fetchModels() };
  } catch (error) {
    catalogLog.error(`Catalog discovery endpoint failed — its modality keeps its previous rows`, {
      endpoint,
      code: error instanceof Error && "code" in error ? (error as { code: unknown }).code : null,
      error,
    });
    return { ok: false, error };
  }
}

/**
 * Two-endpoint catalog fetch (Story 5.1). `key` is the best-effort resolved
 * OpenRouter key: sent as Bearer on `/videos/models` ONLY (`key !== null`);
 * `/images/models` is fetched keyless ALWAYS (NFR-2 — the header is never sent
 * there, even when a key is available, pinned by test).
 */
export async function fetchCatalog(key: string | null): Promise<ProviderCatalogSnapshot> {
  const [images, videos] = await Promise.all([
    runEndpoint("images/models", async () => {
      // PUBLIC + keyless (verified 2026-10-04): NO Authorization header, ever.
      const response = await openRouterFetch(IMAGES_MODELS_URL, { method: "GET" });
      await assertOpenRouterOk(response);
      return parseEndpointModels(response, toSyncedModel, true);
    }),
    runEndpoint("videos/models", async () => {
      // Bearer exactly when a key was resolved; keyless otherwise (a 401 on
      // the keyless try is an endpoint failure — video rows keep previous).
      const response = await openRouterFetch(
        VIDEOS_MODELS_URL,
        key === null ? { method: "GET" } : { method: "GET", headers: { Authorization: `Bearer ${key}` } },
      );
      await assertOpenRouterOk(response);
      return parseEndpointModels(response, toVideoSyncedModel, false);
    }),
  ]);

  const imagesOk = images.ok && images.models.length > 0;
  const videosOk = videos.ok && videos.models.length > 0;
  if (!imagesOk && !videosOk) {
    // Both endpoints failed (or both empty-but-valid): a total fetch failure
    // throws classified — the handler keeps the whole previous catalog.
    if (!images.ok) throw images.error;
    if (!videos.ok) throw videos.error;
    // Both succeeded but empty — not a failure; the empty snapshot reaches
    // the handler's empty-snapshot rule (keep previous, warn log).
  }

  // Image-wins dedupe: images are inserted first; a video row for an id the
  // images endpoint already returned is dropped (one row per (provider,
  // providerModelId), the image surface wins).
  const models: SyncedModel[] = [];
  const seen = new Set<string>();
  if (images.ok) {
    for (const model of images.models) {
      if (seen.has(model.providerModelId)) continue;
      seen.add(model.providerModelId);
      models.push(model);
    }
  }
  if (videos.ok) {
    for (const model of videos.models) {
      if (seen.has(model.providerModelId)) continue;
      seen.add(model.providerModelId);
      models.push(model);
    }
  }

  // Coverage: only endpoints that succeeded AND contributed models — a
  // failing or empty-but-valid endpoint is NOT covered, so its modality's
  // rows keep their previous state (scoped soft-deactivation in the store).
  const modalities: CatalogModality[] = [];
  if (imagesOk) modalities.push("image");
  if (videosOk) modalities.push("video");

  return { provider: CATALOG_ID, models, modalities, fetchedAt: new Date() };
}

export const catalogSource: CatalogSource = { fetchCatalog };
