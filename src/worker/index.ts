/**
 * Worker entry — the pg-boss composition root (Story 1.3).
 *
 * The worker is the ONLY process allowed to hold NOVA_MASTER_KEY and the only
 * one that ever decrypts provider keys (ingest + key-test handlers). It
 * registers the adapters into the core registries (same pattern as the auth
 * route composition root) and runs the key-ingest, key-test, key-balance,
 * catalog-sync, generation and generation-cancel queues.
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
import {
  RECONCILIATION_INTERVAL_MS,
  SWEEPER_INTERVAL_MS,
  sweepStaleGenerations,
} from "../core/jobs/generation";
import { reconcileGenerationCosts } from "../core/jobs/reconciliation";
import { decodeMasterKey } from "../core/vault";
import { createOpenRouterModule } from "../adapters/openrouter/module";
import { createWaveSpeedModule } from "../adapters/wavespeed/module";
import { startKeyJobsWorker, startGenerationWorker } from "../adapters/queue/pg-boss-queue";
import {
  bootstrapCatalogSync,
  createBalanceHandler,
  createCatalogSyncHandler,
  createGenerationCancelHandler,
  createGenerationHandler,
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
  // Story 2.5: the generation + generation-cancel queues (10 concurrent
  // generation jobs) and the crash-recovery sweeper (stuck running + queued).
  const generationWorker = await startGenerationWorker({
    generation: createGenerationHandler({ masterKey }),
    cancel: createGenerationCancelHandler({ masterKey }),
  });
  const sweeper = setInterval(() => {
    void sweepStaleGenerations();
  }, SWEEPER_INTERVAL_MS);
  // Story 2.7: the cost-reconciliation leg — resolves terminal rows whose
  // `billed` determination is still open (never throws; worker idiom). An
  // in-flight guard serializes the legs: a tick slower than the interval must
  // never overlap the next one (two legs could otherwise both act on the same
  // pending row, and an estimated-resolution could win the guarded write over
  // a real-cost match).
  let reconciling = false;
  const reconciler = setInterval(() => {
    if (reconciling) return;
    reconciling = true;
    void reconcileGenerationCosts(new Date()).finally(() => {
      reconciling = false;
    });
  }, RECONCILIATION_INTERVAL_MS);
  stop = async () => {
    clearInterval(sweeper);
    clearInterval(reconciler);
    // Both workers share ONE lazily-created pg-boss instance — each stop()
    // calls boss.stop({close:true}); the second close on an already-closed
    // boss can reject. Each leg is isolated in turn: a failure in one must
    // never prevent the other (or the exit) — the SIGTERM finally still exits.
    try {
      await generationWorker.stop();
    } catch (error) {
      log.warn("generation worker stop failed — continuing the shutdown", { error });
    }
    await worker.stop();
  };

  // First-run bootstrap (Story 2.2): an empty/stale catalog enqueues an
  // immediate sync — the daily cron alone would wait until 03:07 UTC.
  await bootstrapCatalogSync();

  log.info(
    "nova-worker started — key-ingest + key-test + key-balance + catalog-sync + generation + generation-cancel queues + cost reconciliation running",
  );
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
