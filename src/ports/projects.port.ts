/**
 * ProjectsPort (Story 3.6, FR-13): the persistence contract for the one-level
 * `projects` rows — implemented by the Drizzle adapter
 * (src/adapters/persistence/projects.ts) and registered by the persistence
 * register module for the web process.
 *
 * Every write is a GUARDED mutation: the ownership predicate lives IN the
 * WHERE clause (id + user_id) — an absent or foreign id matches nothing and
 * the guarded operations resolve null/false, existence never leaked.
 * Deleting a project detaches its generations STRUCTURALLY (the
 * `generations.project_id` FK is ON DELETE SET NULL) — the generations are
 * never deleted with it (AD-5).
 */
export interface ProjectRecord {
  id: string;
  userId: string;
  /** Validated (trimmed, ≤ 64) by core before it reaches the port. */
  name: string;
  /** ISO 8601 at this edge (timestamptz UTC inside Postgres — the row precedent). */
  createdAt: string;
}

export interface ProjectsPort {
  /** Inserts the validated project row — the adapter mints the UUIDv7 id
   *  (core's shared implementation; the port contract carries no id). */
  create(userId: string, name: string): Promise<ProjectRecord>;

  /** The operator's projects, name-ascending (the manager's row order). */
  list(userId: string): Promise<ProjectRecord[]>;

  /** Full row only when owned — null otherwise (existence never leaked). */
  get(id: string, userId: string): Promise<ProjectRecord | null>;

  /** Guarded UPDATE — null when the id is absent or foreign. */
  rename(id: string, userId: string, name: string): Promise<ProjectRecord | null>;

  /** Guarded DELETE — resolves whether a row was removed (FK detaches members). */
  remove(id: string, userId: string): Promise<boolean>;
}
