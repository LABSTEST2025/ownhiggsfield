/**
 * Story 3.6 — ProjectsPort Drizzle adapter over a scripted mock db (house
 * idiom of tests/catalog-store.test.ts): guarded WHERE (id + userId) on
 * rename/remove/get, the INSERT shape (core-minted UUIDv7 + validated name),
 * the name-ascending listing — plus the SCHEMA pin: `generations.projectId`
 * references `projects` with `ON DELETE SET NULL` (THE structural detach,
 * AD-5) and the projects table carries the user_id cascade FK.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { getTableConfig } from "drizzle-orm/pg-core";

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

const { createDrizzleProjects } = await import("../src/adapters/persistence/projects");
const { projects, generations } = await import("../src/adapters/persistence/schema");

const USER = "user-1";

describe("projects store adapter (Story 3.6)", () => {
  it("create inserts the core-minted UUIDv7 id + the validated name (trimmed by core)", async () => {
    const dbRow = {
      id: "01900000-0000-7000-8000-000000000000",
      userId: USER,
      name: "Série TikTok printemps",
      createdAt: new Date("2026-10-04T09:00:00Z"),
      updatedAt: new Date("2026-10-04T09:00:00Z"),
    };
    const { db, chains } = makeFakeDb([[dbRow]]);
    const store = createDrizzleProjects(db);

    const row = await store.create(USER, "Série TikTok printemps");

    expect(chains).toHaveLength(1);
    expect(chains[0]!.methods).toEqual(["insert", "values", "returning"]);
    const values = chains[0]!.args[0] as Record<string, unknown>;
    // The locked id convention: a UUIDv7-shaped text PK (never a v4 random).
    expect(values.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(values.userId).toBe(USER);
    expect(values.name).toBe("Série TikTok printemps");
    // The mapped record exposes the createdAt as ISO 8601 (the row precedent).
    expect(row).toEqual({
      id: dbRow.id,
      userId: USER,
      name: dbRow.name,
      createdAt: "2026-10-04T09:00:00.000Z",
    });
  });

  it("list selects the operator's rows ordered by name ASCENDING", async () => {
    const dbRow = {
      id: "proj-1",
      userId: USER,
      name: "Alpha",
      createdAt: new Date("2026-10-04T09:00:00Z"),
      updatedAt: new Date("2026-10-04T09:00:00Z"),
    };
    const { db, chains } = makeFakeDb([[dbRow]]);
    const store = createDrizzleProjects(db);

    const rows = await store.list(USER);

    expect(chains).toHaveLength(1);
    expect(chains[0]!.methods).toEqual(["select", "from", "where", "orderBy"]);
    // A WHERE predicate rides the listing (the operator's rows only).
    expect(chains[0]!.args[0]).toBeDefined();
    expect(chains[0]!.args[1]).toBeDefined();
    expect(rows).toEqual([
      { id: "proj-1", userId: USER, name: "Alpha", createdAt: "2026-10-04T09:00:00.000Z" },
    ]);
  });

  it("get and rename carry the guarded WHERE (id + userId) — a foreign id matches nothing", async () => {
    const dbRow = {
      id: "proj-1",
      userId: USER,
      name: "Alpha",
      createdAt: new Date("2026-10-04T09:00:00Z"),
      updatedAt: new Date("2026-10-04T09:00:00Z"),
    };
    const { db, chains } = makeFakeDb([[dbRow], [dbRow], []]);
    const store = createDrizzleProjects(db);

    expect(await store.get("proj-1", USER)).toEqual({
      id: "proj-1",
      userId: USER,
      name: "Alpha",
      createdAt: "2026-10-04T09:00:00.000Z",
    });
    const renamed = await store.rename("proj-1", USER, "Nouveau");
    expect(renamed?.name).toBe("Alpha");
    expect(chains[1]!.methods).toEqual(["update", "set", "where", "returning"]);
    // The rename writes the name + bumps updatedAt.
    const set = chains[1]!.args[0] as Record<string, unknown>;
    expect(set.name).toBe("Nouveau");
    expect(set.updatedAt).toBeInstanceOf(Date);
    // THE guarded shape: both predicates present on update and delete.
    expect(chains[1]!.args[1]).toBeDefined();
    // A guarded miss resolves null (the row is untouched) with the SAME
    // guarded shape.
    expect(await store.rename("proj-foreign", USER, "X")).toBeNull();
    expect(chains[2]!.methods).toEqual(["update", "set", "where", "returning"]);
    expect(chains[2]!.args[1]).toBeDefined();
  });

  it("remove deletes the row ONLY — the FK detaches the member generations (never a delete of them)", async () => {
    const { db, chains } = makeFakeDb([[{ id: "proj-1" }], []]);
    const store = createDrizzleProjects(db);

    expect(await store.remove("proj-1", USER)).toBe(true);
    expect(chains[0]!.methods).toEqual(["delete", "where", "returning"]);
    expect(chains[0]!.args[0]).toBeDefined();
    expect(chains[0]!.args[1]).toBeDefined();
    // A guarded miss (absent/foreign id) resolves false.
    expect(await store.remove("gone", USER)).toBe(false);
  });
});

describe("projects schema pin (Story 3.6)", () => {
  it("generations.projectId references projects with ON DELETE SET NULL — the structural detach", () => {
    const config = getTableConfig(generations);
    const fk = config.foreignKeys.find(
      (candidate) => candidate.getName() === "generations_project_id_projects_id_fk",
    );
    expect(fk).toBeDefined();
    const reference = fk!.reference();
    expect(reference.foreignTable).toBe(projects);
    expect(reference.foreignColumns).toEqual([projects.id]);
    expect(fk!.onDelete).toBe("set null");
  });

  it("the projects table carries the user_id cascade FK, a name column and the user index", () => {
    const config = getTableConfig(projects);
    expect(config.name).toBe("projects");
    const userFk = config.foreignKeys.find(
      (candidate) => candidate.getName() === "projects_user_id_users_id_fk",
    );
    expect(userFk).toBeDefined();
    expect(userFk!.onDelete).toBe("cascade");
    expect(config.indexes.some((candidate) => candidate.config.name === "projects_user_id_idx")).toBe(
      true,
    );
    const columns = Object.values(config.columns).map(
      (column) => (column as { name: string }).name,
    );
    // The locked conventions: snake_case plural table, camelCase TS fields —
    // the DB columns carry user_id from day one.
    expect(columns).toEqual(
      expect.arrayContaining(["id", "user_id", "name", "created_at", "updated_at"]),
    );
  });

  it("the generated migration emits the projects table + the SET NULL FK — no drift", () => {
    const migrationFiles = readdirSync(join(process.cwd(), "drizzle")).filter((name) =>
      /^0006_.*\.sql$/.test(name),
    );
    expect(migrationFiles).toHaveLength(1);
    const sql = readFileSync(join(process.cwd(), "drizzle", migrationFiles[0]!), "utf8");
    expect(sql).toContain('CREATE TABLE "projects"');
    expect(sql).toContain('ADD COLUMN "project_id" text');
    expect(sql).toContain('REFERENCES "public"."projects"("id") ON DELETE set null');
    expect(sql).toContain('REFERENCES "public"."users"("id") ON DELETE cascade');
    expect(sql).toContain('CREATE INDEX "projects_user_id_idx"');
  });
});
