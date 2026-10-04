/**
 * ProjectsPort implementation over Drizzle (Story 3.6, FR-13). The one-level
 * project rows: guarded CRUD whose ownership predicate lives IN the WHERE
 * clause (id + user_id) — an absent or foreign id matches nothing and the
 * guarded operations resolve null/false, existence never leaked. Deletion
 * detaches the member generations STRUCTURALLY (the `generations.project_id`
 * FK is ON DELETE SET NULL) — never a delete of the generations themselves
 * (AD-5), so their spend totals stay exact.
 */
import { and, asc, eq } from "drizzle-orm";

import type { ProjectRecord, ProjectsPort } from "../../ports/projects.port";
// Adapters depend on core (never the reverse): the locked UUIDv7 id mint lives
// in core/shared — the Story 1.2 auth-adapter re-export precedent.
import { uuidv7 } from "../../core/shared/uuid";

import { db } from "./db";
import { projects } from "./schema";

type DrizzleDb = typeof db;

type ProjectDbRow = typeof projects.$inferSelect;

function toRow(row: ProjectDbRow): ProjectRecord {
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createDrizzleProjects(database: DrizzleDb = db): ProjectsPort {
  return {
    async create(userId: string, name: string): Promise<ProjectRecord> {
      const [row] = await database
        .insert(projects)
        .values({ id: uuidv7(), userId, name })
        .returning();
      if (!row) throw new Error("Project insert returned no row.");
      return toRow(row);
    },

    async list(userId: string): Promise<ProjectRecord[]> {
      const rows = await database
        .select()
        .from(projects)
        .where(eq(projects.userId, userId))
        .orderBy(asc(projects.name));
      return rows.map(toRow);
    },

    async get(id: string, userId: string): Promise<ProjectRecord | null> {
      const [row] = await database
        .select()
        .from(projects)
        .where(and(eq(projects.id, id), eq(projects.userId, userId)))
        .limit(1);
      return row ? toRow(row) : null;
    },

    async rename(id: string, userId: string, name: string): Promise<ProjectRecord | null> {
      const [row] = await database
        .update(projects)
        .set({ name, updatedAt: new Date() })
        .where(and(eq(projects.id, id), eq(projects.userId, userId)))
        .returning();
      return row ? toRow(row) : null;
    },

    async remove(id: string, userId: string): Promise<boolean> {
      // THE structural detach (AD-5): the row delete alone — Postgres nulls
      // the `generations.project_id` memberships through the FK clause.
      const removed = await database
        .delete(projects)
        .where(and(eq(projects.id, id), eq(projects.userId, userId)))
        .returning({ id: projects.id });
      return removed.length > 0;
    },
  };
}
