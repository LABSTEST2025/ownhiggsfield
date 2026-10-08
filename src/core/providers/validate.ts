/**
 * Generic schema-driven validator (Story 2.2, AD-10). Pure and generic over
 * schema DATA: the closed `ParameterField` vocabulary comes from the
 * adapter-exported schema (the single validation authority), this module only
 * interprets it — no hand-built per-form validation. Consumed by the chips
 * client component (src/components/parameter-chips.tsx) and later by Story
 * 2.5's pre-enqueue validation.
 *
 * Messages are French (UX register): « Paramètre invalide : … », one per
 * offending parameter, value quoted — the operator keeps the value, the flag
 * explains why it is invalid.
 *
 * Story 5.5: the reference/frame capacity kinds (`reference_capacity`,
 * `frame_slots`) are NON-scalar descriptors — no user parameter rides them.
 * They validate as always-absent (no error at any value — a stray client
 * value is simply not a launch param) and `effectiveParams` never emits them,
 * so the capacity descriptors cannot leak into the transport payload.
 */
import type { ParameterField, ParameterSchema } from "../../ports/catalog.port";
import { isUserParamField } from "../../ports/catalog.port";

export interface ParameterError {
  /** The offending field id ("ratio", "duration", "output_count", "aspect_ratio", "resolution", "n"). */
  parameter: string;
  message: string;
}

export type SchemaValidationResult =
  | { ok: true }
  | { ok: false; errors: ParameterError[] };

function fieldLabel(field: ParameterField): string {
  return field.label.toLowerCase();
}

function validateField(field: ParameterField, value: unknown): ParameterError | null {
  if (!isUserParamField(field)) {
    // Story 5.5: a capacity descriptor is not a launch parameter — any value
    // (there is none: effectiveParams never emits one) validates as absent.
    return null;
  }
  if (value === undefined || value === null) {
    // Not selected yet — the control shows the schema default; not an error.
    return null;
  }
  if (field.kind === "select") {
    if (typeof value !== "string" || !field.options.includes(value)) {
      return {
        parameter: field.id,
        message: `Paramètre invalide : ${fieldLabel(field)} « ${String(value)} » n'est pas accepté par ce modèle.`,
      };
    }
    return null;
  }
  // kind: "number" — integer within [min, max].
  if (typeof value !== "number" || !Number.isInteger(value)) {
    return {
      parameter: field.id,
      message: `Paramètre invalide : ${fieldLabel(field)} doit être un nombre entier.`,
    };
  }
  if (value < field.min || value > field.max) {
    return {
      parameter: field.id,
      message: `Paramètre invalide : ${fieldLabel(field)} doit être entre ${field.min} et ${field.max}.`,
    };
  }
  return null;
}

/** Validates a params record against the schema; one French message per invalid parameter. */
export function validateAgainstSchema(
  schema: ParameterSchema,
  params: Record<string, unknown>,
): SchemaValidationResult {
  const errors: ParameterError[] = [];
  for (const field of schema.fields) {
    const error = validateField(field, params[field.id]);
    if (error) errors.push(error);
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/** French messages keyed by parameter id — the chips row's per-chip flagging. */
export function errorsByParameter(errors: readonly ParameterError[]): Record<string, string> {
  const byParameter: Record<string, string> = {};
  for (const error of errors) {
    byParameter[error.parameter] ??= error.message;
  }
  return byParameter;
}

/**
 * Effective params: kept values win, schema defaults fill the rest. Extracted
 * from the chips component (Story 2.5): the SERVER recomputes the same
 * effective record before the estimate/persist (AD-5 — the client value is
 * never trusted), so one spelling lives in core and the component re-exports
 * it.
 */
export function effectiveParams(
  schema: ParameterSchema,
  values: Record<string, unknown>,
): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const field of schema.fields) {
    // Story 5.5: the capacity descriptors are NOT parameters — the transport
    // payload (and the estimator's `n` read) never sees them.
    if (!isUserParamField(field)) continue;
    params[field.id] = values[field.id] ?? field.default;
  }
  return params;
}
