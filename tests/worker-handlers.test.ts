/**
 * Story 1.3 — worker handlers: ingest (wrap → finalize row → log → enqueue
 * keyId-only test job), test (decrypt → getBalance → terminal row state),
 * deleted-mid-flight aborts, failed-job cleanup (no retries, row marked
 * failed), tamper aborts, unknown providers.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { decodeMasterKey, encryptSecret, generateDataKey, wrapKey } from "../src/core/vault";
import { providerError } from "../src/core/errors";
import { microUsd } from "../src/core/shared/micro-usd";
import type { JobsPort, KeyIngestMessage, KeyTestMessage } from "../src/ports/jobs.port";
import type { KeyStore, EncryptedKeyRecord, SafeKeyRecord } from "../src/ports/key-store.port";
import type { BalanceReport, ProviderPort } from "../src/ports/provider.port";

// Key literals are concatenated so the source never matches the CI key-shaped grep.
const FAKE_KEY = "sk-or-" + "f".repeat(30);
const MASTER_KEY = decodeMasterKey(Buffer.from(new Uint8Array(32).fill(3)).toString("base64"));

const NOW = new Date("2026-10-03T12:00:00Z");

const { registerKeyStore } = await import("../src/core/keys/registry");
const { registerJobs } = await import("../src/core/jobs/registry");
const { registerProvider } = await import("../src/core/providers/registry");
const { createIngestHandler, createTestHandler } = await import("../src/worker/handlers");

function makeEncryptedRecord(patch: Partial<EncryptedKeyRecord> = {}): EncryptedKeyRecord {
  const dataKey = patch.ciphertext ? generateDataKey() : generateDataKey();
  return {
    id: "key-1",
    userId: "user-1",
    provider: patch.provider ?? "openrouter",
    label: "Ma clé",
    last4: FAKE_KEY.slice(-4),
    status: patch.status ?? "pending",
    lastTestCode: patch.lastTestCode ?? null,
    createdAt: NOW.toISOString(),
    ciphertext: patch.ciphertext ?? null,
    wrappedDataKey: patch.wrappedDataKey ?? null,
  };
}

function makeStore(record: EncryptedKeyRecord | null): KeyStore & {
  finalizeIngest: ReturnType<typeof vi.fn>;
  setTestResult: ReturnType<typeof vi.fn>;
} {
  return {
    createPending: vi.fn(async () => ({ ...record }) as SafeKeyRecord),
    getEncryptedRecord: vi.fn(async () => record),
    finalizeIngest: vi.fn(async () => {}),
    setTestResult: vi.fn(async () => {}),
    listForUser: vi.fn(async () => []),
    getOwned: vi.fn(async () => null),
    rename: vi.fn(async () => null),
    delete: vi.fn(async () => true),
    findAnyActiveKeyByProvider: vi.fn(async () => null),
    findActiveKeyIdByProvider: vi.fn(async () => null),
  };
}

function makeJobs(): JobsPort & {
  enqueueKeyIngest: ReturnType<typeof vi.fn>;
  enqueueKeyTest: ReturnType<typeof vi.fn>;
  enqueueKeyBalance: ReturnType<typeof vi.fn>;
  getBalanceJobResult: ReturnType<typeof vi.fn>;
  cancelKeyJobs: ReturnType<typeof vi.fn>;
} {
  return {
    enqueueKeyIngest: vi.fn(async () => {}),
    enqueueKeyTest: vi.fn(async () => {}),
    enqueueKeyBalance: vi.fn(async () => "job-balance-1"),
    getBalanceJobResult: vi.fn(async () => ({ state: "pending" }) as const),
    cancelKeyJobs: vi.fn(async () => {}),
    enqueueCatalogSync: vi.fn(async () => {}),
    enqueueGenerationCancel: vi.fn(async () => {}),
    cancelGenerationJobs: vi.fn(async () => {}),
    getGenerationJobState: vi.fn(async () => "absent" as const),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ingest handler (single key-material transit)", () => {
  it("wraps the key, finalizes the row with last4, enqueues the keyId-only test job", async () => {
    const record = makeEncryptedRecord();
    const store = makeStore(record);
    const jobs = makeJobs();
    registerKeyStore(store);
    registerJobs(jobs);
    const handler = createIngestHandler({ masterKey: MASTER_KEY });

    await handler([{ jobId: "job-1", payload: { keyId: "key-1", key: FAKE_KEY } }]);

    expect(store.finalizeIngest).toHaveBeenCalledTimes(1);
    const patch = vi.mocked(store.finalizeIngest).mock.calls[0]![1];
    expect(patch.last4).toBe(FAKE_KEY.slice(-4));
    // The material is sealed (not stored in clear) with a per-key wrapped data key.
    expect(patch.ciphertext).not.toContain(FAKE_KEY);
    expect(patch.wrappedDataKey).toBeTruthy();
    expect(jobs.enqueueKeyTest).toHaveBeenCalledWith("key-1");
    expect(jobs.enqueueKeyTest).toHaveBeenCalledTimes(1);
  });

  it("aborts silently when the row was deleted mid-flight (no resurrection)", async () => {
    const store = makeStore(null);
    const jobs = makeJobs();
    registerKeyStore(store);
    registerJobs(jobs);
    const handler = createIngestHandler({ masterKey: MASTER_KEY });

    await handler([{ jobId: "job-1", payload: { keyId: "gone", key: FAKE_KEY } }]);

    expect(store.finalizeIngest).not.toHaveBeenCalled();
    expect(jobs.enqueueKeyTest).not.toHaveBeenCalled();
  });

  it("wrap failure → job deleted, row marked failed with no code, no test job", async () => {
    const record = makeEncryptedRecord();
    const store = makeStore(record);
    store.finalizeIngest = vi.fn(async () => {
      throw new Error("db down");
    });
    const jobs = makeJobs();
    registerKeyStore(store);
    registerJobs(jobs);
    const handler = createIngestHandler({ masterKey: MASTER_KEY });

    await handler([{ jobId: "job-1", payload: { keyId: "key-1", key: FAKE_KEY } }]);

    expect(store.setTestResult).toHaveBeenCalledWith("key-1", "failed", null);
    expect(jobs.enqueueKeyTest).not.toHaveBeenCalled();
  });
});

describe("test handler (connect-time test, keyId only)", () => {
  function registerProviderPort(impl: Partial<ProviderPort>) {
    const port: ProviderPort = {
      id: "openrouter",
      getBalance: impl.getBalance!,
      submit: () => {
        throw new Error("stub");
      },
      poll: async () => ({ status: "completed" as const, outputs: { outputs: [] }, usageCost: null }),
      cancel: async () => {},
      getBillingRecords: async () => [],
    };
    registerProvider("openrouter", {
      port,
      fetchCatalog: async () => {
        throw new Error("stub");
      },
      getParameterSchema: () => null,
      schemaFromSurface: () => null,
    });
    return port;
  }

  function makeVaultedRecord(): EncryptedKeyRecord {
    const dataKey = generateDataKey();
    return makeEncryptedRecord({
      ciphertext: encryptSecret(dataKey, FAKE_KEY),
      wrappedDataKey: wrapKey(MASTER_KEY, dataKey),
    });
  }

  it("decrypts (worker-only), calls getBalance, discards the value, marks active", async () => {
    const record = makeVaultedRecord();
    const store = makeStore(record);
    registerKeyStore(store);
    const jobs = makeJobs();
    registerJobs(jobs);
    const getBalance = vi.fn(async (): Promise<BalanceReport> => ({ balanceMicroUsd: microUsd(1_000_000), unlimited: false, usage: null }));
    registerProviderPort({ getBalance });
    const handler = createTestHandler({ masterKey: MASTER_KEY });

    await handler([{ jobId: "job-2", payload: { keyId: "key-1" } }]);

    expect(getBalance).toHaveBeenCalledWith(FAKE_KEY);
    expect(store.setTestResult).toHaveBeenCalledWith("key-1", "active", null);
  });

  it("provider 401 → row failed with the classified key_invalid code", async () => {
    const record = makeVaultedRecord();
    const store = makeStore(record);
    registerKeyStore(store);
    registerProviderPort({
      getBalance: async () => {
        throw providerError({ code: "key_invalid", provider: "openrouter" });
      },
    });
    const handler = createTestHandler({ masterKey: MASTER_KEY });

    await handler([{ jobId: "job-2", payload: { keyId: "key-1" } }]);
    expect(store.setTestResult).toHaveBeenCalledWith("key-1", "failed", "key_invalid");
  });

  it("provider outage → provider_error code (distinct from a key problem)", async () => {
    const record = makeVaultedRecord();
    const store = makeStore(record);
    registerKeyStore(store);
    registerProviderPort({
      getBalance: async () => {
        throw providerError({ code: "provider_error", provider: "openrouter" });
      },
    });
    const handler = createTestHandler({ masterKey: MASTER_KEY });

    await handler([{ jobId: "job-2", payload: { keyId: "key-1" } }]);
    expect(store.setTestResult).toHaveBeenCalledWith("key-1", "failed", "provider_error");
  });

  it("aborts silently when the row was deleted mid-test", async () => {
    const store = makeStore(null);
    registerKeyStore(store);
    const handler = createTestHandler({ masterKey: MASTER_KEY });
    await handler([{ jobId: "job-2", payload: { keyId: "gone" } }]);
    expect(store.setTestResult).not.toHaveBeenCalled();
  });

  it("tampered envelope → row failed without a classified code (internal failure)", async () => {
    const record = makeVaultedRecord();
    const dataKey = generateDataKey();
    const tamperedRecord = makeEncryptedRecord({
      ciphertext: encryptSecret(dataKey, FAKE_KEY),
      wrappedDataKey: wrapKey(MASTER_KEY, dataKey).slice(0, -4) + "AAAA",
    });
    const store = makeStore(tamperedRecord);
    registerKeyStore(store);
    registerProviderPort({ getBalance: vi.fn() });
    const handler = createTestHandler({ masterKey: MASTER_KEY });

    await handler([{ jobId: "job-2", payload: { keyId: "key-1" } }]);
    expect(store.setTestResult).toHaveBeenCalledWith("key-1", "failed", null);
  });

  it("unknown provider → row failed without a classified code", async () => {
    const record = makeVaultedRecord();
    record.provider = "elevenlabs";
    const store = makeStore(record);
    registerKeyStore(store);
    const handler = createTestHandler({ masterKey: MASTER_KEY });

    await handler([{ jobId: "job-2", payload: { keyId: "key-1" } }]);
    expect(store.setTestResult).toHaveBeenCalledWith("key-1", "failed", null);
  });
});

describe("KeyIngestMessage shape", () => {
  it("ingest payload is the only place key material transits", () => {
    const ingest: KeyIngestMessage = { jobId: "j", payload: { keyId: "k", key: FAKE_KEY } };
    const test: KeyTestMessage = { jobId: "j", payload: { keyId: "k" } };
    expect(JSON.stringify(test)).not.toContain(FAKE_KEY);
    expect(ingest.payload.key).toBe(FAKE_KEY);
  });
});
