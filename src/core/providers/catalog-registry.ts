/**
 * Port registry for the catalog store (Story 2.2) — same globalThis pattern as
 * src/core/keys/registry.ts: registered once by a side-effect module
 * (src/adapters/persistence/register.ts, pulled in by the root layout — scoped
 * hexagonal-boundary exception, mirrored in eslint.config.mjs and
 * tests/architecture.test.ts). Core consumers (src/core/providers/models.ts,
 * the worker's sync handler) reach the store only through this registry.
 */
import type { CatalogStore } from "../../ports/catalog.port";

const CATALOG_STORE_KEY = "__nova_catalogStore__";

interface RegistryGlobal {
  __nova_catalogStore__?: CatalogStore;
}

export function registerCatalogStore(store: CatalogStore): void {
  (globalThis as RegistryGlobal)[CATALOG_STORE_KEY] = store;
}

export function getCatalogStore(): CatalogStore {
  const store = (globalThis as RegistryGlobal)[CATALOG_STORE_KEY];
  if (!store) {
    throw new Error(
      "Catalog store not registered. The root layout must keep its side-effect " +
        "import of '@/adapters/persistence/register' (scoped boundary exception, Story 2.2).",
    );
  }
  return store;
}
