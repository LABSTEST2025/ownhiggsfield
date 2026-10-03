/**
 * Story 1.3 — KeyStore Drizzle adapter over a scripted mock db (house idiom):
 * safe-shape mapping, ownership filtering, vault columns only on the worker
 * read path. Mock db: a chainable thenable proxy that records the drizzle
 * call chain and resolves scripted results in call order.
 */
import { describe, expect, it } from "vitest";


// The persistence adapter module graph reads DATABASE_URL at import time
// (db.ts requireEnv posture) — set a dummy value before the dynamic import;
// the fake db passed to the factory never opens a connection.
process.env.DATABASE_URL = process.env.DATABASE_URL ?? "postgres://test:test@localhost:5432/test";

interface Chain {
  methods: string[];
}

function makeFakeDb(results: unknown[]): { db: any; chains: Chain[] } {
  const chains: Chain[] = [];
  let step = 0;
  function start(name: string): any {
    const methods: string[] = [name];
    const chain: Chain = { methods };
    chains.push(chain);
    function node(): any {
      return new Proxy(function () {}, {
        get(_target, prop) {
          if (prop === "then") {
            return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
              Promise.resolve(results[step++]).then(resolve, reject);
          }
          if (prop === "catch") {
            return (reject: (e: unknown) => unknown) => Promise.resolve(results[step++]).catch(reject);
          }
          return (..._args: unknown[]) => {
            methods.push(String(prop));
            return node();
          };
        },
        apply() {
          return node();
        },
      });
    }
    return node();
  }
  return {
    db: {
      insert: () => start("insert"),
      select: () => start("select"),
      update: () => start("update"),
      delete: () => start("delete"),
    },
    chains,
  };
}

const NOW = new Date("2026-10-03T12:00:00Z");
const ROW = {
  id: "01900000-0000-7000-8000-000000000001",
  userId: "user-1",
  provider: "openrouter",
  label: "OpenRouter principal",
  last4: "a1b2",
  ciphertext: "Y2lwaGVydGV4dA==",
  wrappedDataKey: "d3JhcHBlZA==",
  status: "pending",
  lastTestCode: null,
  createdAt: NOW,
  updatedAt: NOW,
};

const { createDrizzleKeyStore } = await import("../src/adapters/persistence/key-store");

describe("key store adapter (Story 1.3)", () => {
  it("createPending inserts a pending row with a generated id and no key material", async () => {
    const safe = { ...ROW, last4: "" };
    const { db, chains } = makeFakeDb([[safe]]);
    const store = createDrizzleKeyStore(db);
    const record = await store.createPending({ userId: "user-1", provider: "openrouter", label: "OpenRouter principal" });

    expect(record).toEqual({
      id: ROW.id,
      provider: "openrouter",
      label: "OpenRouter principal",
      last4: "",
      status: "pending",
      lastTestCode: null,
      createdAt: NOW.toISOString(),
    });
    const values = chains[0]!.methods;
    expect(values).toEqual(["insert", "values", "returning"]);
  });

  it("getEncryptedRecord returns the full record (worker-only path) or null", async () => {
    const store1 = createDrizzleKeyStore(makeFakeDb([[ROW]]).db);
    const record = await store1.getEncryptedRecord(ROW.id);
    expect(record).toMatchObject({
      id: ROW.id,
      userId: "user-1",
      ciphertext: "Y2lwaGVydGV4dA==",
      wrappedDataKey: "d3JhcHBlZA==",
    });

    const missing = makeFakeDb([[]]);
    const store2 = createDrizzleKeyStore(missing.db);
    await expect(store2.getEncryptedRecord("gone")).resolves.toBeNull();
  });

  it("listForUser returns the closed safe shape — no ciphertext, no wrapped key", async () => {
    const { db } = makeFakeDb([[ROW]]);
    const store = createDrizzleKeyStore(db);
    const keys = await store.listForUser("user-1");
    expect(keys).toHaveLength(1);
    expect(JSON.stringify(keys)).not.toContain("Y2lwaGVydGV4dA==");
    expect(JSON.stringify(keys)).not.toContain("d3JhcHBlZA==");
    expect(JSON.stringify(keys)).not.toContain("user-1");
    expect(keys[0]).toMatchObject({ last4: "a1b2", status: "pending" });
  });

  it("getOwned filters on user_id; rename and delete return null/false when not owned", async () => {
    const { db } = makeFakeDb([[ROW], [], [], []]);
    const store = createDrizzleKeyStore(db);
    const owned = await store.getOwned(ROW.id, "user-1");
    expect(owned?.id).toBe(ROW.id);

    const renamed = await store.rename(ROW.id, "other-user", "Nouveau nom");
    expect(renamed).toBeNull();

    const deleted = await store.delete(ROW.id, "other-user");
    expect(deleted).toBe(false);
  });

  it("rename with an owned row returns the updated safe record", async () => {
    const { db } = makeFakeDb([[{ ...ROW, label: "Nouveau nom" }]]);
    const store = createDrizzleKeyStore(db);
    const renamed = await store.rename(ROW.id, "user-1", "Nouveau nom");
    expect(renamed?.label).toBe("Nouveau nom");
  });

  it("finalizeIngest and setTestResult write only their own columns", async () => {
    const { db, chains } = makeFakeDb([[{ id: ROW.id }], [{ id: ROW.id }]]);
    const store = createDrizzleKeyStore(db);
    await store.finalizeIngest(ROW.id, { ciphertext: "c", wrappedDataKey: "w", last4: "a1b2" });
    await store.setTestResult(ROW.id, "failed", "key_invalid");
    expect(chains[0]!.methods).toEqual(["update", "set", "where"]);
    expect(chains[1]!.methods).toEqual(["update", "set", "where"]);
  });

  it("findAnyActiveKeyByProvider (Story 2.2) filters provider+active, newest first, full worker record", async () => {
    // The real drizzle query must be executed by a test: dropping the active
    // filter or the vault columns would silently break the WaveSpeed sync
    // (handler skips, all suites green) — mirror of the getEncryptedRecord pin.
    const { db, chains } = makeFakeDb([[{ ...ROW, status: "active" }]]);
    const store = createDrizzleKeyStore(db);
    const record = await store.findAnyActiveKeyByProvider("openrouter");
    expect(record).toMatchObject({
      id: ROW.id,
      provider: "openrouter",
      ciphertext: "Y2lwaGVydGV4dA==",
      wrappedDataKey: "d3JhcHBlZA==",
    });
    expect(chains[0]!.methods).toEqual(["select", "from", "where", "orderBy", "limit"]);

    const noKey = makeFakeDb([[]]);
    const store2 = createDrizzleKeyStore(noKey.db);
    await expect(store2.findAnyActiveKeyByProvider("wavespeed")).resolves.toBeNull();
  });
});
