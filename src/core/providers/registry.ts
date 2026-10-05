/**
 * Per-process provider registry (Story 1.3). The worker composition root
 * registers the two adapters; web never calls a provider port (no client-side
 * provider calls, no web-side key use).
 *
 * Story 2.2: the registered value grows from the bare `ProviderPort` to a
 * `ProviderModule` — the port plus the adapter-level catalog fetch and the
 * adapter-exported parameter schema (AD-10: the schema authority lives in the
 * adapter). The worker registers the full modules and runs `fetchCatalog`
 * inside the catalog-sync job; the web process registers the same module
 * objects (composition root src/adapters/providers/register.ts) but NEVER
 * calls `fetchCatalog` — no key, no provider call from web. `getProviderPort`
 * keeps serving the port view to the Story 1.3/1.4 key handlers (Story 2.1's
 * `GenerationRequest.providerModelId` comment points here).
 */
import type { ParameterSchema, ProviderCatalogSnapshot } from "../../ports/catalog.port";
import type { ProviderPort } from "../../ports/provider.port";

import { isProviderId, type ProviderId } from "./catalog";

const PROVIDER_REGISTRY_KEY = "__nova_providerRegistry__";

/**
 * One provider's adapter surface: the generation port (Story 2.1, untouched)
 * plus the Story 2.2 catalog concerns. `fetchCatalog(null)` is valid for
 * keyless (public) endpoints; `getParameterSchema` returns the closed
 * schema for a synced model id, or null when the adapter has none.
 *
 * Story 5.2: `schemaFromSurface` interprets the adapter's OWN provider
 * surface SHAPE (AD-10 — provider shapes live adapter-side) into the closed
 * `ParameterField` vocabulary: surface-built schema first, and core's
 * `resolveParameterSchema` falls back to `getParameterSchema` when it
 * returns null (no stored surface, uninterpretable payload, or a surface
 * that maps to nothing). Required on every module — see
 * src/core/providers/models.ts for the single resolve seam.
 */
export interface ProviderModule {
  port: ProviderPort;
  fetchCatalog(key: string | null): Promise<ProviderCatalogSnapshot>;
  getParameterSchema(providerModelId: string): ParameterSchema | null;
  schemaFromSurface(surface: unknown): ParameterSchema | null;
}

type ProviderRegistry = Partial<Record<ProviderId, ProviderModule>>;

interface RegistryGlobal {
  __nova_providerRegistry__?: ProviderRegistry;
}

export function registerProvider(id: ProviderId, providerModule: ProviderModule): void {
  const registry = ((globalThis as RegistryGlobal)[PROVIDER_REGISTRY_KEY] ??= {});
  registry[id] = providerModule;
}

/** Throws when the provider id is unknown to the catalog or unregistered. */
export function getProviderModule(provider: string): ProviderModule {
  const providerModule = ((globalThis as RegistryGlobal)[PROVIDER_REGISTRY_KEY] ??= {})[
    provider as ProviderId
  ];
  if (!providerModule || !isProviderId(provider)) {
    throw new Error(`Provider module not registered for "${provider}". Register the adapter in the composition roots (src/worker/index.ts, src/adapters/providers/register.ts).`);
  }
  return providerModule;
}

/** Port view for the Story 1.3/1.4 key handlers — the module's generation port. */
export function getProviderPort(provider: string): ProviderPort {
  return getProviderModule(provider).port;
}
