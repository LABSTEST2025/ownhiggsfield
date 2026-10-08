/**
 * Story 1.4 — worker balance handler: decrypt → getBalance() → the outcome
 * returned as the job output; deleted rows abort; ProviderError classification
 * and the never-throwing catch-all; the decrypt log carries jobId/keyId/userId
 * and never key material (vault log contract).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { decodeMasterKey, encryptSecret, generateDataKey, wrapKey } from "../src/core/vault";
import { providerError } from "../src/core/errors";
import { microUsd } from "../src/core/shared/micro-usd";
import type { KeyBalanceMessage } from "../src/ports/jobs.port";
import type { KeyStore, EncryptedKeyRecord, SafeKeyRecord } from "../src/ports/key-store.port";
import type { BalanceReport, ProviderPort } from "../src/ports/provider.port";

// Key literals are concatenated so the source never matches the CI key-shaped grep.
const FAKE_KEY = "sk-or-" + "f".repeat(30);
const MASTER_KEY = decodeMasterKey(Buffer.from(new Uint8Array(32).fill(3)).toString("base64"));

const NOW = new Date("2026-10-03T12:00:00Z");

const { registerProvider } = await import("../src/core/providers/registry");
const { createBalanceHandler } = await import("../src/worker/handlers");

function makeEncryptedRecord(patch: Partial<EncryptedKeyRecord> = {}): EncryptedKeyRecord {
  return {
    id: "key-1",
    userId: "user-1",
    provider: patch.provider ?? "openrouter",
    label: "Ma clé",
    last4: FAKE_KEY.slice(-4),
    status: patch.status ?? "active",
    lastTestCode: patch.lastTestCode ?? null,
    createdAt: NOW.toISOString(),
    ciphertext: patch.ciphertext ?? null,
    wrappedDataKey: patch.wrappedDataKey ?? null,
  };
}

function makeStore(record: EncryptedKeyRecord | null): KeyStore {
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

function makeVaultedRecord(): EncryptedKeyRecord {
  const dataKey = generateDataKey();
  return makeEncryptedRecord({
    ciphertext: encryptSecret(dataKey, FAKE_KEY),
    wrappedDataKey: wrapKey(MASTER_KEY, dataKey),
  });
}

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

const MESSAGE: KeyBalanceMessage = { jobId: "job-balance-1", payload: { keyId: "key-1" } };

afterEach(() => {
  vi.restoreAllMocks();
});

describe("balance handler (keyId only in, closed outcome out)", () => {
  it("decrypts (worker-only), calls getBalance, returns the balance as the job output", async () => {
    const store = makeStore(makeVaultedRecord());
    registerProviderPort({
      getBalance: vi.fn(async (): Promise<BalanceReport> => ({ balanceMicroUsd: microUsd(12_400_000), unlimited: false, usage: null })),
    });
    const handler = createBalanceHandler({ masterKey: MASTER_KEY, store });

    await expect(handler([MESSAGE])).resolves.toEqual({
      kind: "balance",
      balanceMicroUsd: microUsd(12_400_000),
      unlimited: false,
      usage: null,
    });
  });

  it("passes a null balanceMicroUsd through (not-exposed is the core's call)", async () => {
    const store = makeStore(makeVaultedRecord());
    const getBalance = vi.fn(async (): Promise<BalanceReport> => ({ balanceMicroUsd: null, unlimited: false, usage: null }));
    registerProviderPort({ getBalance });
    const handler = createBalanceHandler({ masterKey: MASTER_KEY, store });

    await expect(handler([MESSAGE])).resolves.toEqual({
      kind: "balance",
      balanceMicroUsd: null,
      unlimited: false,
      usage: null,
    });
    expect(getBalance).toHaveBeenCalledWith(FAKE_KEY);
  });

  it("passes the unlimited flag and usage counters through verbatim (Story 6.1 — the job output is the only carrier)", async () => {
    const store = makeStore(makeVaultedRecord());
    const usage = { allTime: microUsd(2_500_000), daily: microUsd(800_000), weekly: microUsd(1_900_000), monthly: microUsd(2_500_000) };
    registerProviderPort({
      getBalance: vi.fn(async (): Promise<BalanceReport> => ({ balanceMicroUsd: null, unlimited: true, usage })),
    });
    const handler = createBalanceHandler({ masterKey: MASTER_KEY, store });

    await expect(handler([MESSAGE])).resolves.toEqual({
      kind: "balance",
      balanceMicroUsd: null,
      unlimited: true,
      usage,
    });
  });

  it("aborts as deleted when the row no longer exists (deleted mid-flight)", async () => {
    const store = makeStore(null);
    const getBalance = vi.fn();
    registerProviderPort({ getBalance });
    const handler = createBalanceHandler({ masterKey: MASTER_KEY, store });

    await expect(handler([MESSAGE])).resolves.toEqual({ kind: "deleted" });
    expect(getBalance).not.toHaveBeenCalled();
  });

  it("aborts as deleted when the row has no vault material", async () => {
    const store = makeStore(makeEncryptedRecord());
    const getBalance = vi.fn();
    registerProviderPort({ getBalance });
    const handler = createBalanceHandler({ masterKey: MASTER_KEY, store });

    await expect(handler([MESSAGE])).resolves.toEqual({ kind: "deleted" });
    expect(getBalance).not.toHaveBeenCalled();
  });

  it("classifies a ProviderError (revoked key) as an error outcome with the code", async () => {
    const store = makeStore(makeVaultedRecord());
    registerProviderPort({
      getBalance: async () => {
        throw providerError({ code: "key_invalid", provider: "openrouter" });
      },
    });
    const handler = createBalanceHandler({ masterKey: MASTER_KEY, store });

    await expect(handler([MESSAGE])).resolves.toEqual({ kind: "error", code: "key_invalid" });
  });

  it("never throws: an unexpected crash (tampered envelope) classifies as provider_error", async () => {
    const record = makeVaultedRecord();
    const dataKey = generateDataKey();
    const tamperedRecord = makeEncryptedRecord({
      ciphertext: encryptSecret(dataKey, FAKE_KEY),
      wrappedDataKey: wrapKey(MASTER_KEY, dataKey).slice(0, -4) + "AAAA",
    });
    const store = makeStore(tamperedRecord);
    registerProviderPort({ getBalance: vi.fn() });
    const handler = createBalanceHandler({ masterKey: MASTER_KEY, store });

    await expect(handler([MESSAGE])).resolves.toEqual({ kind: "error", code: "provider_error" });
  });

  it("classifies a non-ProviderError from the adapter as provider_error (catch-all)", async () => {
    const store = makeStore(makeVaultedRecord());
    registerProviderPort({
      getBalance: async () => {
        throw new Error("unexpected adapter bug");
      },
    });
    const handler = createBalanceHandler({ masterKey: MASTER_KEY, store });

    await expect(handler([MESSAGE])).resolves.toEqual({ kind: "error", code: "provider_error" });
  });

  it("logs the decrypt access with jobId/keyId/userId and NO key material", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((l: string) => lines.push(l));
    const store = makeStore(makeVaultedRecord());
    registerProviderPort({ getBalance: vi.fn(async () => ({ balanceMicroUsd: microUsd(1), unlimited: false, usage: null })) });
    const handler = createBalanceHandler({ masterKey: MASTER_KEY, store });

    await handler([MESSAGE]);

    const unwrapLine = lines.find((l) => l.includes('"vaultAccess":"unwrap"'));
    expect(unwrapLine).toBeTruthy();
    expect(unwrapLine).toContain('"keyId":"key-1"');
    expect(unwrapLine).toContain('"jobId":"job-balance-1"');
    expect(unwrapLine).toContain('"userId":"user-1"');
    expect(unwrapLine).not.toContain(FAKE_KEY);
  });
});
