/**
 * Story 2.7 — the cost-reconciliation leg (core/jobs/reconciliation.ts) over
 * fake ports: match → real cost via the guarded write, no match → stays
 * pending, capability-missing (not_implemented) → resolved estimated, null
 * task id → resolved estimated, max-age → resolved estimated, adapter error →
 * stays pending. The resolve ALWAYS goes through the port's guarded write
 * (never a direct money write).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { microUsd } from "../src/core/shared/micro-usd";
import { providerError } from "../src/core/errors";
import { decodeMasterKey, encryptSecret, generateDataKey, wrapKey } from "../src/core/vault";
import type { BillingRecord, ProviderPort } from "../src/ports/provider.port";
import type { GenerationsPort } from "../src/ports/generations.port";
import type { GenerationRow } from "../src/core/jobs/generation";
import type { KeyStore, EncryptedKeyRecord } from "../src/ports/key-store.port";

const FAKE_KEY = "ws" + "x".repeat(30);
const MASTER_KEY = decodeMasterKey(Buffer.from(new Uint8Array(32).fill(9)).toString("base64"));
const NOW = new Date("2026-10-04T12:00:00Z");

const { reconcileGenerationCosts } = await import("../src/core/jobs/reconciliation");
const {
  RECONCILIATION_MAX_AGE_MS,
  RECONCILIATION_LIST_LIMIT,
} = await import("../src/core/jobs/generation");

function keyRecord(provider = "wavespeed"): EncryptedKeyRecord {
  const dataKey = generateDataKey();
  return {
    id: "key-1",
    userId: "user-1",
    provider,
    label: "Ma clé",
    last4: FAKE_KEY.slice(-4),
    status: "active",
    lastTestCode: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    ciphertext: encryptSecret(dataKey, FAKE_KEY),
    wrappedDataKey: wrapKey(MASTER_KEY, dataKey),
  };
}

function pendingRow(overrides: Partial<GenerationRow> = {}): GenerationRow {
  return {
    id: "gen-1",
    userId: "user-1",
    provider: "wavespeed",
    providerModelId: "wavespeed-ai/z-image/turbo",
    modelLabel: "Z-Image",
    kind: "image",
    prompt: "un chat",
    params: {},
    references: [],
    keyId: "key-1",
    providerTaskId: "task-1",
    status: "failed",
    billed: null,
    stale: false,
    favorite: false,
    projectId: null,
    costSource: null,
    estimatedCost: microUsd(5_000_000),
    pricedAt: "2026-10-04T10:00:00.000Z",
    realCost: null,
    rawCostUsd: null,
    isByok: null,
    outputs: null,
    errorCode: "provider_error",
    errorMessage: "Le fournisseur est momentanément indisponible.",
    createdAt: "2026-10-04T10:00:00.000Z",
    startedAt: "2026-10-04T10:00:05.000Z",
    completedAt: "2026-10-04T10:05:00.000Z",
    updatedAt: "2026-10-04T10:05:00.000Z",
    ...overrides,
  };
}

function makePort(rows: GenerationRow[]): GenerationsPort & { resolves: { id: string; usage: unknown }[] } {
  const resolves: { id: string; usage: unknown }[] = [];
  const base: GenerationsPort = {
    async launch() {
      throw new Error("not used");
    },
    async transition() {},
    async get() {
      return null;
    },
    async getForUser() {
      return null;
    },
    async listForUser() {
      return [];
    },
    async touch() {
      return null;
    },
    async listStaleRunning() {
      return [];
    },
    async listStaleQueued() {
      return [];
    },
    async listPendingReconciliation(limit: number) {
      expect(limit).toBe(RECONCILIATION_LIST_LIMIT);
      return rows;
    },
    async setProject() { return null; },
    async remove() { return false; },
    async setFavorite() { return null; },
    async reconcileGenerationCost(id: string, usage: Parameters<GenerationsPort["reconcileGenerationCost"]>[1]) {
      resolves.push({ id, usage });
      return true;
    },
    async listSpendRowsForUser() { return []; }
  };
  return Object.assign(base, { resolves });
}

function makeKeyStore(record: EncryptedKeyRecord | null): KeyStore {
  return {
    getEncryptedRecord: vi.fn(async () => record),
  } as unknown as KeyStore;
}

function makeProviderPort(records: BillingRecord[] | Error): ProviderPort {
  return {
    id: "wavespeed",
    getBalance: async () => ({ balanceMicroUsd: null, unlimited: false, usage: null }),
    submit: async () => "task-x",
    poll: async () => ({ status: "queued", outputs: { outputs: [] }, usageCost: null }),
    cancel: async () => {},
    getBillingRecords: vi.fn(async () => {
      if (records instanceof Error) throw records;
      return records;
    }),
  };
}

function deps(
  port: ReturnType<typeof makePort>,
  keys: KeyStore,
  providerPort: ProviderPort,
  masterKey: Uint8Array = MASTER_KEY,
) {
  return {
    generations: port,
    keys,
    providerPort: () => providerPort,
    masterKey,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("reconcileGenerationCosts (Story 2.7)", () => {
  it("a matched billing record resolves the REAL cost through the guarded write (billed true, provider source)", async () => {
    const row = pendingRow();
    const port = makePort([row]);
    const providerPort = makeProviderPort([
      {
        taskId: "task-1",
        recordedAt: "2026-10-04T10:01:00.000Z",
        costMicroUsd: microUsd(21_500),
        rawCostUsd: 0.0215,
      },
    ]);
    await reconcileGenerationCosts(NOW, deps(port, makeKeyStore(keyRecord()), providerPort));

    expect(port.resolves).toEqual([
      {
        id: "gen-1",
        usage: { costMicroUsd: microUsd(21_500), rawCostUsd: 0.0215, isByok: null },
      },
    ]);
    // The bounded window: createdAt − window delta → now.
    const range = (providerPort.getBillingRecords as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as {
      from: string;
      to: string;
    };
    expect(range.to).toBe(NOW.toISOString());
  });

  it("a CANCELLED pending row whose billing record matches (charged mid-run cancel) resolves the real cost — the money truth, not « Remboursé »", async () => {
    const row = pendingRow({ status: "cancelled" });
    const port = makePort([row]);
    const providerPort = makeProviderPort([
      {
        taskId: "task-1",
        recordedAt: "2026-10-04T10:01:00.000Z",
        costMicroUsd: microUsd(21_500),
        rawCostUsd: 0.0215,
      },
    ]);
    await reconcileGenerationCosts(NOW, deps(port, makeKeyStore(keyRecord()), providerPort));

    expect(port.resolves).toEqual([
      {
        id: "gen-1",
        usage: { costMicroUsd: microUsd(21_500), rawCostUsd: 0.0215, isByok: null },
      },
    ]);
  });

  it("a COMPLETED pending row whose billing record matches resolves the real cost (the AC's completed AND failed)", async () => {
    const row = pendingRow({ status: "completed" });
    const port = makePort([row]);
    const providerPort = makeProviderPort([
      {
        taskId: "task-1",
        recordedAt: "2026-10-04T10:01:00.000Z",
        costMicroUsd: microUsd(21_500),
        rawCostUsd: 0.0215,
      },
    ]);
    await reconcileGenerationCosts(NOW, deps(port, makeKeyStore(keyRecord()), providerPort));

    expect(port.resolves).toEqual([
      {
        id: "gen-1",
        usage: { costMicroUsd: microUsd(21_500), rawCostUsd: 0.0215, isByok: null },
      },
    ]);
  });

  it("a MIXED batch routes each row to its OWN provider's port — openrouter resolves via not_implemented while wavespeed matches", async () => {
    const openrouterRow = pendingRow({ id: "gen-or", provider: "openrouter" });
    const wavespeedRow = pendingRow({ id: "gen-ws", provider: "wavespeed" });
    const port = makePort([openrouterRow, wavespeedRow]);
    const openrouterPort = makeProviderPort(
      providerError({ code: "not_implemented", provider: "openrouter" }),
    );
    const wavespeedPort = makeProviderPort([
      {
        taskId: "task-1",
        recordedAt: "2026-10-04T10:01:00.000Z",
        costMicroUsd: microUsd(21_500),
        rawCostUsd: 0.0215,
      },
    ]);
    await reconcileGenerationCosts(NOW, {
      generations: port,
      keys: makeKeyStore(keyRecord()),
      providerPort: (provider: string) => (provider === "openrouter" ? openrouterPort : wavespeedPort),
      masterKey: MASTER_KEY,
    });

    expect(port.resolves).toEqual([
      { id: "gen-or", usage: null }, // openrouter: capability missing → estimated
      {
        id: "gen-ws",
        usage: { costMicroUsd: microUsd(21_500), rawCostUsd: 0.0215, isByok: null },
      },
    ]);
  });

  it("no matching record inside the window → the row STAYS pending (retried next tick)", async () => {
    const port = makePort([pendingRow({ providerTaskId: "task-other" })]);
    const providerPort = makeProviderPort([
      { taskId: "task-1", recordedAt: "2026-10-04T10:01:00.000Z", costMicroUsd: microUsd(1), rawCostUsd: 0.000001 },
    ]);
    await reconcileGenerationCosts(NOW, deps(port, makeKeyStore(keyRecord()), providerPort));
    expect(port.resolves).toHaveLength(0);
  });

  it("not_implemented capability (OpenRouter stub) → resolved estimated immediately", async () => {
    const port = makePort([pendingRow({ provider: "openrouter" })]);
    const providerPort = makeProviderPort(
      providerError({ code: "not_implemented", provider: "openrouter" }),
    );
    await reconcileGenerationCosts(NOW, deps(port, makeKeyStore(keyRecord("openrouter")), providerPort));
    expect(port.resolves).toEqual([{ id: "gen-1", usage: null }]);
  });

  it("a null providerTaskId → resolved estimated without any provider call", async () => {
    const port = makePort([pendingRow({ providerTaskId: null })]);
    const providerPort = makeProviderPort([]);
    await reconcileGenerationCosts(NOW, deps(port, makeKeyStore(keyRecord()), providerPort));
    expect(port.resolves).toEqual([{ id: "gen-1", usage: null }]);
    expect(providerPort.getBillingRecords).not.toHaveBeenCalled();
  });

  it("a row past the max-age bound → resolved estimated (bounded retry window)", async () => {
    const old = new Date(NOW.getTime() - RECONCILIATION_MAX_AGE_MS - 1_000).toISOString();
    const port = makePort([pendingRow({ createdAt: old, providerTaskId: "task-1" })]);
    const providerPort = makeProviderPort([]); // even no match resolves by age
    await reconcileGenerationCosts(NOW, deps(port, makeKeyStore(keyRecord()), providerPort));
    expect(port.resolves).toEqual([{ id: "gen-1", usage: null }]);
    expect(providerPort.getBillingRecords).not.toHaveBeenCalled();
  });

  it("an adapter error → the row stays pending (retried next tick)", async () => {
    const port = makePort([pendingRow()]);
    const providerPort = makeProviderPort(providerError({ code: "provider_error", provider: "wavespeed" }));
    await reconcileGenerationCosts(NOW, deps(port, makeKeyStore(keyRecord()), providerPort));
    expect(port.resolves).toHaveLength(0);
  });

  it("a missing key record → the row stays pending (the max-age bound closes it)", async () => {
    const port = makePort([pendingRow()]);
    const providerPort = makeProviderPort([]);
    await reconcileGenerationCosts(NOW, deps(port, makeKeyStore(null), providerPort));
    expect(port.resolves).toHaveLength(0);
    expect(providerPort.getBillingRecords).not.toHaveBeenCalled();
  });

  it("a matched record with an unusable price → resolved WITHOUT a figure (estimated)", async () => {
    const port = makePort([pendingRow()]);
    const providerPort = makeProviderPort([
      { taskId: "task-1", recordedAt: "2026-10-04T10:01:00.000Z", costMicroUsd: null, rawCostUsd: -1.5 },
    ]);
    await reconcileGenerationCosts(NOW, deps(port, makeKeyStore(keyRecord()), providerPort));
    expect(port.resolves).toEqual([{ id: "gen-1", usage: null }]);
  });

  it("never throws even when the pending read fails (worker idiom)", async () => {
    const port = makePort([]);
    port.listPendingReconciliation = async () => {
      throw new Error("db down");
    };
    await expect(
      reconcileGenerationCosts(NOW, deps(port, makeKeyStore(keyRecord()), makeProviderPort([]))),
    ).resolves.toBeUndefined();
  });
});
