/**
 * Side-effect module registering the web process's infrastructure ports
 * (Story 1.3): the Drizzle-backed KeyStore and the pg-boss-backed JobsPort.
 * Imported once by src/app/layout.tsx — the third scoped hexagonal-boundary
 * exception, mirrored in eslint.config.mjs and tests/architecture.test.ts —
 * so every key mutation/surface goes through core over registered ports.
 *
 * The pg-boss connection starts lazily on first enqueue/cancel: importing this
 * module (build time, prerender) must never open a database connection.
 */
import { registerJobs } from "../../core/jobs/registry";
import { registerKeyStore } from "../../core/keys/registry";

import { createPgBossQueue } from "../queue/pg-boss-queue";
import { createDrizzleKeyStore } from "./key-store";

registerKeyStore(createDrizzleKeyStore());
registerJobs(createPgBossQueue());
