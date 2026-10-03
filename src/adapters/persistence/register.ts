/**
 * Side-effect module registering the web process's infrastructure ports
 * (Story 1.3): the Drizzle-backed KeyStore, the pg-boss-backed JobsPort and —
 * since Story 2.2 — the Drizzle-backed CatalogStore.
 * Imported once by src/app/layout.tsx — the third scoped hexagonal-boundary
 * exception, mirrored in eslint.config.mjs and tests/architecture.test.ts —
 * so every key mutation/surface goes through core over registered ports.
 *
 * The pg-boss connection starts lazily on first enqueue/cancel: importing this
 * module (build time, prerender) must never open a database connection.
 */
import { registerJobs } from "../../core/jobs/registry";
import { registerKeyStore } from "../../core/keys/registry";
import { registerCatalogStore } from "../../core/providers/catalog-registry";

import { createPgBossQueue } from "../queue/pg-boss-queue";
import { createDrizzleCatalogStore } from "./catalog-store";
import { createDrizzleKeyStore } from "./key-store";

registerKeyStore(createDrizzleKeyStore());
registerJobs(createPgBossQueue());
// Story 2.2: the synced-catalog store joins the same web-process registration
// (still this already-exception module — no new boundary opening).
registerCatalogStore(createDrizzleCatalogStore());
