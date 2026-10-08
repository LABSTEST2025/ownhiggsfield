/**
 * Story 1.3 — key server actions: unauthenticated denial, French validation
 * errors surfaced to the panel, unexpected failures kept generic (no internals).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { KeyStore, SafeKeyRecord } from "../src/ports/key-store.port";
import type { JobsPort } from "../src/ports/jobs.port";
import { microUsd } from "../src/core/shared/micro-usd";

const SESSION_USER = { id: "user-1", email: "operator@example.fr", name: "Opérateur", emailVerified: true, image: null };

const headersMock = vi.fn();

vi.mock("next/headers", () => ({
  headers: () => headersMock(),
}));

// The actions register their ports via side-effect imports — stub them so the
// test controls the registries directly.
vi.mock("@/adapters/auth/register", () => ({}));
vi.mock("@/adapters/persistence/register", () => ({}));

const { registerAuthGateway } = await import("../src/core/auth/registry");
const { registerKeyStore } = await import("../src/core/keys/registry");
const { registerJobs } = await import("../src/core/jobs/registry");

const RECORD: SafeKeyRecord = {
  id: "key-1",
  provider: "openrouter",
  label: "Ma clé",
  last4: "a1b2",
  status: "pending",
  lastTestCode: null,
  createdAt: new Date("2026-10-03T12:00:00Z").toISOString(),
};

const FAKE_KEY = "sk-or-" + "f".repeat(30);

function makeStore(): KeyStore {
  return {
    createPending: vi.fn(async () => RECORD),
    getEncryptedRecord: vi.fn(async () => null),
    finalizeIngest: vi.fn(async () => {}),
    setTestResult: vi.fn(async () => {}),
    listForUser: vi.fn(async () => [RECORD]),
    getOwned: vi.fn(async () => RECORD),
    rename: vi.fn(async () => ({ ...RECORD, label: "Nouveau nom" })),
    delete: vi.fn(async () => true),
    findAnyActiveKeyByProvider: vi.fn(async () => null),
    findActiveKeyIdByProvider: vi.fn(async () => null),
  };
}

const jobs: JobsPort = {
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

afterEach(() => {
  headersMock.mockReset();
});

describe("key server actions (Story 1.3)", () => {
  it("deny unauthenticated calls with a French message", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });
    registerKeyStore(makeStore());
    registerJobs(jobs);
    const { addKeyAction, renameKeyAction, deleteKeyAction, keysSnapshotAction, balanceSnapshotAction } = await import(
      "../src/app/actions/keys"
    );

    await expect(addKeyAction({ provider: "openrouter", label: "Ma clé", key: FAKE_KEY })).resolves.toMatchObject({
      ok: false,
      error: "Session expirée. Reconnectez-vous.",
    });
    await expect(renameKeyAction("key-1", "Nouveau nom")).resolves.toMatchObject({ ok: false });
    await expect(deleteKeyAction("key-1")).resolves.toMatchObject({ ok: false });
    await expect(keysSnapshotAction()).resolves.toBeNull();
    await expect(balanceSnapshotAction()).resolves.toMatchObject({
      ok: false,
      error: "Session expirée. Reconnectez-vous.",
    });
  });

  it("addKeyAction surfaces French validation errors and success data", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerKeyStore(makeStore());
    registerJobs(jobs);
    const { addKeyAction } = await import("../src/app/actions/keys");

    const invalid = await addKeyAction({ provider: "openrouter", label: "", key: FAKE_KEY });
    expect(invalid.ok).toBe(false);
    expect(invalid.error).toContain("nom");

    const ok = await addKeyAction({ provider: "openrouter", label: "Ma clé", key: FAKE_KEY });
    expect(ok).toMatchObject({ ok: true, data: RECORD });
  });

  it("deleteKeyAction reports not-found as a French error, not an exception", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    const store = makeStore();
    store.getOwned = vi.fn(async () => null);
    registerKeyStore(store);
    registerJobs(jobs);
    const { deleteKeyAction } = await import("../src/app/actions/keys");

    const result = await deleteKeyAction("foreign-key");
    expect(result.ok).toBe(false);
    expect(result.error).toBe("Clé introuvable.");
  });

  it("keysSnapshotAction returns the safe-shape snapshot when authenticated", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerKeyStore(makeStore());
    registerJobs(jobs);
    const { keysSnapshotAction } = await import("../src/app/actions/keys");

    await expect(keysSnapshotAction()).resolves.toEqual({ keys: [RECORD] });
  });

  it("balanceSnapshotAction returns the view when authenticated (Story 1.4)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerKeyStore(makeStore());
    registerJobs(jobs);
    const { balanceSnapshotAction } = await import("../src/app/actions/keys");

    // RECORD is pending → no active key → the no-key view, no job enqueued.
    await expect(balanceSnapshotAction()).resolves.toEqual({ ok: true, data: { state: "no-key" } });
    expect(jobs.enqueueKeyBalance).not.toHaveBeenCalled();
  });

  it("balanceSnapshotAction keeps failures generic and retryable (no internals)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    const brokenStore = makeStore();
    brokenStore.listForUser = vi.fn(async () => {
      throw new Error("db down");
    });
    registerKeyStore(brokenStore);
    registerJobs(jobs);
    const { balanceSnapshotAction } = await import("../src/app/actions/keys");

    await expect(balanceSnapshotAction()).resolves.toMatchObject({
      ok: false,
      error: "L'opération a échoué. Réessayez dans un instant.",
    });
  });

  it("keyMoneySnapshotAction denies unauthenticated calls with a French message (Story 6.1)", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });
    registerKeyStore(makeStore());
    registerJobs(jobs);
    const { keyMoneySnapshotAction } = await import("../src/app/actions/keys");

    await expect(keyMoneySnapshotAction()).resolves.toMatchObject({
      ok: false,
      error: "Session expirée. Reconnectez-vous.",
    });
    expect(jobs.enqueueKeyBalance).not.toHaveBeenCalled();
  });

  it("keyMoneySnapshotAction resolves the { keyId, money } envelope when authenticated (Story 6.1)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    const activeStore = makeStore();
    const ACTIVE: SafeKeyRecord = { ...RECORD, status: "active" };
    activeStore.listForUser = vi.fn(async () => [ACTIVE]);
    registerKeyStore(activeStore);
    const usage = { allTime: microUsd(2_500_000), daily: microUsd(800_000), weekly: microUsd(1_900_000), monthly: microUsd(2_500_000) };
    registerJobs({
      ...jobs,
      enqueueKeyBalance: vi.fn(async () => "job-balance-1"),
      getBalanceJobResult: vi.fn(async () => ({
        state: "done" as const,
        output: { kind: "balance" as const, balanceMicroUsd: null, unlimited: true, usage },
      })),
    });
    const { keyMoneySnapshotAction } = await import("../src/app/actions/keys");

    // The result envelope { ok, data } is the panel's only contract — a wrong
    // shape would leave the money column silently empty with the suite green.
    await expect(keyMoneySnapshotAction()).resolves.toEqual({
      ok: true,
      data: [{ keyId: "key-1", money: { state: "unlimited", usage } }],
    });
  });

  it("keyMoneySnapshotAction keeps failures generic and retryable (no internals)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    const brokenStore = makeStore();
    brokenStore.listForUser = vi.fn(async () => {
      throw new Error("db down");
    });
    registerKeyStore(brokenStore);
    registerJobs(jobs);
    const { keyMoneySnapshotAction } = await import("../src/app/actions/keys");

    await expect(keyMoneySnapshotAction()).resolves.toMatchObject({
      ok: false,
      error: "L'opération a échoué. Réessayez dans un instant.",
    });
  });
});
