/**
 * OpenRouter ProviderModule assembly (Story 2.2): the Story 2.1 generation
 * port plus the catalog fetch and the adapter-exported parameter schema — the
 * exact object both composition roots (worker + web register) register.
 */
import type { ProviderModule } from "../../core/providers/registry";

import { createOpenRouterAdapter } from "./adapter";
import { fetchCatalog } from "./catalog";
import {
  getOpenRouterParameterSchema,
  schemaFromOpenRouterSurface,
} from "./parameters";

export function createOpenRouterModule(): ProviderModule {
  return {
    port: createOpenRouterAdapter(),
    fetchCatalog,
    getParameterSchema: getOpenRouterParameterSchema,
    schemaFromSurface: schemaFromOpenRouterSurface,
  };
}
