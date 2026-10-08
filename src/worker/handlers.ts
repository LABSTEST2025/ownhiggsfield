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
 *  - catalog handler (catalog-sync queue, Stories 2.2 + 5.1): per provider —
 *      active key resolved by provider (keyId only; keyed providers skip
 *      without one, keyless-catalog providers resolve best-effort so an
 *      authenticated sub-endpoint can use it), decrypt via the vault idiom →
 *      fetchCatalog → replaceProviderCatalog (upsert + modality-scoped
 *      soft-deactivate; an empty snapshot is skipped — a provider listing
 *      zero models is a contract anomaly, not a wipe signal). Never throws;
 *      a failed provider keeps its previous catalog.
 *
 * Handlers never throw: with retryLimit 0 a throwing handler would park a
 * failed job (and its payload) in the table — instead the handler deletes the
 * job by completing it and marks the row `failed` itself. Handlers re-check
 * row existence first: a row deleted mid-flight aborts the job silently.
 */
import { ProviderError, PLAIN_LANGUAGE_ERRORS } from "../core/errors";
import {
  GENERATION_OUTPUT_SAVE_FAILURE_MESSAGE,
  GENERATION_REFERENCE_RESOLVE_FAILURE_MESSAGE,
  GENERATION_TIMEOUT_MESSAGE,
  GENERATION_TIME_BOUND_MS,
  extensionFor,
  POLL_INTERVAL_IMAGE_MS,
  POLL_INTERVAL_VIDEO_MS,
  type GenerationOutputRecord,
  type GenerationRow,
} from "../core/jobs/generation";
import { getGenerations } from "../core/jobs/registry";
import { getStorage } from "../core/storage/registry";
import type { GenerationsPort } from "../ports/generations.port";
import type { StoragePort } from "../ports/storage.port";
import type {
  GenerationCancelJobHandler,
  GenerationCancelJobMessage,
  GenerationJobHandler,
  GenerationJobMessage,
} from "../ports/jobs.port";
import type {
  GenerationReference,
  ProviderOutput,
  ProviderPollResult,
} from "../ports/provider.port";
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
import type {
  CatalogModality,
  CatalogStore,
  ProviderCatalogSnapshot,
} from "../ports/catalog.port";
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
            // Story 6.1 passthrough: unlimited flag + usage counters ride the
            // same job output — still the ONE balance read path (AD-3/AD-10).
            outcome = {
              kind: "balance",
              balanceMicroUsd: report.balanceMicroUsd,
              unlimited: report.unlimited,
              usage: report.usage,
            };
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
 * Providers whose catalog sync runs even WITHOUT a key (the discovery
 * endpoints are public — verified live: OpenRouter GET /api/v1/models
 * 2026-10-03 keyless, GET /api/v1/images/models 2026-10-04 keyless). A key is
 * still resolved BEST-EFFORT for these providers (Story 5.1): OpenRouter's
 * /videos/models authenticates with it when one exists, while /images/models
 * stays keyless (adapter-local pin, NFR-2). Every other provider needs an
 * active key for the sync — WaveSpeed's models endpoint answers 401 keyless.
 */
const KEYLESS_CATALOG_PROVIDERS: ReadonlySet<string> = new Set(["openrouter"]);

/**
 * The modalities a provider's catalog sync is EXPECTED to cover (Story 5.1):
 * a snapshot missing any of them means an endpoint failed (or returned an
 * empty-but-valid payload) inside the adapter — warn (the covered modalities
 * still commit; the uncovered ones keep their previous rows, NFR-1).
 */
const EXPECTED_CATALOG_MODALITIES: Readonly<Record<string, readonly CatalogModality[]>> = {
  openrouter: ["image", "video"],
  wavespeed: ["image"],
};

/**
 * Commit one successful snapshot: empty-snapshot keep-previous rule, replace
 * with the modality-scoped soft-deactivation, partial-coverage warn, and the
 * success info log. Returns true when the snapshot reached the store.
 */
async function commitCatalogSnapshot(
  jobLog: ReturnType<typeof catalogLog.child>,
  catalog: CatalogStore,
  provider: string,
  snapshot: ProviderCatalogSnapshot,
): Promise<boolean> {
  if (snapshot.models.length === 0) {
    jobLog.warn("Empty catalog snapshot — previous catalog kept", { provider });
    return false;
  }
  const expected = EXPECTED_CATALOG_MODALITIES[provider] ?? [];
  const missing = expected.filter((modality) => !snapshot.modalities.includes(modality));
  if (missing.length > 0) {
    // NFR-1 surface: a failing endpoint was isolated inside the adapter — its
    // modality's rows keep their previous state; the covered ones commit.
    jobLog.warn("Partial catalog snapshot — uncovered modalities keep their previous rows", {
      provider,
      missing,
      modalities: [...snapshot.modalities],
    });
  }
  await catalog.replaceProviderCatalog(provider, snapshot.models, snapshot.modalities);
  jobLog.info("Catalog synced", { provider, models: snapshot.models.length, modalities: [...snapshot.modalities] });
  return true;
}

export interface CatalogSyncDeps extends VaultDeps {
  /** Overridable for tests; defaults to the registered port. */
  catalog?: CatalogStore;
}

/**
 * Catalog sync handler (Stories 2.2 + 5.1). Per provider, in `PROVIDER_IDS`
 * order: resolve an active key (keyed providers skip without one; keyless-
 * catalog providers resolve best-effort — null when none) → decrypt via the
 * existing vault idiom → `fetchCatalog(key)` (adapter-level, via the module
 * registry) → `replaceProviderCatalog` (upsert + modality-scoped
 * soft-deactivate).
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
            // Story 5.1: best-effort key resolution — the sync runs keyless
            // when no active key exists, and OpenRouter's /videos/models
            // authenticates with the resolved key when one does (/images/
            // models stays keyless regardless, adapter-local pin, NFR-2).
            let key: string | null = null;
            try {
              const record = await store.findAnyActiveKeyByProvider(provider);
              if (record && record.ciphertext && record.wrappedDataKey) {
                const dataKey = unwrapKey(deps.masterKey, record.wrappedDataKey);
                try {
                  key = decryptSecret(dataKey, record.ciphertext);
                  jobLog.info(
                    "Key resolved best-effort for the catalog sync",
                    vaultAccessMeta({ kind: "unwrap", keyId: record.id, userId: record.userId, jobId: message.jobId }),
                  );
                } finally {
                  zeroize(dataKey);
                }
              }
            } catch (error) {
              // Best-effort ONLY: a vault failure degrades to a keyless sync
              // (the images discovery endpoint stays public), never an abort.
              key = null;
              jobLog.warn("Best-effort key resolution failed — catalog sync continues keyless", { provider, error });
            }
            const snapshot = await providerModule.fetchCatalog(key);
            await commitCatalogSnapshot(jobLog, catalog, provider, snapshot);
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
            await commitCatalogSnapshot(jobLog, catalog, provider, snapshot);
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

// ---------------------------------------------------------------------------
// Generation handlers (Story 2.5, AD-4) — the worker owns EVERY provider call
// and every plaintext key. The generation handler: decrypt (vault idiom) →
// submit → row `running` → bounded poll loop (touch each poll) → outputs
// uploaded to the bucket BEFORE `succeeded` → money mapped from the response
// usage. Never throws (retryLimit 0); a row deleted or already terminal
// aborts the job silently.
// ---------------------------------------------------------------------------

const generationLog = createLogger({ service: "nova-worker", bindings: { domain: "generations" } });

/** French copy for an internal crash — code null (never provider_error). */
export const GENERATION_INTERNAL_FAILURE_MESSAGE =
  "Une erreur interne est survenue pendant la génération. Réessayez.";

export interface GenerationHandlerDeps {
  masterKey: Uint8Array;
  /** Overridable for tests; defaults to the registered ports. */
  store?: KeyStore;
  port?: GenerationsPort;
  storage?: StoragePort;
  /** Test overrides of the core timing constants. */
  pollIntervalImageMs?: number;
  pollIntervalVideoMs?: number;
  timeBoundMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Download one provider output: base64 data: URL or remote URL fetch.
 *  Story 5.4: a `requiresKeyAuth` output (OpenRouter video content URLs —
 *  the adapter flags its own, hexagonally) downloads WITH
 *  `Authorization: Bearer <key>` — the same key the handler already polls
 *  with. Unflagged outputs (WaveSpeed URLs, `data:` b64) never carry the
 *  header: no key reaches a foreign host. */
async function downloadOutput(
  output: ProviderOutput,
  key: string,
): Promise<{ body: Uint8Array; contentType: string }> {
  if (output.url.startsWith("data:")) {
    // The adapter contract (OpenRouter `b64_json`) produces base64 data URLs.
    const match = /^data:([^;,]+);base64,([\s\S]*)$/.exec(output.url);
    if (!match || match[1] === undefined || match[2] === undefined) {
      throw new Error("unsupported data URL — cannot persist the output");
    }
    return {
      body: Uint8Array.from(atob(match[2]), (character) => character.charCodeAt(0)),
      contentType: match[1],
    };
  }
  // The key rides ONLY on adapter-flagged content endpoints — an unflagged
  // URL (WaveSpeed) fetches byte-identically to the pre-5.4 path.
  const headers: Record<string, string> =
    output.requiresKeyAuth === true ? { Authorization: `Bearer ${key}` } : {};
  const response = await fetch(output.url, { signal: AbortSignal.timeout(60_000), headers });
  if (!response.ok) {
    throw new Error(`output download failed with status ${response.status}`);
  }
  const buffer = new Uint8Array(await response.arrayBuffer());
  const headerType = response.headers.get("content-type")?.split(";")[0]?.trim();
  const contentType =
    headerType && headerType !== "" ? headerType : extensionForUrl(output.url);
  return { body: buffer, contentType };
}

/** Content-type fallback by URL extension (the header is missing). */
function extensionForUrl(url: string): string {
  const EXTENSION_TYPES: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    webp: "image/webp",
    gif: "image/gif",
    mp4: "video/mp4",
    webm: "video/webm",
  };
  const extension = url.split("?")[0]?.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_TYPES[extension] ?? "application/octet-stream";
}

/**
 * Downloads every output and uploads it to the bucket BEFORE the `succeeded`
 * transition (outputs exist durably before the row reads completed — AD-4).
 * Object key convention: generations/{userId}/{generationId}/{index}.{ext}.
 */
async function downloadAndUploadOutputs(
  row: GenerationRow,
  outputs: readonly ProviderOutput[],
  storage: StoragePort,
  key: string,
): Promise<GenerationOutputRecord[]> {
  const records: GenerationOutputRecord[] = [];
  for (const [index, output] of outputs.entries()) {
    const { body, contentType } = await downloadOutput(output, key);
    const objectKey = `generations/${row.userId}/${row.id}/${index}.${extensionFor(contentType)}`;
    const { bytes } = await storage.put(objectKey, body, contentType);
    records.push({ key: objectKey, contentType, bytes });
  }
  return records;
}

/** Terminal-write helper that survives a second failure (never throws). */
async function safeTransition(
  port: GenerationsPort,
  generationId: string,
  event: Parameters<GenerationsPort["transition"]>[1],
  jobLog: typeof generationLog,
): Promise<void> {
  try {
    await port.transition(generationId, event);
  } catch (error) {
    jobLog.error("Terminal transition failed — row may need the stale sweep", {
      generationId,
      error,
    });
  }
}

/**
 * The bounded poll loop. Aborts silently when the row is no longer `running`
 * (operator cancelled mid-poll — the cancel handler owns the provider stop).
 */
async function pollUntilTerminal(
  context: {
    row: GenerationRow;
    taskId: string;
    key: string;
    port: GenerationsPort;
    storage: StoragePort;
    deps: GenerationHandlerDeps;
    jobLog: typeof generationLog;
  },
): Promise<void> {
  const { row, taskId, key, port, storage, deps, jobLog } = context;
  const providerPort = getProviderPort(row.provider);
  const interval =
    row.kind === "video"
      ? (deps.pollIntervalVideoMs ?? POLL_INTERVAL_VIDEO_MS)
      : (deps.pollIntervalImageMs ?? POLL_INTERVAL_IMAGE_MS);
  const timeBoundMs = deps.timeBoundMs ?? GENERATION_TIME_BOUND_MS;
  const deadline = Date.now() + timeBoundMs;

  while (Date.now() < deadline) {
    await sleep(interval);
    let result: ProviderPollResult;
    try {
      result = await providerPort.poll(taskId, key);
    } catch (error) {
      if (error instanceof ProviderError) {
        jobLog.warn("Generation poll failed — classified provider error", {
          code: error.code,
          providerMessage: error.providerMessage,
        });
        await port.transition(row.id, {
          kind: "failed",
          code: error.code,
          plainMessage: error.plainMessage,
          usage: null,
        });
        return;
      }
      throw error; // internal — the outer catch classifies with code null
    }

    if (result.status === "completed") {
      // Upload outputs FIRST — the row only reads completed once they are
      // durable in the bucket. A save failure keeps the money rules applied.
      let outputs: GenerationOutputRecord[];
      try {
        outputs = await downloadAndUploadOutputs(row, result.outputs.outputs, storage, key);
      } catch (error) {
        jobLog.error("Output download/upload failed — row failed, money rules applied", {
          generationId: row.id,
          error,
        });
        await port.transition(row.id, {
          kind: "failed",
          code: null,
          plainMessage: GENERATION_OUTPUT_SAVE_FAILURE_MESSAGE,
          usage: result.usageCost,
        });
        return;
      }
      await port.transition(row.id, { kind: "succeeded", outputs, usage: result.usageCost });
      return;
    }
    if (result.status === "failed") {
      // A provider-declared failure (not an exception) — classified as
      // provider_error; the response usage still records the money.
      await port.transition(row.id, {
        kind: "failed",
        code: "provider_error",
        plainMessage: PLAIN_LANGUAGE_ERRORS.provider_error,
        usage: result.usageCost,
      });
      return;
    }
    if (result.status === "cancelled") {
      await port.transition(row.id, { kind: "cancelled" });
      return;
    }
    // queued/running — touch the row each poll; the fresh row doubles as the
    // abort signal (operator cancelled → the cancel handler owns the stop).
    const touched = await port.touch(row.id);
    if (!touched || touched.status !== "running") {
      jobLog.info("Generation poll aborted — row no longer running", {
        generationId: row.id,
        status: touched?.status ?? "deleted",
      });
      return;
    }
  }
  // In-handler bound exhausted: failed (not hung), money possibly spent
  // stays on the row for reconciliation.
  await port.transition(row.id, {
    kind: "failed",
    code: null,
    plainMessage: GENERATION_TIMEOUT_MESSAGE,
    usage: null,
  });
}

/**
 * Story 5.5 — the neutral reference carriage (Design Notes — "Why
 * bytes-in-request over key-in-request"): the worker (which holds the
 * storage port) resolves the row's recorded reference bucket keys into raw
 * bytes and rides them on the request; the adapter composes the wire form
 * (`data:` URL under `input_references` / the frame keys) and stays
 * storage-blind. A missing/unreadable object throws — the caller fails the
 * row (the reference was validated at launch; a vanished bucket object is
 * an internal failure).
 */
async function resolveGenerationReferences(
  row: GenerationRow,
  storage: StoragePort,
): Promise<GenerationReference[]> {
  const resolved: GenerationReference[] = [];
  for (const reference of row.references) {
    const stored = await storage.get(reference.key);
    if (stored === null) {
      throw new Error(`generation reference object not found in storage: ${reference.key}`);
    }
    resolved.push({ slot: reference.slot, contentType: stored.contentType, bytes: stored.bytes });
  }
  return resolved;
}

export function createGenerationHandler(deps: GenerationHandlerDeps): GenerationJobHandler {
  const store = deps.store ?? getKeyStore();
  const port = deps.port ?? getGenerations();
  const storage = deps.storage ?? getStorage();
  return async (batch: GenerationJobMessage[]): Promise<void> => {
    for (const message of batch) {
      const { jobId, payload } = message;
      const jobLog = generationLog.child({ jobId, generationId: payload.generationId });
      try {
        const row = await port.get(payload.generationId);
        if (!row) {
          jobLog.info("Generation job aborted — row no longer exists");
          continue;
        }
        if (row.status !== "queued") {
          jobLog.info(`Generation job aborted — row already ${row.status}`);
          continue;
        }
        const record = await store.getEncryptedRecord(payload.keyId);
        if (!record || !record.ciphertext || !record.wrappedDataKey) {
          // Key deleted or never ingested mid-flight — a launch without its
          // key can never submit.
          jobLog.warn("Generation job aborted — key record missing");
          await port.transition(row.id, {
            kind: "failed",
            code: "key_invalid",
            plainMessage: PLAIN_LANGUAGE_ERRORS.key_invalid,
            usage: null,
          });
          continue;
        }
        const dataKey = unwrapKey(deps.masterKey, record.wrappedDataKey);
        try {
          const key = decryptSecret(dataKey, record.ciphertext);
          jobLog.info(
            "Key decrypted for the generation submit",
            vaultAccessMeta({ kind: "unwrap", keyId: payload.keyId, userId: row.userId, jobId }),
          );
          let taskId: string;
          // Story 5.5: the launch's references resolve to bytes BEFORE submit
          // (the row recorded the bucket keys at launch). A storage failure
          // is an internal failure — the row fails with the French copy, the
          // provider is never called with a partial reference set.
          const references = await resolveGenerationReferences(row, storage).catch((error) => {
            jobLog.error("Reference resolution failed — row failed, provider not called", {
              generationId: row.id,
              error,
            });
            return null;
          });
          if (references === null) {
            await port.transition(row.id, {
              kind: "failed",
              code: null,
              plainMessage: GENERATION_REFERENCE_RESOLVE_FAILURE_MESSAGE,
              usage: null,
            });
            continue;
          }
          try {
            taskId = await getProviderPort(row.provider).submit(
              {
                kind: row.kind,
                providerModelId: row.providerModelId,
                prompt: row.prompt,
                params: row.params,
                ...(references.length > 0 ? { references } : {}),
              },
              key,
            );
          } catch (error) {
            if (error instanceof ProviderError) {
        jobLog.warn("Generation submit failed — classified provider error", {
                code: error.code,
                providerMessage: error.providerMessage,
              });
              await port.transition(row.id, {
                kind: "failed",
                code: error.code,
                plainMessage: error.plainMessage,
                usage: null,
              });
              continue;
            }
            throw error; // internal — outer catch
          }
          await port.transition(row.id, { kind: "running", providerTaskId: taskId, at: new Date() });
          // Cancel-during-submit race: the guarded transition no-ops when the
          // operator cancelled while the submit was in flight — stop the
          // provider task best-effort so a submitted task never runs unrecorded.
          const runningRow = await port.get(row.id);
          if (!runningRow || runningRow.status !== "running") {
            jobLog.info("Row no longer running after submit — best-effort provider stop", {
              generationId: row.id,
              status: runningRow?.status ?? "deleted",
            });
            try {
              await getProviderPort(row.provider).cancel(taskId, key);
            } catch (cancelError) {
              jobLog.warn("Provider cancel failed after the cancel race", {
                generationId: row.id,
                cancelError,
              });
            }
            continue;
          }
          await pollUntilTerminal({
            row: runningRow,
            taskId,
            key,
            port,
            storage,
            deps,
            jobLog,
          });
        } finally {
          zeroize(dataKey);
        }
      } catch (error) {
        // Never throws: the internal crash is classified with code null (the
        // port's contract — null = internal failure, never provider_error).
        jobLog.error("Generation job crashed — internal failure", { error });
        await safeTransition(
          port,
          payload.generationId,
          {
            kind: "failed",
            code: null,
            plainMessage: GENERATION_INTERNAL_FAILURE_MESSAGE,
            usage: null,
          },
          jobLog,
        );
      }
    }
  };
}

/**
 * Generation-cancel handler (Story 2.5): the row was committed `cancelled`
 * BEFORE the job was sent — the handler decrypts the key (vault idiom) and
 * stops the provider task best-effort. A provider cancel failure never blocks
 * anything: the row is already terminal. Never throws.
 */
export function createGenerationCancelHandler(deps: {
  masterKey: Uint8Array;
  store?: KeyStore;
  port?: GenerationsPort;
}): GenerationCancelJobHandler {
  const store = deps.store ?? getKeyStore();
  const port = deps.port ?? getGenerations();
  return async (batch: GenerationCancelJobMessage[]): Promise<void> => {
    for (const message of batch) {
      const { jobId, payload } = message;
      const jobLog = generationLog.child({ jobId, generationId: payload.generationId });
      try {
        const row = await port.get(payload.generationId);
        if (!row || row.status !== "cancelled") {
          jobLog.info(
            "Generation-cancel job aborted — row not cancelled (already terminal or gone)",
            { status: row?.status ?? "deleted" },
          );
          continue;
        }
        const record = await store.getEncryptedRecord(payload.keyId);
        if (!record || !record.ciphertext || !record.wrappedDataKey) {
          jobLog.warn("Generation-cancel job aborted — key record missing");
          continue;
        }
        const dataKey = unwrapKey(deps.masterKey, record.wrappedDataKey);
        try {
          const key = decryptSecret(dataKey, record.ciphertext);
          jobLog.info(
            "Key decrypted for the generation cancel",
            vaultAccessMeta({ kind: "unwrap", keyId: payload.keyId, userId: row.userId, jobId }),
          );
          try {
            await getProviderPort(row.provider).cancel(payload.providerTaskId, key);
          } catch (cancelError) {
            jobLog.warn("Provider cancel failed — the row stays cancelled", {
              generationId: payload.generationId,
              cancelError,
            });
          }
        } finally {
          zeroize(dataKey);
        }
      } catch (error) {
        jobLog.error("Generation-cancel job crashed", { error });
      }
    }
  };
}
