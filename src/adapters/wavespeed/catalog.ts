/**
 * WaveSpeedAI catalog fetch (Story 2.2) — adapter-level `CatalogSource`
 * (deliberately NOT a ProviderPort method: Story 2.1's v1 port shape is fixed).
 *
 * GET https://api.wavespeed.ai/api/v3/models — Bearer REQUIRED (the keyless
 * call is verified to 401). Envelope-first parse (`code` 200) per the house
 * WaveSpeed idiom. Endpoint/pricing shapes are ASSUMED (To-verify on first
 * live sync — the addendum flags a free pricing endpoint as unverified); the
 * adapter converts whatever numeric price the payload exposes and stores
 * `priceMicroUsd: null` when absent. Price conversion to branded MicroUsdInt
 * happens EXACTLY ONCE here; the verbatim pricing payload is retained
 * (`rawPricing`) for Story 2.3.
 */
import { providerError } from "../../core/errors";
import { microsFromUsd, type MicroUsdInt } from "../../core/shared/micro-usd";
import type {
  CatalogSource,
  CatalogModality,
  ProviderCatalogSnapshot,
  SyncedModel,
} from "../../ports/catalog.port";

import { fetchEnvelope } from "./adapter";

const CATALOG_ID = "wavespeed";
const MODELS_URL = "https://api.wavespeed.ai/api/v3/models";

/** GET /api/v3/models entry — assumed shape, pinned by the contract fixture. */
type WaveSpeedModelEntry = {
  id?: unknown;
  model?: unknown;
  name?: unknown;
  modality?: unknown;
  pricing?: { price?: unknown; currency?: unknown } | unknown;
  price?: unknown;
};

type WaveSpeedModelsData = {
  /** Model list — validated by the caller (missing/non-array → contract break). */
  data?: unknown;
};

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value !== "") return value;
  }
  return null;
}

/**
 * USD price from the entry: `pricing.price` first, then a bare numeric
 * `price` field. Non-finite/negative/absent → null (never throws past the
 * catalog path — Story 2.3 treats null as "no price available").
 */
function priceMicrosOf(entry: WaveSpeedModelEntry): { micros: MicroUsdInt | null; raw: unknown } {
  const raw = typeof entry.pricing === "object" && entry.pricing !== null ? entry.pricing : null;
  const candidate =
    raw !== null && typeof (raw as { price?: unknown }).price === "number"
      ? (raw as { price: number }).price
      : typeof entry.price === "number"
        ? entry.price
        : null;
  // Currency guard: a present non-USD currency is NOT converted as USD —
  // the price is dropped (micros null) and the raw payload stays retained
  // for Story 2.3 instead of silently storing wrong money.
  const currency = raw !== null ? (raw as { currency?: unknown }).currency : undefined;
  if (currency !== undefined && currency !== "USD") return { micros: null, raw };
  let micros: MicroUsdInt | null = null;
  if (candidate !== null && Number.isFinite(candidate) && candidate >= 0) {
    try {
      micros = microsFromUsd(candidate);
    } catch {
      // Overflow (finite USD, infinite micros) degrades to null — one
      // anomalous price row must never abort the whole provider sync.
      micros = null;
    }
  }
  return { micros, raw };
}

function toSyncedModel(entry: WaveSpeedModelEntry): SyncedModel | null {
  const providerModelId = firstString(entry.id, entry.model);
  if (providerModelId === null) return null;
  // Exact-match vocabulary, not a substring sniff ("image-to-video" would
  // otherwise read as video).
  const modality: CatalogModality = entry.modality === "video" ? "video" : "image";
  const { micros, raw } = priceMicrosOf(entry);
  return {
    providerModelId,
    label: firstString(entry.name, providerModelId)!,
    modality,
    priceMicroUsd: micros,
    rawPricing: raw,
    // Story 5.1 shape compliance: WaveSpeed exposes no per-model parameter
    // surface on /api/v3/models — null until a discovery endpoint exists.
    parameterSurface: null,
  };
}

/**
 * Keyed catalog fetch. `key === null` is a contract misuse for WaveSpeed —
 * the endpoint answers 401 keyless (verified), so it is classified up front
 * instead of burning a doomed network call (the sync handler skips the
 * provider before this point when no active key exists).
 */
export async function fetchCatalog(key: string | null): Promise<ProviderCatalogSnapshot> {
  if (key === null) {
    throw providerError({
      code: "key_invalid",
      provider: CATALOG_ID,
      providerMessage: "the models endpoint requires a key (keyless call verified 401)",
    });
  }
  const body = await fetchEnvelope<WaveSpeedModelsData>(MODELS_URL, {
    method: "GET",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  });

  const entries = Array.isArray(body.data) ? (body.data as WaveSpeedModelEntry[]) : null;
  // Malformed-but-200 tolerance ends here: the envelope answered OK but carries
  // no data array — a provider contract break, not an empty catalog. Refusing
  // it keeps the previous catalog (the handler never calls the store).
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
    // Unknown-shape tolerance: an entry missing any id-ish field is skipped,
    // never fatal — a bad row must not sink the whole catalog payload.
    const model = toSyncedModel(entry);
    if (model) models.push(model);
  }
  // Story 5.1 shape compliance: the single /api/v3/models endpoint covers the
  // image modality (behavior unchanged — Story 5.1's two-endpoint split is
  // OpenRouter-only).
  return { provider: CATALOG_ID, models, modalities: ["image"], fetchedAt: new Date() };
}

export const catalogSource: CatalogSource = { fetchCatalog };
