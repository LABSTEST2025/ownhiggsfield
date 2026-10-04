/**
 * Story 3.7 — `GenerationsPort.remove` over a scripted mock db (house idiom
 * of tests/projects-store.test.ts): THE guarded delete — the ownership guard
 * lives IN the WHERE (id + userId, the boolean-guard idiom). The review
 * triage pinned the REAL SQL: every other test stubs `remove`, so a dropped
 * `userId` condition would ship a cross-user deletion with green tests.
 */
import { describe, expect, it } from "vitest";
import { Column, is, Param, SQL } from "drizzle-orm";
import type { GenerationStatus } from "../src/core/jobs/generation";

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
  function start(name: string, builderArg?: unknown): any {
    const methods: string[] = [name];
    // The builder call's own first argument (e.g. the `select({…})` column
    // projection) — the builder invocation rides the factory method, NOT a
    // chained property access, so it must be recorded here (the proxy's
    // `apply` trap sees it).
    const args: unknown[] = builderArg === undefined ? [] : [builderArg];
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
    insert: (arg: unknown) => start("insert", arg),
    select: (arg: unknown) => start("select", arg),
    update: (arg: unknown) => start("update", arg),
    delete: (arg: unknown) => start("delete", arg),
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

const { createDrizzleGenerations } = await import("../src/adapters/persistence/generations");
const { GENERATION_STATUSES, isTerminalStatus } = await import("../src/core/jobs/generation");

describe("generations store adapter — remove (Story 3.7)", () => {
  it("remove carries THE guarded WHERE (id + userId) and resolves true on the owned hit", async () => {
    const { db, chains } = makeFakeDb([[{ id: "gen-1" }]]);
    const store = createDrizzleGenerations(db);

    expect(await store.remove("gen-1", "user-1")).toBe(true);
    expect(chains[0]!.methods).toEqual(["delete", "where", "returning"]);
    // THE ownership pair is IN the WHERE — both predicates present. A
    // dropped `user_id` condition (cross-user deletion) fails this pin.
    // args[0] is the delete builder's table argument; the WHERE follows.
    const predicate = chains[0]!.args[1];
    expect(columnNames(predicate)).toEqual(expect.arrayContaining(["id", "user_id"]));
    // The returning selection rides the call (the mapped-row shape).
    expect(chains[0]!.args[2]).toBeDefined();
  });

  it("a guarded miss (absent/foreign id) resolves false — the row is untouched", async () => {
    const { db, chains } = makeFakeDb([[]]);
    const store = createDrizzleGenerations(db);

    expect(await store.remove("gone", "user-1")).toBe(false);
    expect(chains[0]!.methods).toEqual(["delete", "where", "returning"]);
    // The SAME guarded shape on the miss — no unguarded fallback branch.
    expect(chains[0]!.args[1]).toBeDefined();
    expect(chains[0]!.args[2]).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Story 4.1 (+ 4.2) — `listSpendRowsForUser`: THE slim terminal-rows spend
// query, its projection extended with the two grouping keys
// ---------------------------------------------------------------------------

describe("generations store adapter — listSpendRowsForUser (Story 4.1)", () => {
  it("pins THE real SQL: user + derived-terminal WHERE, newest first, slim projection", async () => {
    const { db, chains } = makeFakeDb([
      [
        {
          id: "gen-1",
          kind: "image",
          status: "completed",
          billed: true,
          costSource: "provider",
          realCost: 57_000,
          estimatedCost: 19_000,
          provider: "openrouter",
          modelLabel: "Flux 1.1 Pro",
          createdAt: new Date("2026-10-04T20:15:00Z"),
        },
        {
          id: "gen-2",
          kind: "video",
          status: "cancelled",
          billed: false,
          costSource: null,
          realCost: null,
          estimatedCost: 19_000,
          provider: "wavespeed",
          modelLabel: "Kling 2.1",
          createdAt: new Date("2026-10-03T23:30:00Z"),
        },
      ],
    ]);
    const store = createDrizzleGenerations(db);

    const rows = await store.listSpendRowsForUser("user-1");

    expect(chains[0]!.methods).toEqual(["select", "from", "where", "orderBy"]);
    // THE slim projection — NO prompt/params/references/outputs jsonb column
    // crosses the edge (the bounded < 200 ms p95 read).
    expect(Object.keys(chains[0]!.args[0] as object).sort()).toEqual([
      "billed",
      "costSource",
      "createdAt",
      "estimatedCost",
      "id",
      "kind",
      "modelLabel",
      "provider",
      "realCost",
      "status",
    ]);
    // THE WHERE: the user stays in it, and the status set is the terminal
    // set derived from the core machine (never a hand-copied list).
    const predicate = chains[0]!.args[2];
    expect(columnNames(predicate)).toEqual(expect.arrayContaining(["user_id", "status"]));
    // The inArray VALUES too: a stale hand-copied status list must fail —
    // only the core machine's terminal set is acceptable.
    const values = sqlValues(predicate);
    expect(values).toContain("user-1");
    const statuses = values.filter(
      (value): value is GenerationStatus =>
        GENERATION_STATUSES.includes(value as GenerationStatus),
    );
    expect(statuses).toEqual(GENERATION_STATUSES.filter(isTerminalStatus));
    // Newest first (the launch day anchor, createdAt).
    expect(columnNames(chains[0]!.args[3])).toEqual(["created_at"]);
    // The mapper: money stays branded micros, dates ISO 8601, and BOTH
    // Story 4.2 grouping keys ride the slim row (provider + model_label).
    expect(rows).toEqual([
      {
        id: "gen-1",
        kind: "image",
        status: "completed",
        billed: true,
        costSource: "provider",
        realCost: 57_000,
        estimatedCost: 19_000,
        provider: "openrouter",
        modelLabel: "Flux 1.1 Pro",
        createdAt: "2026-10-04T20:15:00.000Z",
      },
      {
        id: "gen-2",
        kind: "video",
        status: "cancelled",
        billed: false,
        costSource: null,
        realCost: null,
        estimatedCost: 19_000,
        provider: "wavespeed",
        modelLabel: "Kling 2.1",
        createdAt: "2026-10-03T23:30:00.000Z",
      },
    ]);
  });
});
