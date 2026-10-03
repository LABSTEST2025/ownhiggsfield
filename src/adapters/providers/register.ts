/**
 * Web composition root for the provider modules (Story 2.2) — the Story 1.3
 * register-module pattern: a side-effect import from src/app/layout.tsx (the
 * scoped hexagonal-boundary exception, mirrored in eslint.config.mjs and
 * tests/architecture.test.ts) registers the SAME module objects the worker
 * uses (`createOpenRouterModule` / `createWaveSpeedModule`).
 *
 * The web process registers the modules to READ the adapter-exported
 * parameter schemas (getParameterSchema) for the Créer chips — it NEVER calls
 * `fetchCatalog`: no key, no provider call from web. Catalog writes happen in
 * the worker's catalog-sync job only.
 */
import { registerProvider } from "../../core/providers/registry";

import { createOpenRouterModule } from "../openrouter/module";
import { createWaveSpeedModule } from "../wavespeed/module";

registerProvider("openrouter", createOpenRouterModule());
registerProvider("wavespeed", createWaveSpeedModule());
