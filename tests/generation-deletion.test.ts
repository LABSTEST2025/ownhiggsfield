/**
 * Story 8.1 — purge des orphans à la suppression: the AC1 pins of the
 * deleteGeneration contract (row-first, best-effort storage, log-and-continue)
 * and the AC2 pins of the operator purge SQL (scripts/maintenance/
 * purge-orphans.sql) — statements asserted verbatim from disk, a reference
 * key survives a purge on a file with a live row and NO file skips it.
 */
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { microUsd } from "../src/core/shared/micro-usd";
import type { GenerationsPort } from "../src/ports/generations.port";
import type { StoragePort } from "../src/ports/storage.port";
import type { GenerationRow } from "../src/core/jobs/generation";

const { deleteGeneration } = await import("../src/core/jobs/generation");
const { registerGenerations } = await import("../src/core/jobs/registry");
const { registerStorage } = await import("../src/core/storage/registry");

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * The storage adapter stub records every deleteObject call and the deletion
 * ORDER (the AC1 order pin: remove precedes the output deletes).
 */
function makeStorage(order: string[], failKeys: Set<string> = new Set()): StoragePort & { deletes: string[] } {
  const deletes: string[] = [];
  return {
    deletes,
    async put() { throw new Error("not exercised by the deletion pins"); },
    async deleteObject(key) {
      order.push(`delete:${key}`);
      deletes.push(key);
      if (failKeys.has(key)) throw new Error(`boom (${key})`);
    },
    async get() { return null; },
    async signedGetUrl(key) { return `https://signed/${key}`; },
  };
}

/**
 * The generations adapter stub mirrors generation-core.test.ts's; `remove`
 * additionally records its call into `order` (the row-first pin) and removes
 * from the SAME map getForUser reads.
 */
function makeGenerationsPort(order: string[]): GenerationsPort & {
  rows: Map<string, GenerationRow>;
} {
  const rows = new Map<string, GenerationRow>();
  return {
    rows,
    async launch(command) {
      void command;
      throw new Error("not exercised by the deletion pins");
    },
    async transition() {},
    async get(id) {
      return rows.get(id) ?? null;
    },
    async getForUser(id, userId) {
      const r = rows.get(id);
      return r && r.userId === userId ? r : null;
    },
    async listForUser() {
      return [...rows.values()];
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
    async listPendingReconciliation() {
      return [];
    },
    async setProject() { return null; },
    async remove(id) {
      order.push("remove");
      return rows.delete(id);
    },
    async setFavorite() { return null; },
    async reconcileGenerationCost() {
      return false;
    },
    async listSpendRowsForUser() { return []; }
  };
}

function row(overrides: Partial<GenerationRow> = {}): GenerationRow {
  return {
    id: "gen-1",
    userId: "user-1",
    provider: "openrouter",
    providerModelId: "openrouter/test-image",
    modelLabel: "Test Image",
    kind: "image",
    prompt: "un chat",
    params: {},
    references: [],
    keyId: "key-1",
    providerTaskId: "task-1",
    status: "completed",
    billed: false,
    stale: false,
    favorite: false,
    projectId: null,
    costSource: null,
    estimatedCost: microUsd(5_000_000),
    pricedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    realCost: null,
    rawCostUsd: null,
    isByok: null,
    outputs: null,
    errorCode: null,
    errorMessage: null,
    createdAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    startedAt: null,
    completedAt: null,
    updatedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    ...overrides,
  };
}

describe("deleteGeneration contract (Story 8.1 AC1 pins)", () => {
  it("deleteObject receives every recorded output key", async () => {
    const order: string[] = [];
    const port = makeGenerationsPort(order);
    port.rows.set("gen-1", row({
      status: "completed",
      outputs: [
        { key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 3 },
        { key: "generations/user-1/gen-1/1.png", contentType: "image/png", bytes: 3 },
      ],
      references: [],
    }));
    const storage = makeStorage(order);
    registerGenerations(port);
    registerStorage(storage);

    await expect(deleteGeneration("user-1", "gen-1")).resolves.toBe("deleted");
    expect(storage.deletes).toEqual([
      "generations/user-1/gen-1/0.png",
      "generations/user-1/gen-1/1.png",
    ]);
  });

  it("row-first: remove precedes the output deletes", async () => {
    const order: string[] = [];
    const port = makeGenerationsPort(order);
    port.rows.set("gen-1", row({
      status: "completed",
      outputs: [
        { key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 3 },
        { key: "generations/user-1/gen-1/1.png", contentType: "image/png", bytes: 3 },
      ],
      references: [],
    }));
    const storage = makeStorage(order);
    registerGenerations(port);
    registerStorage(storage);

    await expect(deleteGeneration("user-1", "gen-1")).resolves.toBe("deleted");
    expect(order).toEqual([
      "remove",
      "delete:generations/user-1/gen-1/0.png",
      "delete:generations/user-1/gen-1/1.png",
    ]);
  });

  it("the foreign/absent id resolves generation_unknown — no remove, no deleteObject", async () => {
    const order: string[] = [];
    const port = makeGenerationsPort(order);
    const storage = makeStorage(order);
    registerGenerations(port);
    registerStorage(storage);

    await expect(deleteGeneration("user-2", "gen-1")).resolves.toBe("generation_unknown");
    expect(order).toEqual([]);
    expect(storage.deletes).toEqual([]);
  });

  it("the terminal gate refuses BEFORE any write or delete", async () => {
    const order: string[] = [];
    const port = makeGenerationsPort(order);
    port.rows.set("gen-1", row({
      status: "running",
      outputs: [
        { key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 3 },
      ],
      references: [],
    }));
    const storage = makeStorage(order);
    registerGenerations(port);
    registerStorage(storage);

    await expect(deleteGeneration("user-1", "gen-1")).resolves.toBe("not_deletable");
    expect(order).toEqual([]);
    expect(storage.deletes).toEqual([]);
  });

  it("a stored reference key is NEVER deleteObject'd — even with the output deletes", async () => {
    const order: string[] = [];
    const port = makeGenerationsPort(order);
    port.rows.set("gen-1", row({
      status: "completed",
      outputs: [
        { key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 3 },
      ],
      references: [
        { slot: "depart", key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 3 },
      ],
    }));
    const storage = makeStorage(order);
    registerGenerations(port);
    registerStorage(storage);

    await expect(deleteGeneration("user-1", "gen-1")).resolves.toBe("deleted");
    expect(storage.deletes).toEqual(["generations/user-1/gen-1/0.png"]);
    expect(storage.deletes).not.toContain("references/user-1/gen-1/depart.png");
  });

  it("a deleteObject failure is non-fatal: logged, continued, resolves deleted", async () => {
    const order: string[] = [];
    const port = makeGenerationsPort(order);
    port.rows.set("gen-1", row({
      status: "completed",
      outputs: [
        { key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 3 },
        { key: "generations/user-1/gen-1/1.png", contentType: "image/png", bytes: 3 },
        { key: "generations/user-1/gen-1/2.png", contentType: "image/png", bytes: 3 },
      ],
      references: [],
    }));
    const storage = makeStorage(order, new Set(["generations/user-1/gen-1/1.png"]));
    registerGenerations(port);
    registerStorage(storage);

    await expect(deleteGeneration("user-1", "gen-1")).resolves.toBe("deleted");
    expect(storage.deletes).toEqual([
      "generations/user-1/gen-1/0.png",
      "generations/user-1/gen-1/1.png",
      "generations/user-1/gen-1/2.png",
    ]);
  });
});

describe("purge SQL (Story 8.1 AC2 pins)", () => {
  const sql = readFileSync("scripts/maintenance/purge-orphans.sql", "utf8");

  function stripComments(block: string): string {
    return block
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n")
      .trim();
  }

  function selectStatement(): string {
    return stripComments(sql.match(/-- AC1[\s\S]*?(?=-- AC2)/)![0]);
  }

  function deleteStatement(): string {
    return stripComments(sql.match(/-- AC2[\s\S]*$/)![0]);
  }

  function normalized(statement: string): string {
    return statement.replace(/;\s*$/, "").replace(/\s+/g, " ");
  }

  /**
   * The shared guard+orphan shape (everything from the WHERE on): the verbs
   * differ (SELECT prints the orphans, DELETE removes them) — the pin is that
   * BOTH share the exact same guard and NOT EXISTS body.
   */
  function shape(statement: string): string {
    const n = normalized(statement);
    return n.slice(n.indexOf("WHERE s.key"));
  }

  it("carries the operator-maintenance header — never wired into the app or worker", () => {
    expect(sql).toContain("OPERATOR MAINTENANCE ONLY");
    expect(sql).toContain("npm run storage:purge");
  });

  it("the AC1 listing and the AC2 purge pin the SAME shape — the purge removes exactly the listed orphans", () => {
    const listing = normalized(selectStatement());
    const purge = normalized(deleteStatement());
    expect(listing.startsWith("SELECT s.key FROM storage_objects s")).toBe(true);
    expect(purge.startsWith("DELETE FROM storage_objects s")).toBe(true);
    expect(shape(purge)).toBe(shape(listing));
    // Verbatim AC1 (implementation-artifacts spec): the AC2 shape matches the spec sketch.
    expect(listing).toContain("s.key LIKE 'generations/%'");
    expect(listing).toContain("NOT EXISTS");
    expect(listing).toContain("'generations/' || g.user_id || '/' || g.id || '/%'");
  });

  it("the guard NEVER matches a reference key — the pinned object-key convention survives a purge on ANY file", () => {
    expect(shape(selectStatement())).toContain("s.key LIKE 'generations/%'");
    expect(shape(selectStatement())).not.toContain("'references/%'");
    expect(shape(selectStatement())).not.toContain("DELETE FROM");
    // pin: no statement skips the guard — the shape IS the guard.
    expect(shape(deleteStatement())).toBe(shape(selectStatement()));
  });

  it("fail-loud: every statement is psql $DATABASE_URL -v ON_ERROR_STOP guarded", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    const script = pkg.scripts["storage:purge"];
    expect(script).toContain("psql");
    expect(script).toContain("$DATABASE_URL");
    expect(script).toContain("ON_ERROR_STOP=1");
    expect(script).toContain("-f scripts/maintenance/purge-orphans.sql");
  });
});
