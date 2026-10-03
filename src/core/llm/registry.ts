/**
 * Per-process LLM registry (Story 2.1) — mirrors the provider registry
 * (src/core/providers/registry.ts): the composition root of the first
 * consumer registers the adapter; core consumes the port through this
 * registry, never an adapter directly (AD-1). Story 2.4 (prompt bar) is the
 * first core consumer and owns the production registration.
 */
import type { LlmPort } from "../../ports/llm.port";

import { isProviderId, type ProviderId } from "../providers/catalog";

const LLM_REGISTRY_KEY = "__nova_llmRegistry__";

type LlmRegistry = Partial<Record<ProviderId, LlmPort>>;

interface RegistryGlobal {
  __nova_llmRegistry__?: LlmRegistry;
}

export function registerLlm(id: ProviderId, port: LlmPort): void {
  const registry = ((globalThis as RegistryGlobal)[LLM_REGISTRY_KEY] ??= {});
  registry[id] = port;
}

/** Throws when the provider id is unknown to the catalog or has no LLM port. */
export function getLlmPort(provider: string): LlmPort {
  const port = ((globalThis as RegistryGlobal)[LLM_REGISTRY_KEY] ??= {})[
    provider as ProviderId
  ];
  if (!port || !isProviderId(provider)) {
    throw new Error(`LLM port not registered for "${provider}". Register the adapter in the consumer's composition root.`);
  }
  return port;
}
