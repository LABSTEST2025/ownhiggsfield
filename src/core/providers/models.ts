/**
 * Core read service over the synced catalog (Story 2.2). The Créer server
 * component calls THIS — never the adapter, the database, or a store directly
 * (hexagonal boundary): the store arrives through the registered CatalogStore
 * port. Catalog rows are display metadata only (AD-10); parameter schemas are
 * fetched separately from the registered provider modules.
 */
import type { CatalogModelRow, CatalogModality } from "../../ports/catalog.port";

import { getCatalogStore } from "./catalog-registry";

/** Active synced models of one modality (P0: image — Story 2.5 adds video). */
export async function listActiveModels(modality: CatalogModality): Promise<CatalogModelRow[]> {
  return getCatalogStore().listActiveModels(modality);
}

export async function listActiveImageModels(): Promise<CatalogModelRow[]> {
  return listActiveModels("image");
}

/** Freshness read for the Créer surface (« Catalogue en cours de synchronisation… »). */
export async function isCatalogStale(): Promise<boolean> {
  return getCatalogStore().isCatalogStale();
}
