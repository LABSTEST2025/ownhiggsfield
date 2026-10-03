/**
 * Worker job handlers (Story 1.3) — factories kept as exported pure-ish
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
 *
 * Handlers never throw: with retryLimit 0 a throwing handler would park a
 * failed job (and its payload) in the table — instead the handler deletes the
 * job by completing it and marks the row `failed` itself. Handlers re-check
 * row existence first: a row deleted mid-flight aborts the job silently.
 */
import { ProviderError } from "../core/errors";
import { getJobs } from "../core/jobs/registry";
import { createLogger } from "../core/observability/logger";
import { getProviderPort } from "../core/providers/registry";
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
import type { KeyStore } from "../ports/key-store.port";
import type {
  BalanceJobHandler,
  BalanceJobOutput,
  JobsPort,
  KeyBalanceMessage,
  KeyIngestMessage,
  KeyTestMessage,
} from "../ports/jobs.port";
import type { IngestJobHandler, TestJobHandler } from "../ports/jobs.port";

import { getKeyStore } from "../core/keys/registry";

const log = createLogger({ service: "nova-worker", bindings: { domain: "keys" } });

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
