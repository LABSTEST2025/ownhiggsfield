/**
 * Story 1.3 — key lifecycle service: input validation (I/O matrix edge cases),
 * row-first add (pending row + single ingest enqueue; enqueue failure keeps a
 * deletable pending row), rename/delete with ownership checks, cancel-before-
 * delete ordering, snapshot/list safe shapes.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { KeyStore, SafeKeyRecord } from "../src/ports/key-store.port";
import type { JobsPort } from "../src/ports/jobs.port";

// Imported after registering fakes below (registries read on first call).
const { registerKeyStore } = await import("../src/core/keys/registry");
const { registerJobs } = await import("../src/core/jobs/registry");
const {
  addKey,
  deleteKey,
  keySnapshot,
  listKeys,
  renameKey,
  validateKeyInput,
  validateKeyLabel,
  KeyAccessError,
  KeyValidationError,
  KEY_LABEL_MAX_LENGTH,
} = await import("../src/core/keys");

const OPERATOR = "user-1";
const FAKE_KEY = "sk-or-" + "f".repeat(30);

const RECORD: SafeKeyRecord = {
  id: "key-1",
  provider: "openrouter",
  label: "OpenRouter principal",
  last4: FAKE_KEY.slice(-4),
  status: "pending",
  lastTestCode: null,
  createdAt: new Date("2026-10-03T12:00:00Z").toISOString(),
};

function makeStore(): KeyStore & {
  createPending: ReturnType<typeof vi.fn>;
  getOwned: ReturnType<typeof vi.fn>;
  rename: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  listForUser: ReturnType<typeof vi.fn>;
} {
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

let store = makeStore();
let jobs = makeJobs();

afterEach(() => {
  store = makeStore();
  jobs = makeJobs();
  registerKeyStore(store);
  registerJobs(jobs);
});

registerKeyStore(store);
registerJobs(jobs);

describe("key input validation (matrix edge cases)", () => {
  it("rejects unknown providers", () => {
    expect(() => validateKeyInput("elevenlabs", FAKE_KEY, "Ma clé")).toThrow(KeyValidationError);
  });
  it("rejects blank and over-short keys", () => {
    expect(() => validateKeyInput("openrouter", "   ", "Ma clé")).toThrow(KeyValidationError);
    expect(() => validateKeyInput("openrouter", "sk-or-short", "Ma clé")).toThrow(KeyValidationError);
  });
  it("rejects a wrong provider key prefix", () => {
    expect(() => validateKeyInput("openrouter", "rk-" + "x".repeat(30), "Ma clé")).toThrow(
      /ne ressemble pas à une clé OpenRouter/,
    );
  });
  it("accepts a well-formed openrouter key with a proper label", () => {
    expect(() => validateKeyInput("openrouter", FAKE_KEY, "OpenRouter principal")).not.toThrow();
  });
  it("rejects empty and oversized labels", () => {
    expect(() => validateKeyLabel("   ")).toThrow(KeyValidationError);
    expect(() => validateKeyLabel("a".repeat(KEY_LABEL_MAX_LENGTH + 1))).toThrow(/trop long/);
    expect(validateKeyLabel("  Ma clé  ")).toBe("Ma clé");
  });
});

describe("addKey (row-first)", () => {
  it("inserts a pending row and enqueues the single ingest job carrying the key", async () => {
    const row = await addKey(OPERATOR, { provider: "openrouter", label: "OpenRouter principal", key: ` ${FAKE_KEY} ` });
    expect(row.id).toBe("key-1");
    expect(store.createPending).toHaveBeenCalledWith({ userId: OPERATOR, provider: "openrouter", label: "OpenRouter principal" });
    expect(jobs.enqueueKeyIngest).toHaveBeenCalledWith("key-1", FAKE_KEY);
    expect(jobs.enqueueKeyTest).not.toHaveBeenCalled();
  });

  it("rejects invalid input before any row or job is created", async () => {
    await expect(
      addKey(OPERATOR, { provider: "unknown", label: "x", key: FAKE_KEY }),
    ).rejects.toThrow(KeyValidationError);
    expect(store.createPending).not.toHaveBeenCalled();
    expect(jobs.enqueueKeyIngest).not.toHaveBeenCalled();
  });

  it("keeps the pending row deletable when the enqueue fails (no silent dead state)", async () => {
    jobs.enqueueKeyIngest = vi.fn(async () => {
      throw new Error("queue down");
    });
    const row = await addKey(OPERATOR, { provider: "openrouter", label: "Ma clé", key: FAKE_KEY });
    expect(row.status).toBe("pending");
    expect(row.id).toBe("key-1");
  });
});

describe("listKeys / keySnapshot (safe shape)", () => {
  it("returns the store's safe records", async () => {
    await expect(listKeys(OPERATOR)).resolves.toEqual([RECORD]);
    await expect(keySnapshot(OPERATOR)).resolves.toEqual({ keys: [RECORD] });
  });
});

describe("renameKey", () => {
  it("renames through the store with the trimmed label", async () => {
    const row = await renameKey(OPERATOR, "key-1", "  Nouveau nom  ");
    expect(row.label).toBe("Nouveau nom");
    expect(store.rename).toHaveBeenCalledWith("key-1", OPERATOR, "Nouveau nom");
  });
  it("rejects an empty label with a French error", async () => {
    await expect(renameKey(OPERATOR, "key-1", "   ")).rejects.toThrow(KeyValidationError);
    expect(store.rename).not.toHaveBeenCalled();
  });
  it("another operator's key behaves as not-found", async () => {
    store.getOwned = vi.fn(async () => null);
    store.rename = vi.fn(async () => null);
    await expect(renameKey(OPERATOR, "foreign-key", "Nouveau nom")).rejects.toThrow(KeyAccessError);
  });
});

describe("deleteKey (cancel in-flight first, then delete)", () => {
  it("cancels jobs for the keyId before deleting the row", async () => {
    await deleteKey(OPERATOR, "key-1");
    expect(store.getOwned).toHaveBeenCalledWith("key-1", OPERATOR);
    expect(jobs.cancelKeyJobs).toHaveBeenCalledWith("key-1");
    expect(store.delete).toHaveBeenCalledWith("key-1", OPERATOR);
    const order = vi.mocked(jobs.cancelKeyJobs).mock.invocationCallOrder[0]!;
    const deleteOrder = vi.mocked(store.delete).mock.invocationCallOrder[0]!;
    expect(order).toBeLessThan(deleteOrder);
  });

  it("denies deletion of another operator's key without cancelling any job", async () => {
    store.getOwned = vi.fn(async () => null);
    await expect(deleteKey(OPERATOR, "foreign-key")).rejects.toThrow(KeyAccessError);
    expect(jobs.cancelKeyJobs).not.toHaveBeenCalled();
    expect(store.delete).not.toHaveBeenCalled();
  });
});
