/**
 * Story 2.2 — CatalogStore Drizzle adapter over a scripted mock db (house
 * idiom of tests/key-store.test.ts): replaceProviderCatalog upserts the
 * provider row (synced_at bump) then the models, soft-deactivates the models
 * absent from the payload (never deletes), listActiveModels filters active
 * rows of one modality, isCatalogStale reads the freshness window.
 *
 * The fake db records method NAMES and ARGUMENTS (Story 2.2 review patch):
 * chain-shape assertions alone cannot catch a regressed deactivation
 * predicate (set isActive:true, inverted/dropped notInArray) or an upsert
 * missing the price columns — arguments can.
 */
import { describe, expect, it } from "vitest";
import { Column, Param, SQL, is } from "drizzle-orm";

// The persistence adapter module graph reads DATABASE_URL at import time
// (db.ts requireEnv posture) — set a dummy value before the dynamic import;
// the fake db passed to the factory never opens a connection.
process.env.DATABASE_URL = process.env.DATABASE_URL ?? "postgres://test:test@localhost:5432/test";

interface Chain {
  methods: string[];
  /** First argument of every method call, aligned with `methods`. */
  args: unknown[];
}

function makeFakeDb(results: unknown[]): { db: any; chains: Chain[] } {
  const chains: Chain[] = [];
  let step = 0;
  function start(name: string): any {
    const methods: string[] = [name];
    const args: unknown[] = [];
    const chain: Chain = { methods, args };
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
          return (...callArgs: unknown[]) => {
            methods.push(String(prop));
            args.push(callArgs[0]);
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
  const db = {
    insert: () => start("insert"),
    select: () => start("select"),
    update: () => start("update"),
    delete: () => start("delete"),
    // drizzle transaction: the callback receives the SAME recording proxy —
    // the store must write provider row + models + deactivation on ONE tx.
    transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback(db),
  };
  return { db, chains };
}

/** The DB column names riding a drizzle predicate (recursive SQL-chunk walk). */
function columnNames(node: unknown): string[] {
  if (is(node, SQL)) return node.queryChunks.flatMap((chunk) => columnNames(chunk));
  if (is(node, Column)) return [node.name];
  return [];
}

/** The bound VALUES riding a drizzle predicate (recursive SQL-chunk walk). */
function sqlValues(node: unknown): unknown[] {
  if (is(node, SQL)) return node.queryChunks.flatMap((chunk) => sqlValues(chunk));
  if (is(node, Param)) return [node.value];
  if (Array.isArray(node)) return node.flatMap((item) => sqlValues(item));
  return [];
}

const { createDrizzleCatalogStore } = await import("../src/adapters/persistence/catalog-store");

const MODEL_A = {
  providerModelId: "openrouter/z-image-fixture",
  label: "Z-Image Fixture",
  modality: "image" as const,
  priceMicroUsd: 10_000 as never,
  rawPricing: { image: "0.01" },
  parameterSurface: { supported_parameters: { n: { maximum: 1 } } } as unknown,
};
const MODEL_B = { ...MODEL_A, providerModelId: "wavespeed-ai/z-image/turbo", label: "Z-Image Turbo" };
const MODEL_VIDEO = {
  ...MODEL_A,
  providerModelId: "openrouter/veo-fixture",
  label: "Veo Fixture",
  modality: "video" as const,
  priceMicroUsd: null,
  parameterSurface: { supported_durations: [5, 8] } as unknown,
};

describe("catalog store adapter (Story 2.2)", () => {
  it("replaceProviderCatalog upserts the provider row and every model, then deactivates absent ones (scoped to covered modalities)", async () => {
    // 1 transaction + 1 provider upsert + 2 model upserts + 1 deactivate update.
    const { db, chains } = makeFakeDb([[], [], [], []]);
    const store = createDrizzleCatalogStore(db);

    await store.replaceProviderCatalog("openrouter", [MODEL_A, MODEL_B], ["image"]);

    // 1 provider upsert + 2 model upserts + 1 deactivate update, all inside
    // ONE db.transaction (the fake db replays the callback on the same
    // recording proxy — the statements below ran on that tx).
    expect(chains).toHaveLength(4);
    expect(chains[0]!.methods).toEqual(["insert", "values", "onConflictDoUpdate"]);
    expect(chains[1]!.methods).toEqual(["insert", "values", "onConflictDoUpdate"]);
    expect(chains[2]!.methods).toEqual(["insert", "values", "onConflictDoUpdate"]);
    expect(chains[3]!.methods).toEqual(["update", "set", "where"]);

    // Provider upsert bumps synced_at (a Date) — the replace contract.
    // args[0] = the values object (the initial insert(table) call is the
    // chain's name, not a recorded arg); args[1] = the conflict set.
    const providerValues = chains[0]!.args[0] as Record<string, unknown>;
    expect(providerValues.providerId).toBe("openrouter");
    expect(providerValues.syncedAt).toBeInstanceOf(Date);

    // Model upserts carry the full payload (a dropped price column would
    // starve the Story 2.3 estimator while every suite stays green).
    const modelValues = chains[1]!.args[0] as Record<string, unknown>;
    expect(modelValues).toMatchObject({
      providerId: "openrouter",
      providerModelId: MODEL_A.providerModelId,
      label: MODEL_A.label,
      modality: "image",
      isActive: true,
      priceMicroUsd: 10_000,
      rawPricing: { image: "0.01" },
      // Story 5.1: the verbatim surface rides the upsert (insert values).
      parameterSurface: { supported_parameters: { n: { maximum: 1 } } },
    });
    expect((chains[1]!.args[0] as Record<string, unknown>).lastSyncedAt).toBeInstanceOf(Date);
    // …and the conflict set (an update without the column would leave stale
    // surfaces on re-synced rows).
    const conflictSet = (chains[1]!.args[1] as { set: Record<string, unknown> }).set;
    expect(conflictSet).toMatchObject({
      parameterSurface: { supported_parameters: { n: { maximum: 1 } } },
      rawPricing: { image: "0.01" },
    });

    // The deactivation sets isActive FALSE (never true, never a delete) and
    // carries a where predicate (the notInArray+modality-scoped SQL — opaque
    // object, asserted present).
    expect(chains[3]!.args[0]).toEqual({ isActive: false });
    expect(chains[3]!.args[1]).toBeDefined();
  });

  it("Story 5.1 — soft-deactivation is scoped: an uncovered modality's rows are NEVER touched (no deactivation statement at all)", async () => {
    const { db, chains } = makeFakeDb([[], [], []]);
    const store = createDrizzleCatalogStore(db);

    // Snapshot covers image only (videos endpoint failed inside the adapter):
    // video rows keep their previous state — still active, untouched.
    await store.replaceProviderCatalog("openrouter", [MODEL_A], ["image"]);

    // 1 provider upsert + 1 model upsert + 1 scoped deactivation update.
    expect(chains).toHaveLength(3);
    expect(chains[2]!.methods).toEqual(["update", "set", "where"]);
    expect(chains[2]!.args[0]).toEqual({ isActive: false });
    // THE modality scope is IN the WHERE — the story's headline NFR-1 pin.
    // A dropped inArray(modality) condition would deactivate the uncovered
    // modality's rows (the exact regression review's mutation check caught
    // shipping green under shape-only assertions).
    const scopedPredicate = chains[2]!.args[1];
    expect(columnNames(scopedPredicate)).toEqual(expect.arrayContaining(["provider_id", "modality"]));
    expect(sqlValues(scopedPredicate)).toEqual(expect.arrayContaining(["openrouter", "image"]));
    expect(sqlValues(scopedPredicate)).not.toContain("video");
  });

  it("Story 5.1 — a snapshot with zero covered modalities writes the provider row + models but NO deactivation statement", async () => {
    const { db, chains } = makeFakeDb([[], [], []]);
    const store = createDrizzleCatalogStore(db);

    await store.replaceProviderCatalog("openrouter", [MODEL_A, MODEL_VIDEO], []);

    // 1 provider upsert + 2 model upserts — nothing deactivated.
    expect(chains).toHaveLength(3);
    expect(chains[2]!.methods).toEqual(["insert", "values", "onConflictDoUpdate"]);
  });

  it("Story 5.1 — a video model's verbatim parameterSurface is persisted through the upsert", async () => {
    const { db, chains } = makeFakeDb([[], [], [], []]);
    const store = createDrizzleCatalogStore(db);

    await store.replaceProviderCatalog("openrouter", [MODEL_VIDEO], ["image", "video"]);

    const modelValues = chains[1]!.args[0] as Record<string, unknown>;
    expect(modelValues).toMatchObject({
      providerModelId: MODEL_VIDEO.providerModelId,
      modality: "video",
      priceMicroUsd: null,
      parameterSurface: { supported_durations: [5, 8] },
    });
  });

  it("an empty payload deactivates the COVERED modalities' rows (scoped — no notInArray predicate needed)", async () => {
    const { db, chains } = makeFakeDb([[], []]);
    const store = createDrizzleCatalogStore(db);

    await store.replaceProviderCatalog("openrouter", [], ["image"]);

    expect(chains).toHaveLength(2);
    expect(chains[0]!.methods).toEqual(["insert", "values", "onConflictDoUpdate"]);
    expect(chains[1]!.methods).toEqual(["update", "set", "where"]);
    expect(chains[1]!.args[0]).toEqual({ isActive: false });
    // The empty-payload branch deactivates ONLY the covered modalities too.
    const emptyPredicate = chains[1]!.args[1];
    expect(columnNames(emptyPredicate)).toEqual(expect.arrayContaining(["provider_id", "modality"]));
    expect(sqlValues(emptyPredicate)).toEqual(expect.arrayContaining(["openrouter", "image"]));
  });

  it("listActiveModels returns active rows of the requested modality, ordered provider+label", async () => {
    const row = {
      provider: "openrouter",
      providerModelId: MODEL_A.providerModelId,
      label: MODEL_A.label,
      modality: "image",
      priceMicroUsd: 10_000,
    };
    const { db, chains } = makeFakeDb([[row]]);
    const store = createDrizzleCatalogStore(db);

    const rows = await store.listActiveModels("image");
    expect(rows).toEqual([row]);
    // Deterministic chip order across syncs (Story 2.2 review patch).
    expect(chains[0]!.methods).toEqual(["select", "from", "where", "orderBy"]);
  });

  it("Story 5.2 — listActiveModels carries the verbatim parameterSurface on every returned row", async () => {
    const row = {
      provider: "openrouter",
      providerModelId: MODEL_A.providerModelId,
      label: MODEL_A.label,
      modality: "image",
      priceMicroUsd: 10_000,
      parameterSurface: { supported_parameters: { n: { minimum: 1, maximum: 10 } } },
    };
    const { db } = makeFakeDb([[row]]);
    const store = createDrizzleCatalogStore(db);

    const rows = await store.listActiveModels("image");
    // VERBATIM passthrough (like rawPricing) — never interpreted at this edge.
    expect(rows).toHaveLength(1);
    expect(rows[0]!.parameterSurface).toEqual({
      supported_parameters: { n: { minimum: 1, maximum: 10 } },
    });
  });

  it("Story 5.2 — getActiveModel point-reads the ACTIVE row by (provider, providerModelId) with the surface, null when absent", async () => {
    const row = {
      provider: "openrouter",
      providerModelId: MODEL_A.providerModelId,
      label: MODEL_A.label,
      modality: "image",
      priceMicroUsd: 10_000,
      parameterSurface: { supported_parameters: { n: { maximum: 1 } } },
    };

    // Hit: the row rides back verbatim (surface included).
    const hit = makeFakeDb([[row]]);
    const store1 = createDrizzleCatalogStore(hit.db);
    const found = await store1.getActiveModel("openrouter", MODEL_A.providerModelId);
    expect(found).toEqual(row);
    // ONE indexed point read: select → from → where → limit 1.
    expect(hit.chains[0]!.methods).toEqual(["select", "from", "where", "limit"]);
    // The bound 1 rides the chain (drizzle's builder records it as the last
    // call argument on this fake).
    expect(hit.chains[0]!.args[hit.chains[0]!.args.length - 1]).toBe(1);
    // THE unique-index predicate rides somewhere in the recorded call args:
    // provider_id + provider_model_id + active only (an inverted or missing
    // isActive condition would make an inactive row a schema authority).
    const predicate = hit.chains[0]!.args.find(
      (arg) => columnNames(arg).includes("provider_model_id"),
    );
    expect(predicate).toBeDefined();
    expect(columnNames(predicate)).toEqual(
      expect.arrayContaining(["provider_id", "provider_model_id", "is_active"]),
    );
    expect(sqlValues(predicate)).toEqual(
      expect.arrayContaining(["openrouter", MODEL_A.providerModelId, true]),
    );

    // Miss (absent or soft-deactivated row): null — never a schema authority.
    const miss = makeFakeDb([[]]);
    const store2 = createDrizzleCatalogStore(miss.db);
    await expect(store2.getActiveModel("openrouter", "openrouter/gone")).resolves.toBeNull();
  });

  it("isCatalogStale is true with no provider row or a stale sync, false with a fresh one", async () => {
    const empty = makeFakeDb([[]]);
    const store1 = createDrizzleCatalogStore(empty.db);
    await expect(store1.isCatalogStale()).resolves.toBe(true);

    const fresh = makeFakeDb([[{ syncedAt: new Date(Date.now() - 60_000) }]]);
    const store2 = createDrizzleCatalogStore(fresh.db);
    await expect(store2.isCatalogStale()).resolves.toBe(false);

    const stale = makeFakeDb([[{ syncedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) }]]);
    const store3 = createDrizzleCatalogStore(stale.db);
    await expect(store3.isCatalogStale()).resolves.toBe(true);

    // synced_at null (created, never synced) counts as stale.
    const neverSynced = makeFakeDb([[{ syncedAt: null }]]);
    const store4 = createDrizzleCatalogStore(neverSynced.db);
    await expect(store4.isCatalogStale()).resolves.toBe(true);
  });
});
