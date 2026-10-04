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
  launchGeneration,
  relaunchGeneration,
  GenerationAccessError,
  LaunchParametersError,
  LaunchValidationError,
  type LaunchReferenceInput,
} from "@/core/jobs/generation";
import type { ReferenceSlotId } from "@/core/references/slots";

const logger = createLogger({ service: "nova-web", bindings: { domain: "generations" } });

export interface ActionResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

const SESSION_EXPIRED = "Session expirée. Reconnectez-vous.";
const UNEXPECTED_FAILURE = "L'opération a échoué. Réessayez dans un instant.";

/** One reference over the wire: the client file, base64-encoded (≤10 Mo cap). */
export interface LaunchReferencePayload {
  slot: string;
  fileName: string;
  contentType: string;
  base64: string;
}

export interface LaunchGenerationInput {
  prompt: string;
  modelId: string;
  params: Record<string, unknown>;
  references: LaunchReferencePayload[];
}

function decodeReferences(payload: LaunchReferencePayload[]): LaunchReferenceInput[] {
  return payload.map((reference) => ({
    slot: reference.slot as ReferenceSlotId,
    fileName: reference.fileName,
    contentType: reference.contentType,
    // Node-side base64 decode — never the per-character atob walk (a 10 MB
    // payload is tens of millions of callbacks on the event loop).
    bytes: new Uint8Array(Buffer.from(reference.base64, "base64")),
  }));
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
