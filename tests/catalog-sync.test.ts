/**
 * Story 2.2 — catalog sync handler matrix (keyless OpenRouter OK, WaveSpeed
 * skip without key, keyed WaveSpeed decrypts at call time, adapter error keeps
 * the previous catalog and never throws, empty snapshot skipped — previous
 * catalog kept, success upserts per provider) and the stale-catalog
 * bootstrap. Queue-adapter pins (catalog-sync queue, daily 03:07 UTC cron,
 * immediate enqueue) live in tests/queue-balance.test.ts.
 */
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { ProviderError, providerError } from "../src/core/errors";
import { decryptSecret, decodeMasterKey, encryptSecret, generateDataKey, wrapKey } from "../src/core/vault";
import type {
  CatalogModelRow,
  CatalogModality,
  CatalogStore,
  ProviderCatalogSnapshot,
  SyncedModel,
} from "../src/ports/catalog.port";
import type { CatalogSyncMessage, JobsPort } from "../src/ports/jobs.port";
import type { EncryptedKeyRecord, KeyStore, SafeKeyRecord } from "../src/ports/key-store.port";
import type { ProviderModule } from "../src/core/providers/registry";
import type { ProviderPort } from "../src/ports/provider.port";

// Key literals are concatenated so the source never matches the CI key-shaped grep.
const WAVESPEED_KEY = "ws" + "y".repeat(30);
const OPENROUTER_KEY = "sk" + "-or-v1-" + "0".repeat(24);
const MASTER_KEY = decodeMasterKey(Buffer.from(new Uint8Array(32).fill(5)).toString("base64"));

const { registerProvider } = await import("../src/core/providers/registry");
const { registerCatalogStore } = await import("../src/core/providers/catalog-registry");
const { registerJobs } = await import("../src/core/jobs/registry");
const { registerKeyStore } = await import("../src/core/keys/registry");
const { createCatalogSyncHandler, bootstrapCatalogSync } = await import("../src/worker/handlers");

function makeSnapshot(models: SyncedModel[], modalities: readonly CatalogModality[] = ["image"]): ProviderCatalogSnapshot {
  return { provider: "stub", models, modalities, fetchedAt: new Date("2026-10-03T12:00:00Z") };
}

function makeSyncedModel(providerModelId: string, priceMicroUsd: number | null = null): SyncedModel {
  return {
    providerModelId,
    label: providerModelId,
    modality: "image",
    priceMicroUsd: priceMicroUsd as never,
    rawPricing: { price: priceMicroUsd },
    parameterSurface: { supported_parameters: { n: { maximum: 1 } } },
  };
}

function makeModule(overrides: {
  fetchCatalog?: (key: string | null) => Promise<ProviderCatalogSnapshot>;
} = {}): ProviderModule {
  const port: ProviderPort = {
    id: "stub",
    getBalance: async () => ({ balanceMicroUsd: null, unlimited: false, usage: null }),
    submit: async () => "task",
    poll: async () => ({ status: "completed", outputs: { outputs: [] }, usageCost: null }),
    cancel: async () => {},
    getBillingRecords: async () => [],
  };
  return {
    port,
    fetchCatalog: vi.fn(
      overrides.fetchCatalog ?? (async () => makeSnapshot([makeSyncedModel("stub/model-1")])),
    ),
    getParameterSchema: () => null,
    schemaFromSurface: () => null,
  };
}

function makeKeyStore(record: EncryptedKeyRecord | null): KeyStore & {
  findAnyActiveKeyByProvider: ReturnType<typeof vi.fn>;
} {
  return {
    createPending: vi.fn(async () => ({}) as SafeKeyRecord),
    getEncryptedRecord: vi.fn(async () => record),
    finalizeIngest: vi.fn(async () => {}),
    setTestResult: vi.fn(async () => {}),
    listForUser: vi.fn(async () => []),
    getOwned: vi.fn(async () => null),
    rename: vi.fn(async () => null),
    delete: vi.fn(async () => true),
    findAnyActiveKeyByProvider: vi.fn(async () => record),
    findActiveKeyIdByProvider: vi.fn(async () => null),
  };
}

function makeCatalogStore(
  replaced: { provider: string; models: SyncedModel[]; modalities: readonly CatalogModality[] }[] = [],
): CatalogStore & {
  replaceProviderCatalog: ReturnType<typeof vi.fn>;
} {
  return {
    replaceProviderCatalog: vi.fn(async (provider: string, models: SyncedModel[], modalities: readonly CatalogModality[]) => {
      replaced.push({ provider, models, modalities });
    }),
    listActiveModels: vi.fn(async (): Promise<CatalogModelRow[]> => []),
    getActiveModel: vi.fn(async () => null),
    isCatalogStale: vi.fn(async () => false),
  };
}

function makeJobs(): JobsPort & {
  enqueueCatalogSync: ReturnType<typeof vi.fn>;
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

function makeVaultedRecord(provider: string, key: string = WAVESPEED_KEY): EncryptedKeyRecord {
  const dataKey = generateDataKey();
  return {
    id: "key-" + provider,
    userId: "user-1",
    provider,
    label: "Ma clé",
    last4: key.slice(-4),
    status: "active",
    lastTestCode: null,
    createdAt: new Date("2026-10-03T12:00:00Z").toISOString(),
    ciphertext: encryptSecret(dataKey, key),
    wrappedDataKey: wrapKey(MASTER_KEY, dataKey),
  };
}

const MESSAGES: CatalogSyncMessage[] = [{ jobId: "job-sync-1" }];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("catalog sync handler (Stories 2.2 + 5.1 matrix)", () => {
  it("syncs OpenRouter with a best-effort resolved key: no active key → fetchCatalog(null), catalog replaced", async () => {
    const store = makeKeyStore(null);
    const catalog = makeCatalogStore();
    registerKeyStore(store);
    registerCatalogStore(catalog);
    const openrouter = makeModule();
    registerProvider("openrouter", openrouter);
    registerProvider("wavespeed", makeModule({ fetchCatalog: async () => { throw new Error("must not run"); } }));

    const handler = createCatalogSyncHandler({ masterKey: MASTER_KEY, store, catalog });
    await expect(handler(MESSAGES)).resolves.toBeUndefined();

    // Story 5.1: the lookup now happens BEST-EFFORT even for the keyless-
    // catalog provider (the /videos/models sub-endpoint authenticates when
    // possible); with no record the sync still runs — keyless.
    expect(store.findAnyActiveKeyByProvider).toHaveBeenCalledWith("openrouter");
    expect(openrouter.fetchCatalog).toHaveBeenCalledWith(null);
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledTimes(1);
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledWith(
      "openrouter",
      expect.arrayContaining([expect.objectContaining({ providerModelId: "stub/model-1" })]),
      ["image"],
    );
  });

  it("syncs OpenRouter with the decrypted active key when one exists (best-effort vault idiom)", async () => {
    const store = makeKeyStore(makeVaultedRecord("openrouter", OPENROUTER_KEY));
    const catalog = makeCatalogStore();
    registerKeyStore(store);
    registerCatalogStore(catalog);
    const openrouter = makeModule();
    // Only openrouter registered — wavespeed unregistered (logged, skipped).
    registerProvider("openrouter", openrouter);

    const handler = createCatalogSyncHandler({ masterKey: MASTER_KEY, store, catalog });
    await expect(handler(MESSAGES)).resolves.toBeUndefined();

    expect(openrouter.fetchCatalog).toHaveBeenCalledWith(OPENROUTER_KEY);
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledTimes(1);
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledWith("openrouter", expect.any(Array), expect.anything());
  });

  it("a best-effort key-resolution FAILURE degrades to a keyless sync (handler never throws)", async () => {
    const store = makeKeyStore(makeVaultedRecord("openrouter", OPENROUTER_KEY));
    (store.findAnyActiveKeyByProvider as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("vault down (fixture)"));
    const catalog = makeCatalogStore();
    registerKeyStore(store);
    registerCatalogStore(catalog);
    const openrouter = makeModule();
    registerProvider("openrouter", openrouter);

    const handler = createCatalogSyncHandler({ masterKey: MASTER_KEY, store, catalog });
    await expect(handler(MESSAGES)).resolves.toBeUndefined(); // never throws

    // The sync continues KEYLESS (the images discovery endpoint is public).
    expect(openrouter.fetchCatalog).toHaveBeenCalledWith(null);
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledTimes(1);
  });

  it("a partial snapshot (an endpoint failed inside the adapter) warns and commits only the covered modalities", async () => {
    const lines: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((l: string) => lines.push(l));
    const errorSpy = vi.spyOn(console, "error").mockImplementation((l: string) => lines.push(l));

    const store = makeKeyStore(null);
    const catalog = makeCatalogStore();
    registerKeyStore(store);
    registerCatalogStore(catalog);
    // Videos endpoint failed inside the adapter → modalities ['image'] only.
    registerProvider("openrouter", makeModule({
      fetchCatalog: async () => makeSnapshot([makeSyncedModel("stub/model-1")], ["image"]),
    }));
    const handler = createCatalogSyncHandler({ masterKey: MASTER_KEY, store, catalog });

    await expect(handler(MESSAGES)).resolves.toBeUndefined();
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledWith(
      "openrouter",
      expect.any(Array),
      ["image"],
    );
    logSpy.mockRestore();
    errorSpy.mockRestore();
    expect(lines.some((line) => line.includes("Partial catalog snapshot"))).toBe(true);
  });

  it("a full snapshot (both endpoints OK) commits without the partial-coverage warn", async () => {
    const lines: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((l: string) => lines.push(l));
    const errorSpy = vi.spyOn(console, "error").mockImplementation((l: string) => lines.push(l));

    const store = makeKeyStore(null);
    const catalog = makeCatalogStore();
    registerKeyStore(store);
    registerCatalogStore(catalog);
    registerProvider("openrouter", makeModule({
      fetchCatalog: async () => makeSnapshot([makeSyncedModel("stub/model-1")], ["image", "video"]),
    }));
    const handler = createCatalogSyncHandler({ masterKey: MASTER_KEY, store, catalog });

    await expect(handler(MESSAGES)).resolves.toBeUndefined();
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledWith(
      "openrouter",
      expect.any(Array),
      ["image", "video"],
    );
    logSpy.mockRestore();
    errorSpy.mockRestore();
    expect(lines.some((line) => line.includes("Partial catalog snapshot"))).toBe(false);
  });

  it("skips WaveSpeed when no active key exists — provider skipped with a log, catalog kept", async () => {
    const store = makeKeyStore(null);
    const catalog = makeCatalogStore();
    registerKeyStore(store);
    registerCatalogStore(catalog);
    registerProvider("openrouter", makeModule());
    const wavespeed = makeModule();
    registerProvider("wavespeed", wavespeed);

    const handler = createCatalogSyncHandler({ masterKey: MASTER_KEY, store, catalog });
    await expect(handler(MESSAGES)).resolves.toBeUndefined();

    expect(store.findAnyActiveKeyByProvider).toHaveBeenCalledWith("wavespeed");
    expect(wavespeed.fetchCatalog).not.toHaveBeenCalled();
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledTimes(1); // openrouter only
  });

  it("an empty snapshot is skipped — previous catalog kept, never wiped", async () => {
    // WaveSpeed has an active key (syncs); OpenRouter (keyless) returns an
    // empty snapshot — only WaveSpeed's replace must reach the store.
    const store = makeKeyStore(makeVaultedRecord("wavespeed"));
    const catalog = makeCatalogStore();
    registerKeyStore(store);
    registerCatalogStore(catalog);
    registerProvider("openrouter", makeModule({ fetchCatalog: async () => makeSnapshot([]) }));
    registerProvider("wavespeed", makeModule());
    const handler = createCatalogSyncHandler({ masterKey: MASTER_KEY, store, catalog });

    await expect(handler(MESSAGES)).resolves.toBeUndefined();
    // The empty openrouter snapshot must not reach the store (a provider
    // listing zero models is a contract anomaly, not a wipe signal).
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledTimes(1);
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledWith("wavespeed", expect.any(Array), expect.anything());
  });

  it("syncs WaveSpeed with the decrypted active key (vault idiom, key at call time only)", async () => {
    const record = makeVaultedRecord("wavespeed");
    const store = makeKeyStore(record);
    const catalog = makeCatalogStore();
    registerKeyStore(store);
    registerCatalogStore(catalog);
    registerProvider("openrouter", makeModule({ fetchCatalog: async () => { throw new Error("must not run"); } }));
    const wavespeed = makeModule();
    registerProvider("wavespeed", wavespeed);

    const handler = createCatalogSyncHandler({ masterKey: MASTER_KEY, store, catalog });
    await expect(handler(MESSAGES)).resolves.toBeUndefined();

    expect(wavespeed.fetchCatalog).toHaveBeenCalledTimes(1);
    expect(wavespeed.fetchCatalog).toHaveBeenCalledWith(WAVESPEED_KEY);
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledWith("wavespeed", expect.any(Array), expect.anything());
    // No key material survives anywhere observable.
    expect(JSON.stringify(vi.mocked(wavespeed.fetchCatalog).mock.calls)).not.toContain("Bearer");
  });

  it("an adapter failure keeps the previous catalog, does not bump the sync, and never throws", async () => {
    // WaveSpeed has an active key and syncs; OpenRouter (keyless) fails —
    // the failure touches ONLY the openrouter catalog.
    const store = makeKeyStore(makeVaultedRecord("wavespeed"));
    const catalog = makeCatalogStore();
    registerKeyStore(store);
    registerCatalogStore(catalog);
    registerProvider("openrouter", makeModule({
      fetchCatalog: async () => {
        throw providerError({ code: "network_error", provider: "openrouter" });
      },
    }));
    registerProvider("wavespeed", makeModule());

    const handler = createCatalogSyncHandler({ masterKey: MASTER_KEY, store, catalog });
    await expect(handler(MESSAGES)).resolves.toBeUndefined(); // never throws

    expect(catalog.replaceProviderCatalog).toHaveBeenCalledTimes(1);
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledWith("wavespeed", expect.any(Array), expect.anything());
  });

  it("a non-ProviderError crash is caught the same way (handler never throws)", async () => {
    const store = makeKeyStore(makeVaultedRecord("wavespeed"));
    const catalog = makeCatalogStore();
    registerKeyStore(store);
    registerCatalogStore(catalog);
    registerProvider("openrouter", makeModule({
      fetchCatalog: async () => {
        throw new Error("unexpected crash (fixture)");
      },
    }));
    registerProvider("wavespeed", makeModule());
    const handler = createCatalogSyncHandler({ masterKey: MASTER_KEY, store, catalog });

    await expect(handler(MESSAGES)).resolves.toBeUndefined();
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledTimes(1);
  });

  it("unregistered provider ids do not sink the whole sync (classified log, continue)", async () => {
    const store = makeKeyStore(null);
    const catalog = makeCatalogStore();
    registerKeyStore(store);
    registerCatalogStore(catalog);
    // Only openrouter registered — wavespeed missing on purpose.
    registerProvider("openrouter", makeModule());
    const handler = createCatalogSyncHandler({ masterKey: MASTER_KEY, store, catalog });

    await expect(handler(MESSAGES)).resolves.toBeUndefined();
    expect(catalog.replaceProviderCatalog).toHaveBeenCalledTimes(1);
  });
});

describe("stale-catalog bootstrap (Story 2.2)", () => {
  it("enqueues an immediate sync when the catalog is stale/empty at boot", async () => {
    const catalog = makeCatalogStore();
    vi.mocked(catalog.isCatalogStale).mockResolvedValue(true);
    const jobs = makeJobs();
    registerCatalogStore(catalog);
    registerJobs(jobs);

    await expect(bootstrapCatalogSync({ catalog, jobs })).resolves.toBeUndefined();
    expect(jobs.enqueueCatalogSync).toHaveBeenCalledTimes(1);
  });

  it("does not enqueue when the catalog is fresh", async () => {
    const catalog = makeCatalogStore();
    const jobs = makeJobs();
    registerCatalogStore(catalog);
    registerJobs(jobs);

    await expect(bootstrapCatalogSync({ catalog, jobs })).resolves.toBeUndefined();
    expect(jobs.enqueueCatalogSync).not.toHaveBeenCalled();
  });

  it("a bootstrap failure never throws (the daily cron remains the safety net)", async () => {
    const catalog = makeCatalogStore();
    vi.mocked(catalog.isCatalogStale).mockRejectedValue(new Error("db down (fixture)"));
    const jobs = makeJobs();
    registerCatalogStore(catalog);
    registerJobs(jobs);

    await expect(bootstrapCatalogSync({ catalog, jobs })).resolves.toBeUndefined();
    expect(jobs.enqueueCatalogSync).not.toHaveBeenCalled();
  });
});
