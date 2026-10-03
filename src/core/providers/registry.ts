/**
 * Per-process provider registry (Story 1.3). The worker composition root
 * registers the two adapters; web never registers or calls a provider port
 * (no client-side provider calls, no web-side key use).
 */
import type { ProviderPort } from "../../ports/provider.port";

import { isProviderId, type ProviderId } from "./catalog";

const PROVIDER_REGISTRY_KEY = "__nova_providerRegistry__";

type ProviderRegistry = Partial<Record<ProviderId, ProviderPort>>;

interface RegistryGlobal {
  __nova_providerRegistry__?: ProviderRegistry;
}

export function registerProvider(id: ProviderId, port: ProviderPort): void {
  const registry = ((globalThis as RegistryGlobal)[PROVIDER_REGISTRY_KEY] ??= {});
  registry[id] = port;
}

/** Throws when the provider id is unknown to the catalog or unregistered. */
export function getProviderPort(provider: string): ProviderPort {
  const port = ((globalThis as RegistryGlobal)[PROVIDER_REGISTRY_KEY] ??= {})[
    provider as ProviderId
  ];
  if (!port || !isProviderId(provider)) {
    throw new Error(`Provider port not registered for "${provider}". Register the adapter in the worker composition root (src/worker/index.ts).`);
  }
  return port;
}
