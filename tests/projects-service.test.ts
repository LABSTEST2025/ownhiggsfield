/**
 * Story 3.6 — core project policy pins: pure name validation (empty/too-long/
 * trim, the `validateKeyLabel` idiom), the guarded CRUD over the port
 * (create validates BEFORE any write; rename/delete resolve the French
 * « Projet introuvable. » access copy on an absent or FOREIGN id — existence
 * never leaked), and the name-ascending listing pass-through.
 */
import { describe, expect, it } from "vitest";

import type { ProjectRecord, ProjectsPort } from "../src/ports/projects.port";

const { registerProjects } = await import("../src/core/projects/registry");
const {
  createProject,
  listProjects,
  renameProject,
  deleteProject,
  validateProjectName,
  ProjectValidationError,
  ProjectAccessError,
  PROJECT_EMPTY_NAME_MESSAGE,
  PROJECT_NAME_TOO_LONG_MESSAGE,
  PROJECT_UNKNOWN_MESSAGE,
  PROJECT_NAME_MAX_LENGTH,
} = await import("../src/core/projects");

const USER = "user-1";

/** A recording port fake: every call lands in `calls`, every read from `rows`. */
function makePort(): ProjectsPort & {
  calls: { method: string; args: unknown[] }[];
  rows: Map<string, ProjectRecord>;
} {
  const calls: { method: string; args: unknown[] }[] = [];
  const rows = new Map<string, ProjectRecord>();
  return {
    calls,
    rows,
    async create(userId, name) {
      calls.push({ method: "create", args: [userId, name] });
      const row: ProjectRecord = {
        id: `proj-${rows.size + 1}`,
        userId,
        name,
        createdAt: new Date("2026-10-04T09:00:00Z").toISOString(),
      };
      rows.set(row.id, row);
      return row;
    },
    async list(userId) {
      calls.push({ method: "list", args: [userId] });
      return [...rows.values()]
        .filter((row) => row.userId === userId)
        .sort((a, b) => a.name.localeCompare(b.name));
    },
    async get(id, userId) {
      calls.push({ method: "get", args: [id, userId] });
      const row = rows.get(id);
      return row && row.userId === userId ? row : null;
    },
    async rename(id, userId, name) {
      calls.push({ method: "rename", args: [id, userId, name] });
      const row = rows.get(id);
      if (!row || row.userId !== userId) return null;
      const updated = { ...row, name };
      rows.set(id, updated);
      return updated;
    },
    async remove(id, userId) {
      calls.push({ method: "remove", args: [id, userId] });
      const row = rows.get(id);
      if (!row || row.userId !== userId) return false;
      rows.delete(id);
      return true;
    },
  };
}

describe("validateProjectName (Story 3.6)", () => {
  it("trims and accepts a non-empty name up to 64 characters", () => {
    expect(validateProjectName("  Série TikTok printemps  ")).toBe("Série TikTok printemps");
    expect(validateProjectName("a".repeat(PROJECT_NAME_MAX_LENGTH))).toBe(
      "a".repeat(PROJECT_NAME_MAX_LENGTH),
    );
  });

  it("rejects an empty or whitespace-only name with the French copy", () => {
    expect(() => validateProjectName("   ")).toThrowError(ProjectValidationError);
    expect(() => validateProjectName("   ")).toThrowError(PROJECT_EMPTY_NAME_MESSAGE);
    expect(() => validateProjectName("")).toThrowError(PROJECT_EMPTY_NAME_MESSAGE);
  });

  it("rejects a 65-character name with the 64-max French copy", () => {
    expect(() => validateProjectName("a".repeat(PROJECT_NAME_MAX_LENGTH + 1))).toThrowError(
      ProjectValidationError,
    );
    expect(() => validateProjectName("a".repeat(PROJECT_NAME_MAX_LENGTH + 1))).toThrowError(
      PROJECT_NAME_TOO_LONG_MESSAGE,
    );
  });
});

describe("createProject (Story 3.6)", () => {
  it("validates (trim) BEFORE any write — no row on an empty name", async () => {
    const port = makePort();
    registerProjects(port);

    await expect(createProject(USER, "   ")).rejects.toThrowError(PROJECT_EMPTY_NAME_MESSAGE);
    expect(port.calls).toEqual([]);
  });

  it("persists the TRIMMED name through the port", async () => {
    const port = makePort();
    registerProjects(port);

    const row = await createProject(USER, "  Série TikTok printemps  ");
    expect(row.name).toBe("Série TikTok printemps");
    expect(row.userId).toBe(USER);
    expect(port.calls).toEqual([{ method: "create", args: [USER, "Série TikTok printemps"] }]);
  });
});

describe("listProjects (Story 3.6)", () => {
  it("returns the port's name-ascending rows for the operator only", async () => {
    const port = makePort();
    registerProjects(port);
    await port.create(USER, "Bêta");
    await port.create("user-2", "étranger");
    await port.create(USER, "Alpha");

    const rows = await listProjects(USER);
    expect(rows.map((row) => row.name)).toEqual(["Alpha", "Bêta"]);
    // A foreign operator's project never leaks into the listing.
    expect(rows.every((row) => row.userId === USER)).toBe(true);
  });
});

describe("renameProject (Story 3.6)", () => {
  it("persists the trimmed name on an OWNED id", async () => {
    const port = makePort();
    registerProjects(port);
    const created = await port.create(USER, "Ancien nom");

    const renamed = await renameProject(USER, created.id, "  Nouveau nom  ");
    expect(renamed.name).toBe("Nouveau nom");
  });

  it("validates the same rules as create — no write on an empty name", async () => {
    const port = makePort();
    registerProjects(port);
    const created = await port.create(USER, "Ancien nom");

    await expect(renameProject(USER, created.id, "   ")).rejects.toThrowError(
      PROJECT_EMPTY_NAME_MESSAGE,
    );
    expect(port.calls.filter((call) => call.method === "rename")).toEqual([]);
  });

  it("an absent or FOREIGN id throws the French access copy — existence never leaked", async () => {
    const port = makePort();
    registerProjects(port);
    const created = await port.create(USER, "Projet");

    await expect(renameProject(USER, "absent", "Nouveau")).rejects.toThrowError(
      ProjectAccessError,
    );
    await expect(renameProject(USER, "absent", "Nouveau")).rejects.toThrowError(
      PROJECT_UNKNOWN_MESSAGE,
    );
    // Same behavior for another operator's project.
    await expect(renameProject("user-2", created.id, "Nouveau")).rejects.toThrowError(
      PROJECT_UNKNOWN_MESSAGE,
    );
    expect(port.rows.get(created.id)?.name).toBe("Projet");
  });
});

describe("deleteProject (Story 3.6)", () => {
  it("resolves true on an owned id — the FK detaches the generations (adapter concern)", async () => {
    const port = makePort();
    registerProjects(port);
    const created = await port.create(USER, "Projet");

    await expect(deleteProject(USER, created.id)).resolves.toBe(true);
    expect(port.rows.has(created.id)).toBe(false);
  });

  it("an absent or FOREIGN id throws the French access copy", async () => {
    const port = makePort();
    registerProjects(port);
    const created = await port.create(USER, "Projet");

    await expect(deleteProject(USER, "absent")).rejects.toThrowError(PROJECT_UNKNOWN_MESSAGE);
    await expect(deleteProject("user-2", created.id)).rejects.toThrowError(PROJECT_UNKNOWN_MESSAGE);
    expect(port.rows.has(created.id)).toBe(true);
  });
});
