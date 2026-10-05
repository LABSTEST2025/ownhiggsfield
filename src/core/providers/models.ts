/**
 * Core read service over the synced catalog (Story 2.2). The Créer server
 * component calls THIS — never the adapter, the database, or a store directly
 * (hexagonal boundary): the store arrives through the registered CatalogStore
 * port. Catalog rows are display metadata plus the verbatim parameter surface
 * (Story 5.2); parameter schemas resolve through `resolveParameterSchema` —
 * NEVER from an adapter directly at the call site.
 */
import type { CatalogModelRow, CatalogModality, ParameterSchema } from "../../ports/catalog.port";

import { createLogger } from "../observability/logger";
import { getCatalogStore } from "./catalog-registry";
import { getProviderModule } from "./registry";

const log = createLogger({ service: "nova-web", bindings: { domain: "providers" } });

/** Active synced models of one modality (Story 2.2 read; video rows added to
 *  the sync in Story 5.1). */
export async function listActiveModels(modality: CatalogModality): Promise<CatalogModelRow[]> {
  return getCatalogStore().listActiveModels(modality);
}

export async function listActiveImageModels(): Promise<CatalogModelRow[]> {
  return listActiveModels("image");
}

/** Active synced VIDEO models (Story 5.4) — the Créer surface merges both
 *  modalities (image rows first, video rows after) through this read. */
export async function listActiveVideoModels(): Promise<CatalogModelRow[]> {
  return listActiveModels("video");
}

/** Freshness read for the Créer surface (« Catalogue en cours de synchronisation… »). */
export async function isCatalogStale(): Promise<boolean> {
  return getCatalogStore().isCatalogStale();
}

/**
 * THE single schema resolver (Story 5.2): surface-built schema first, the
 * adapter's static conservative schema as fallback. A null/absent/
 * uninterpretable surface, a null adapter mapping result, or an unregistered
 * provider all degrade to `getParameterSchema(providerModelId)` — behavior
 * identical to the pre-5.2 static path for surface-less models. The drift
 * try/catch mirrors the page's log-and-continue and `resolveRowSchema`'s
 * tolerance: an unregistered provider in this process degrades, never 500s
 * a read surface.
 */
export function resolveParameterSchema(model: CatalogModelRow): ParameterSchema | null {
  try {
    const surfaceSchema = getProviderModule(model.provider).schemaFromSurface(
      model.parameterSurface,
    );
    // An empty-fields schema is a no-authority schema — the static fallback
    // keeps validation alive (same stance as a null mapping result).
    if (surfaceSchema !== null && surfaceSchema.fields.length > 0) return surfaceSchema;
  } catch (error) {
    // Log-and-continue (the comment's promise): registration drift or an
    // adapter interpreter crash must stay visible, never silent.
    log.warn("Parameter surface interpretation failed — static schema fallback", {
      provider: model.provider,
      modelId: model.providerModelId,
      error,
    });
  }
  // Story 5.4: a VIDEO row NEVER falls back to the static conservative
  // schema — it is image-shaped (an `n` field would reach /videos and violate
  // the S2FR-1 closed vocabulary). A zero-field/failed video surface degrades
  // to null — no schema authority, the page renders no chips and the launch
  // paths refuse (LAUNCH_MODEL_UNKNOWN_MESSAGE). The existing, tested stance:
  // no schema authority → never launchable.
  if (model.modality === "video") return null;
  try {
    return getProviderModule(model.provider).getParameterSchema(model.providerModelId);
  } catch (error) {
    // Same log-and-continue: an unregistered provider degrades to null —
    // the caller's drift rule (skip the model / empty summary), never a 500.
    log.warn("Parameter schema static fallback failed — no schema authority", {
      provider: model.provider,
      modelId: model.providerModelId,
      error,
    });
    return null;
  }
}
