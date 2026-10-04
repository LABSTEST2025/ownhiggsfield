/**
 * Generation server actions (Story 2.5, AD-4/AD-9): launch + cancel are
 * server-only. Thin surface → core (`launchGeneration` / `cancelGeneration` —
 * validation, estimate recompute, key resolution, reference uploads, the
 * same-transaction enqueue) with French errors, never a trap for the
 * operator. Unauthenticated calls are denied with a French message
 * (ActionResult idiom of actions/keys.ts).
 */
"use server";

import { revalidatePath } from "next/cache";

import { createLogger } from "@/core/observability/logger";
import { getOptionalSession } from "@/core/auth/session";
// Server actions execute outside the render path: register the session and
// key/jobs/catalog/generations/storage ports here too (side-effect imports —
// scoped hexagonal-boundary exceptions, mirrored in eslint.config.mjs and
// tests/architecture.test.ts). The providers register feeds the AD-10 schema
// authority to core's launch validation.
import "@/adapters/auth/register";
import "@/adapters/persistence/register";
import "@/adapters/providers/register";
import {
  cancelGeneration,
  deleteGeneration,
  launchGeneration,
  relaunchGeneration,
  varyGeneration,
  setGenerationFavorite,
  setGenerationProject,
  GenerationAccessError,
  GENERATION_NOT_DELETABLE_MESSAGE,
  GENERATION_UNKNOWN_MESSAGE,
  LaunchParametersError,
  LaunchValidationError,
  type LaunchReferenceInput,
} from "@/core/jobs/generation";
import {
  createProject,
  deleteProject,
  renameProject,
  ProjectAccessError,
  ProjectValidationError,
  PROJECT_UNKNOWN_MESSAGE,
} from "@/core/projects";
import type { ReferenceSlotId } from "@/core/references/slots";

const logger = createLogger({ service: "nova-web", bindings: { domain: "generations" } });

export interface ActionResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

const SESSION_EXPIRED = "Session expirée. Reconnectez-vous.";
const UNEXPECTED_FAILURE = "L'opération a échoué. Réessayez dans un instant.";

/**
 * One reference over the wire (Story 3.4 union): `upload` = the client file,
 * base64-encoded (≤10 Mo cap); `reuse` = the relaunch idiom over the wire —
 * the source row id + the claimed bucket key/contentType, resolved and
 * recorded VERBATIM server-side (no re-upload, no client fetch).
 */
export type LaunchReferencePayload =
  | {
      kind: "upload";
      slot: string;
      fileName: string;
      contentType: string;
      base64: string;
    }
  | {
      kind: "reuse";
      slot: string;
      sourceGenerationId: string;
      sourceKey: string;
      contentType: string;
    };

export interface LaunchGenerationInput {
  prompt: string;
  modelId: string;
  params: Record<string, unknown>;
  references: LaunchReferencePayload[];
}

function decodeReferences(payload: LaunchReferencePayload[]): LaunchReferenceInput[] {
  return payload.map((reference) => {
    if (reference.kind === "reuse") {
      return {
        kind: "reuse" as const,
        slot: reference.slot as ReferenceSlotId,
        sourceGenerationId: reference.sourceGenerationId,
        sourceKey: reference.sourceKey,
        contentType: reference.contentType,
      };
    }
    return {
      kind: "upload" as const,
      slot: reference.slot as ReferenceSlotId,
      fileName: reference.fileName,
      contentType: reference.contentType,
      // Node-side base64 decode — never the per-character atob walk (a 10 MB
      // payload is tens of millions of callbacks on the event loop).
      bytes: new Uint8Array(Buffer.from(reference.base64, "base64")),
    };
  });
}

export async function launchGenerationAction(
  input: LaunchGenerationInput,
): Promise<ActionResult<{ id: string }>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    const { id } = await launchGeneration(session.id, {
      prompt: input.prompt,
      modelId: input.modelId,
      params: input.params,
      references: decodeReferences(input.references),
    });
    revalidatePath("/creer");
    return { ok: true, data: { id } };
  } catch (error) {
    // Validation errors carry their own French copy — surfaced verbatim (never
    // the generic failure line). Parameter errors surface their FULL joined
    // list (the I/O matrix's per-parameter messages), not just the first.
    if (error instanceof LaunchParametersError) {
      return { ok: false, error: error.errors.map((parameterError) => parameterError.message).join(" ") };
    }
    if (error instanceof LaunchValidationError) return { ok: false, error: error.message };
    logger.error("launchGenerationAction failed", { error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

export async function cancelGenerationAction(id: string): Promise<ActionResult<true>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    await cancelGeneration(session.id, id);
    revalidatePath("/creer");
    return { ok: true, data: true };
  } catch (error) {
    if (error instanceof GenerationAccessError) return { ok: false, error: error.message };
    logger.error("cancelGenerationAction failed", { id, error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

/** Story 2.7 Relancer: thin over-core surface, same shape as the cancel action. */
export async function relaunchGenerationAction(id: string): Promise<ActionResult<{ id: string }>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    const { id: newId } = await relaunchGeneration(session.id, id);
    revalidatePath("/creer");
    return { ok: true, data: { id: newId } };
  } catch (error) {
    // Validation errors carry their own French copy — surfaced verbatim.
    if (error instanceof LaunchValidationError) return { ok: false, error: error.message };
    if (error instanceof GenerationAccessError) return { ok: false, error: error.message };
    logger.error("relaunchGenerationAction failed", { id, error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

/** Story 3.4 Variation: thin over-core surface, same shape as the relaunch action. */
export async function varyGenerationAction(id: string): Promise<ActionResult<{ id: string }>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    const { id: newId } = await varyGeneration(session.id, id);
    revalidatePath("/creer");
    return { ok: true, data: { id: newId } };
  } catch (error) {
    // Validation errors carry their own French copy — surfaced verbatim.
    if (error instanceof LaunchValidationError) return { ok: false, error: error.message };
    if (error instanceof GenerationAccessError) return { ok: false, error: error.message };
    logger.error("varyGenerationAction failed", { id, error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

/**
 * Story 3.5 favorite toggle: thin over-core surface, same shape as the cancel
 * action. A persisted flip revalidates the Bibliothèque (the gallery is the
 * only surface that renders favorites); an absent or foreign id resolves
 * French-error with the grid unchanged — the toggle is free and reversible,
 * no toast noise on success (the refreshed ★/☆ IS the confirmation).
 */
export async function toggleGenerationFavoriteAction(
  id: string,
  favorite: boolean,
): Promise<ActionResult<true>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    const persisted = await setGenerationFavorite(session.id, id, favorite);
    if (!persisted) return { ok: false, error: GENERATION_UNKNOWN_MESSAGE };
    revalidatePath("/bibliotheque");
    return { ok: true, data: true };
  } catch (error) {
    if (error instanceof GenerationAccessError) return { ok: false, error: error.message };
    logger.error("toggleGenerationFavoriteAction failed", { id, error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

/**
 * Story 3.6 project mutations — the story's only new server-action surface,
 * FOUR thin actions in THIS already-scoped file (zero new boundary
 * exceptions): same idiom as the favorite toggle — session guard → core call
 * → error mapping (ProjectValidationError/ProjectAccessError verbatim, else
 * the generic failure line) → success revalidates /bibliotheque. No toast on
 * success anywhere (the refreshed manager row/select IS the confirmation —
 * Story 3.5 idiom); failures surface the French copy verbatim.
 */
export async function createProjectAction(name: string): Promise<ActionResult<{ id: string }>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    const project = await createProject(session.id, name);
    revalidatePath("/bibliotheque");
    return { ok: true, data: { id: project.id } };
  } catch (error) {
    if (error instanceof ProjectValidationError) return { ok: false, error: error.message };
    logger.error("createProjectAction failed", { error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

export async function renameProjectAction(
  projectId: string,
  name: string,
): Promise<ActionResult<{ id: string }>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    const project = await renameProject(session.id, projectId, name);
    revalidatePath("/bibliotheque");
    return { ok: true, data: { id: project.id } };
  } catch (error) {
    // Validation errors carry their own French copy — surfaced verbatim.
    if (error instanceof ProjectValidationError) return { ok: false, error: error.message };
    if (error instanceof ProjectAccessError) return { ok: false, error: error.message };
    logger.error("renameProjectAction failed", { projectId, error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

export async function deleteProjectAction(projectId: string): Promise<ActionResult<true>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    await deleteProject(session.id, projectId);
    revalidatePath("/bibliotheque");
    return { ok: true, data: true };
  } catch (error) {
    if (error instanceof ProjectAccessError) return { ok: false, error: error.message };
    logger.error("deleteProjectAction failed", { projectId, error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

/**
 * Assignment (Story 3.6): a null projectId DETACHES the generation. The two
 * core guards map to their distinct French copies (the result-union arms);
 * success is toast-free at the call sites (the refreshed select IS the
 * confirmation).
 */
export async function assignGenerationProjectAction(
  generationId: string,
  projectId: string | null,
): Promise<ActionResult<true>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    const result = await setGenerationProject(session.id, generationId, projectId);
    if (result === "generation_unknown") return { ok: false, error: GENERATION_UNKNOWN_MESSAGE };
    if (result === "project_unknown") return { ok: false, error: PROJECT_UNKNOWN_MESSAGE };
    revalidatePath("/bibliotheque");
    return { ok: true, data: true };
  } catch (error) {
    if (error instanceof GenerationAccessError) return { ok: false, error: error.message };
    if (error instanceof ProjectAccessError) return { ok: false, error: error.message };
    logger.error("assignGenerationProjectAction failed", { generationId, projectId, error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

/**
 * Story 3.7 deletion — the story's only new server action: the same idiom as
 * the assignment (session guard → core call → union-to-French mapping →
 * success revalidates /bibliotheque). The grace window is client state; THIS
 * action runs only at finalization (the host's expiry), never during it.
 * Zero new boundary exceptions (this file is already allowlisted).
 */
export async function deleteGenerationAction(id: string): Promise<ActionResult<true>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    const result = await deleteGeneration(session.id, id);
    if (result === "generation_unknown") return { ok: false, error: GENERATION_UNKNOWN_MESSAGE };
    if (result === "not_deletable") return { ok: false, error: GENERATION_NOT_DELETABLE_MESSAGE };
    revalidatePath("/bibliotheque");
    return { ok: true, data: true };
  } catch (error) {
    if (error instanceof GenerationAccessError) return { ok: false, error: error.message };
    logger.error("deleteGenerationAction failed", { id, error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}
