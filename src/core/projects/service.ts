/**
 * Project policy (Story 3.6, FR-13) — one-level projects, all mutations
 * through core, session-scoped, ownership-checked. Web surfaces call these
 * functions only; the Drizzle adapter sits behind the ProjectsPort
 * (src/core/projects/registry.ts).
 *
 * A generation belongs to AT MOST ONE project (single nullable
 * `generations.project_id` column — assigning a new project REPLACES the old
 * one); deleting a project DETACHES its generations structurally (the FK is
 * ON DELETE SET NULL) — the generations themselves are never deleted (AD-5).
 * One level deep, named folders only — no nesting, no sharing, no
 * permissions (v1 scope).
 */
import type { ProjectRecord } from "../../ports/projects.port";

import { getProjects } from "./registry";

/** Rejected before any row exists (I/O matrix: invalid create/rename input). */
export class ProjectValidationError extends Error {}

/** Ownership failure or vanished row — same behavior as not-found. */
export class ProjectAccessError extends Error {}

export const PROJECT_NAME_MAX_LENGTH = 64;

export const PROJECT_EMPTY_NAME_MESSAGE =
  "Donnez un nom au projet (ex. « Série TikTok printemps »).";
export const PROJECT_NAME_TOO_LONG_MESSAGE = `Le nom du projet est trop long (${PROJECT_NAME_MAX_LENGTH} caractères maximum).`;
export const PROJECT_UNKNOWN_MESSAGE = "Projet introuvable.";

/** Pure name validation — shared by create and rename (`validateKeyLabel` idiom). */
export function validateProjectName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === "") {
    throw new ProjectValidationError(PROJECT_EMPTY_NAME_MESSAGE);
  }
  if (trimmed.length > PROJECT_NAME_MAX_LENGTH) {
    throw new ProjectValidationError(PROJECT_NAME_TOO_LONG_MESSAGE);
  }
  return trimmed;
}

/** Create the project row with the core-validated (trimmed) name. */
export async function createProject(userId: string, name: string): Promise<ProjectRecord> {
  const trimmed = validateProjectName(name);
  return getProjects().create(userId, trimmed);
}

/** The operator's projects, name-ascending (the manager + filter options). */
export async function listProjects(userId: string): Promise<ProjectRecord[]> {
  return getProjects().list(userId);
}

/** Guarded rename — same validation rules as create; absent/foreign → French access error. */
export async function renameProject(
  userId: string,
  projectId: string,
  name: string,
): Promise<ProjectRecord> {
  const trimmed = validateProjectName(name);
  const row = await getProjects().rename(projectId, userId, trimmed);
  if (!row) {
    throw new ProjectAccessError(PROJECT_UNKNOWN_MESSAGE);
  }
  return row;
}

/**
 * Guarded delete — resolves true once the row is gone; the member generations
 * were detached by the FK (SET NULL), their records stay in the gallery.
 * An absent or foreign id throws the French access error (existence never
 * leaked — same behavior as not-found).
 */
export async function deleteProject(userId: string, projectId: string): Promise<boolean> {
  const deleted = await getProjects().remove(projectId, userId);
  if (!deleted) {
    throw new ProjectAccessError(PROJECT_UNKNOWN_MESSAGE);
  }
  return deleted;
}
