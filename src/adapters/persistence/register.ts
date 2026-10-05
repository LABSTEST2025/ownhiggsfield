/**
 * Side-effect module registering the web process's infrastructure ports
 * (Story 1.3): the Drizzle-backed KeyStore, the pg-boss-backed JobsPort and —
 * since Story 2.2 — the Drizzle-backed CatalogStore. Since Story 2.5, the
 * Drizzle-backed GenerationsPort and the Scaleway-backed StoragePort join the
 * same registration (launch uploads + signed-URL minting run on the web).
 * Imported once by src/app/layout.tsx — the third scoped hexagonal-boundary
 * exception, mirrored in eslint.config.mjs and tests/architecture.test.ts —
 * so every key mutation/surface goes through core over registered ports.
 *
 * The pg-boss connection starts lazily on first enqueue/cancel and the
 * Scaleway client builds lazily on first put/presign: importing this module
 * (build time, prerender) must never open a connection nor require
 * credentials.
 */
import { registerJobs, registerGenerations } from "../../core/jobs/registry";
import { registerKeyStore } from "../../core/keys/registry";
import { registerProjects } from "../../core/projects/registry";
import { registerCatalogStore } from "../../core/providers/catalog-registry";
import { registerStorage } from "../../core/storage/registry";

import { createPgBossQueue } from "../queue/pg-boss-queue";
import { createPostgresStorage } from "../storage/postgres";
import { createScalewayStorage } from "../storage/scaleway";
import { createDrizzleCatalogStore } from "./catalog-store";
import { createDrizzleGenerations } from "./generations";
import { createDrizzleKeyStore } from "./key-store";
import { createDrizzleProjects } from "./projects";

registerKeyStore(createDrizzleKeyStore());
registerJobs(createPgBossQueue());
// Story 2.2: the synced-catalog store joins the same web-process registration
// (still this already-exception module — no new boundary opening).
registerCatalogStore(createDrizzleCatalogStore());
// Story 2.5: generation rows + the private bucket join the same module.
registerGenerations(createDrizzleGenerations());
// Story 3.6: the one-level project rows join the same module (still this
// already-exception module — no new boundary opening).
registerProjects(createDrizzleProjects());
// Storage backend selection (Postgres storage, dev/small-scale): the bucket
// backend wins when its env is configured (the prod path, unchanged); the
// Postgres backend covers the bucket-less dev setup. Key-compatible — the
// swap touches only this line's decision. Both build lazily (no connection,
// no credentials at import time).
registerStorage(
  process.env.SCALEWAY_S3_BUCKET !== undefined && process.env.SCALEWAY_S3_BUCKET !== ""
    ? createScalewayStorage()
    : createPostgresStorage(),
);
