/**
 * Worker entry — the pg-boss composition root (Story 1.3).
 *
 * The worker is the ONLY process allowed to hold NOVA_MASTER_KEY and the only
 * one that ever decrypts provider keys (ingest + key-test handlers). It
 * registers the adapters into the core registries (same pattern as the auth
 * route composition root) and runs the key-ingest, key-test and key-balance
 * queues.
 *
 * Scoped hexagonal-boundary exception (mirrored in eslint.config.mjs and
 * tests/architecture.test.ts): exactly this file may import the adapter/
 * composition modules — persistence register, queue adapter, and the two
 * provider modules (Story 2.2: modules, not bare ports — port + catalog
 * fetch + parameter schema). Everything else in src/worker/** stays core/ports
 * only, like app and components.
 */
import { registerProvider } from "../core/providers/registry";
import { requireEnv } from "../core/shared/env";
import { decodeMasterKey } from "../core/vault";
import { createOpenRouterModule } from "../adapters/openrouter/module";
import { createWaveSpeedModule } from "../adapters/wavespeed/module";
import { startKeyJobsWorker } from "../adapters/queue/pg-boss-queue";
import {
  bootstrapCatalogSync,
  createBalanceHandler,
  createCatalogSyncHandler,
  createIngestHandler,
  createTestHandler,
} from "./handlers";
import "../adapters/persistence/register";

import { createLogger } from "../core/observability/logger";

const log = createLogger({ service: "nova-worker", bindings: { domain: "keys" } });

let stop: (() => Promise<void>) | undefined;

async function main(): Promise<void> {
  // Master key: worker-only (AD-3). A web process reading this variable is a
  // hardening violation — nothing in src/app or src/components may require it.
  const masterKey = decodeMasterKey(requireEnv("NOVA_MASTER_KEY"));

  // Story 2.2: full ProviderModules (port + fetchCatalog + parameter schema).
  registerProvider("openrouter", createOpenRouterModule());
  registerProvider("wavespeed", createWaveSpeedModule());

  const worker = await startKeyJobsWorker({
    ingest: createIngestHandler({ masterKey }),
    test: createTestHandler({ masterKey }),
    balance: createBalanceHandler({ masterKey }),
    catalogSync: createCatalogSyncHandler({ masterKey }),
  });
  stop = worker.stop;

  // First-run bootstrap (Story 2.2): an empty/stale catalog enqueues an
  // immediate sync — the daily cron alone would wait until 03:07 UTC.
  await bootstrapCatalogSync();

  log.info("nova-worker started — key-ingest + key-test + key-balance + catalog-sync queues running");
}

process.on("SIGTERM", async () => {
  log.info("nova-worker received SIGTERM, shutting down");
  try {
    await stop?.();
  } finally {
    process.exit(0);
  }
});

void main().catch((error) => {
  log.error("nova-worker failed to start", { error });
  process.exit(1);
});
