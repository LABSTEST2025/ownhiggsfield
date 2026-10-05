/**
 * WaveSpeedAI ProviderModule assembly (Story 2.2): the Story 2.1 generation
 * port plus the catalog fetch and the adapter-exported parameter schema — the
 * exact object both composition roots (worker + web register) register.
 */
import type { ProviderModule } from "../../core/providers/registry";

import { createWaveSpeedAdapter } from "./adapter";
import { fetchCatalog } from "./catalog";
import { getWaveSpeedParameterSchema, schemaFromWaveSpeedSurface } from "./parameters";

export function createWaveSpeedModule(): ProviderModule {
  return {
    port: createWaveSpeedAdapter(),
    fetchCatalog,
    getParameterSchema: getWaveSpeedParameterSchema,
    schemaFromSurface: schemaFromWaveSpeedSurface,
  };
}
