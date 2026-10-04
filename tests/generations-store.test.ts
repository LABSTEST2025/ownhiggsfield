/**
 * Story 3.7 — `GenerationsPort.remove` over a scripted mock db (house idiom
 * of tests/projects-store.test.ts): THE guarded delete — the ownership guard
 * lives IN the WHERE (id + userId, the boolean-guard idiom). The review
 * triage pinned the REAL SQL: every other test stubs `remove`, so a dropped
 * `userId` condition would ship a cross-user deletion with green tests.
 */
import { describe, expect, it } from "vitest";
import { Column, is, SQL } from "drizzle-orm";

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

const { createDrizzleGenerations } = await import("../src/adapters/persistence/generations");

describe("generations store adapter — remove (Story 3.7)", () => {
  it("remove carries THE guarded WHERE (id + userId) and resolves true on the owned hit", async () => {
    const { db, chains } = makeFakeDb([[{ id: "gen-1" }]]);
    const store = createDrizzleGenerations(db);

    expect(await store.remove("gen-1", "user-1")).toBe(true);
    expect(chains[0]!.methods).toEqual(["delete", "where", "returning"]);
    // THE ownership pair is IN the WHERE — both predicates present. A
    // dropped `user_id` condition (cross-user deletion) fails this pin.
    const predicate = chains[0]!.args[0];
    expect(columnNames(predicate)).toEqual(expect.arrayContaining(["id", "user_id"]));
    // The returning selection rides the call (the mapped-row shape).
    expect(chains[0]!.args[1]).toBeDefined();
  });

  it("a guarded miss (absent/foreign id) resolves false — the row is untouched", async () => {
    const { db, chains } = makeFakeDb([[]]);
    const store = createDrizzleGenerations(db);

    expect(await store.remove("gone", "user-1")).toBe(false);
    expect(chains[0]!.methods).toEqual(["delete", "where", "returning"]);
    // The SAME guarded shape on the miss — no unguarded fallback branch.
    expect(chains[0]!.args[0]).toBeDefined();
    expect(chains[0]!.args[1]).toBeDefined();
  });
});