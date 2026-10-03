/**
 * Worker job handlers (Stories 1.3 + 2.2) — factories kept as exported pure-ish
 * helpers so tests can run them without a live pg-boss (house idiom).
 *
 * The worker is the ONLY process holding NOVA_MASTER_KEY and the only one
 * that ever sees plaintext key material:
 *  - ingest handler (key-ingest queue, single key-material transit):
 *      wrap (per-key data key, XChaCha20-Poly1305) → finalize the pending row
 *      → log the wrap event (jobId/keyId/userId, no material) → enqueue the
 *      key-test job carrying keyId ONLY.
 *  - test handler (key-test queue): decrypt → log the unwrap event →
 *      getBalance() (balance value discarded — never persisted, AD-10) →
 *      terminal row state (active, or failed with the classified code).
 *  - balance handler (key-balance queue, Story 1.4): decrypt → log the unwrap
 *      event → getBalance() → the outcome RETURNS as the job output (pg-boss
 *      v12 stores a batch-1 handler's return value). Never throws; the value
 *      transits pgboss.job.output only, swept after 30 s (no domain record).
 *  - catalog handler (catalog-sync queue, Story 2.2): per provider — active
 *      key resolved by provider (keyId only; keyless providers skip the
 *      lookup), decrypt via the vault idiom → fetchCatalog →
 *      replaceProviderCatalog (upsert + soft-deactivate; an empty snapshot is
 *      skipped — a provider listing zero models is a contract anomaly, not a
 *      wipe signal). Never throws; a
 *      failed provider keeps its previous catalog.
 *
 * Handlers never throw: with retryLimit 0 a throwing handler would park a
 * failed job (and its payload) in the table — instead the handler deletes the
 * job by completing it and marks the row `failed` itself. Handlers re-check
 * row existence first: a row deleted mid-flight aborts the job silently.
 */
import { ProviderError } from "../core/errors";
import { getJobs } from "../core/jobs/registry";
import { createLogger } from "../core/observability/logger";
import { getCatalogStore } from "../core/providers/catalog-registry";
import { PROVIDER_IDS } from "../core/providers/catalog";
import { getProviderModule, getProviderPort } from "../core/providers/registry";
import {
  decryptSecret,
  deriveLast4,
  encryptSecret,
  generateDataKey,
  unwrapKey,
  vaultAccessMeta,
  wrapKey,
  zeroize,
} from "../core/vault";
import type { CatalogStore } from "../ports/catalog.port";
import type { KeyStore } from "../ports/key-store.port";
import type {
  BalanceJobHandler,
  BalanceJobOutput,
  CatalogSyncJobHandler,
  CatalogSyncMessage,
  JobsPort,
  KeyBalanceMessage,
  KeyIngestMessage,
  KeyTestMessage,
} from "../ports/jobs.port";
import type { IngestJobHandler, TestJobHandler } from "../ports/jobs.port";

import { getKeyStore } from "../core/keys/registry";

const log = createLogger({ service: "nova-worker", bindings: { domain: "keys" } });
const catalogLog = createLogger({ service: "nova-worker", bindings: { domain: "catalog" } });

export interface VaultDeps {
  masterKey: Uint8Array;
  /** Overridable for tests; defaults to the registered ports. */
  store?: KeyStore;
  jobs?: JobsPort;
}

export function createIngestHandler(deps: VaultDeps): IngestJobHandler {
  const store = deps.store ?? getKeyStore();
  const jobs = deps.jobs ?? getJobs();
  return async (batch: KeyIngestMessage[]): Promise<void> => {
    for (const message of batch) {
      const { jobId, payload } = message;
      const jobLog = log.child({ jobId, keyId: payload.keyId });
      try {
        const record = await store.getEncryptedRecord(payload.keyId);
        if (!record) {
          // Deleted while the job sat queued — abort, never resurrect the row.
          jobLog.info("Ingest aborted — key row no longer exists (deleted mid-flight)");
          continue;
        }
        const dataKey = generateDataKey();
        try {
          const ciphertext = encryptSecret(dataKey, payload.key);
          const wrappedDataKey = wrapKey(deps.masterKey, dataKey);
          await store.finalizeIngest(payload.keyId, {
            ciphertext,
            wrappedDataKey,
            last4: deriveLast4(payload.key),
          });
          jobLog.info(
            "Key material wrapped into the vault (per-key data key + master key)",
            vaultAccessMeta({ kind: "wrap", keyId: payload.keyId, userId: record.userId, jobId }),
          );
        } finally {
          zeroize(dataKey);
        }
        await jobs.enqueueKeyTest(payload.keyId);
      } catch (error) {
        // No retries, no retained failed payload: the job completes (deleted)
        // and the row is marked failed so the operator is never left pending.
        jobLog.error("Key ingest failed — job deleted, row marked failed", { error });
        await store.setTestResult(payload.keyId, "failed", null).catch(() => {});
      }
    }
  };
}

export function createTestHandler(deps: VaultDeps): TestJobHandler {
  const store = deps.store ?? getKeyStore();
  return async (batch: KeyTestMessage[]): Promise<void> => {
    for (const message of batch) {
      const { jobId, payload } = message;
      const jobLog = log.child({ jobId, keyId: payload.keyId });
      try {
        const record = await store.getEncryptedRecord(payload.keyId);
        if (!record) {
          jobLog.info("Key test aborted — key row no longer exists (deleted mid-test)");
          continue;
        }
        if (!record.ciphertext || !record.wrappedDataKey) {
          jobLog.error("Key test found a pending row without vault material — marking failed");
          await store.setTestResult(payload.keyId, "failed", null);
          continue;
        }
        const dataKey = unwrapKey(deps.masterKey, record.wrappedDataKey);
        try {
          const key = decryptSecret(dataKey, record.ciphertext);
          jobLog.info(
            "Key decrypted for the connect-time provider test",
            vaultAccessMeta({ kind: "unwrap", keyId: payload.keyId, userId: record.userId, jobId }),
          );
          try {
            const port = getProviderPort(record.provider);
            const report = await port.getBalance(key);
            // Story 1.3: 200 proves validity; the balance value is discarded
            // and never persisted (AD-10 — Story 1.4 reuses this read path).
            void report;
            await store.setTestResult(payload.keyId, "active", null);
            jobLog.info("Key test passed — row active");
          } catch (error) {
            if (error instanceof ProviderError) {
              jobLog.warn("Key test failed — classified provider error", { code: error.code });
              await store.setTestResult(payload.keyId, "failed", error.code);
            } else {
              throw error;
            }
          }
        } finally {
          zeroize(dataKey);
        }
      } catch (error) {
        jobLog.error("Key test crashed — job deleted, row marked failed", { error });
        await store.setTestResult(payload.keyId, "failed", null).catch(() => {});
      }
    }
  };
}

/**
 * Balance handler (Story 1.4) — the ONE read path producing a balance value:
 * decrypt (worker-only, logged without material) → adapter getBalance() → the
 * closed outcome is RETURNED so pg-boss stores it as the job output. Row gone
 * mid-flight aborts as `deleted`; a classified ProviderError becomes an error
 * outcome; the catch-all never throws (retryLimit 0 — a throw would park the
 * job) and classifies as provider_error. The Story 1.3 test handler keeps
 * discarding its value — this handler is the only balance producer.
 */
export function createBalanceHandler(deps: VaultDeps): BalanceJobHandler {
  const store = deps.store ?? getKeyStore();
  return async (batch: KeyBalanceMessage[]): Promise<BalanceJobOutput> => {
    let outcome: BalanceJobOutput = { kind: "error", code: "provider_error" };
    for (const message of batch) {
      const { jobId, payload } = message;
      const jobLog = log.child({ jobId, keyId: payload.keyId });
      try {
        const record = await store.getEncryptedRecord(payload.keyId);
        if (!record) {
          jobLog.info("Balance job aborted — key row no longer exists (deleted mid-flight)");
          outcome = { kind: "deleted" };
          continue;
        }
        if (!record.ciphertext || !record.wrappedDataKey) {
          jobLog.error("Balance job found a row without vault material — aborting as deleted");
          outcome = { kind: "deleted" };
          continue;
        }
        const dataKey = unwrapKey(deps.masterKey, record.wrappedDataKey);
        try {
          const key = decryptSecret(dataKey, record.ciphertext);
          jobLog.info(
            "Key decrypted for the live-balance read",
            vaultAccessMeta({ kind: "unwrap", keyId: payload.keyId, userId: record.userId, jobId }),
          );
          try {
            const port = getProviderPort(record.provider);
            const report = await port.getBalance(key);
            outcome = { kind: "balance", balanceMicroUsd: report.balanceMicroUsd };
          } catch (error) {
            if (error instanceof ProviderError) {
              jobLog.warn("Balance read failed — classified provider error", { code: error.code });
              outcome = { kind: "error", code: error.code };
            } else {
              throw error;
            }
          }
        } finally {
          zeroize(dataKey);
        }
      } catch (error) {
        // Never throws: the outcome is the job output (no retries, no parking).
        jobLog.error("Balance job crashed — classified as provider_error", { error });
        outcome = { kind: "error", code: "provider_error" };
      }
    }
    return outcome;
  };
}

/**
 * Providers whose catalog API is PUBLIC (verified live 2026-10-03: OpenRouter
 * GET /api/v1/models answers 200 keyless). Every other provider needs an
 * active key for the sync — WaveSpeed's models endpoint answers 401 keyless.
 */
const KEYLESS_CATALOG_PROVIDERS: ReadonlySet<string> = new Set(["openrouter"]);

export interface CatalogSyncDeps extends VaultDeps {
  /** Overridable for tests; defaults to the registered port. */
  catalog?: CatalogStore;
}

/**
 * Catalog sync handler (Story 2.2). Per provider, in `PROVIDER_IDS` order:
 * resolve an active key (keyless providers skip the lookup) → decrypt via the
 * existing vault idiom → `fetchCatalog(key)` (adapter-level, via the module
 * registry) → `replaceProviderCatalog` (upsert + soft-deactivate).
 *
 * Never throws; a failed provider fetch NEVER wipes or touches the previous
 * catalog (the store is called only after a successful fetch, so synced_at is
 * not bumped either). Key material transits this handler at call time only —
 * the job payload carries no key, no keyId.
 */
export function createCatalogSyncHandler(deps: CatalogSyncDeps): CatalogSyncJobHandler {
  const store = deps.store ?? getKeyStore();
  const catalog = deps.catalog ?? getCatalogStore();
  return async (batch: CatalogSyncMessage[]): Promise<void> => {
    for (const message of batch) {
      const jobLog = catalogLog.child({ jobId: message.jobId });
      for (const provider of PROVIDER_IDS) {
        try {
          const providerModule = getProviderModule(provider);
          if (KEYLESS_CATALOG_PROVIDERS.has(provider)) {
            const snapshot = await providerModule.fetchCatalog(null);
            if (snapshot.models.length === 0) {
              jobLog.warn("Empty catalog snapshot — previous catalog kept", { provider });
              continue;
            }
            await catalog.replaceProviderCatalog(provider, snapshot.models);
            jobLog.info("Catalog synced (keyless)", { provider, models: snapshot.models.length });
            continue;
          }
          const record = await store.findAnyActiveKeyByProvider(provider);
          if (!record || !record.ciphertext || !record.wrappedDataKey) {
            jobLog.info(`Catalog sync skipped — no active key (previous catalog kept)`, { provider });
            continue;
          }
          const dataKey = unwrapKey(deps.masterKey, record.wrappedDataKey);
          try {
            const key = decryptSecret(dataKey, record.ciphertext);
            jobLog.info(
              "Key decrypted for the catalog sync",
              vaultAccessMeta({ kind: "unwrap", keyId: record.id, userId: record.userId, jobId: message.jobId }),
            );
            const snapshot = await providerModule.fetchCatalog(key);
            if (snapshot.models.length === 0) {
              jobLog.warn("Empty catalog snapshot — previous catalog kept", { provider });
              continue;
            }
            await catalog.replaceProviderCatalog(provider, snapshot.models);
            jobLog.info("Catalog synced", { provider, models: snapshot.models.length });
          } finally {
            zeroize(dataKey);
          }
        } catch (error) {
          // Classified log only — previous catalog kept, synced_at not bumped.
          jobLog.error("Catalog sync failed for provider — previous catalog kept", {
            provider,
            code: error instanceof ProviderError ? error.code : null,
            error,
          });
        }
      }
    }
  };
}

/**
 * First-run bootstrap (Story 2.2): the daily cron alone would leave a freshly
 * deployed (empty) catalog empty until 03:07 — when the catalog is stale or
 * empty at worker boot, an immediate sync is enqueued. Never throws: a
 * bootstrap failure is logged and the daily cron remains the safety net.
 */
export async function bootstrapCatalogSync(
  deps: { catalog?: CatalogStore; jobs?: JobsPort } = {},
): Promise<void> {
  const catalog = deps.catalog ?? getCatalogStore();
  const jobs = deps.jobs ?? getJobs();
  try {
    if (await catalog.isCatalogStale()) {
      await jobs.enqueueCatalogSync();
      catalogLog.info("Catalog empty or stale — immediate sync enqueued (bootstrap)");
    }
  } catch (error) {
    catalogLog.warn("Catalog bootstrap check failed — the daily cron will sync anyway", { error });
  }
}
