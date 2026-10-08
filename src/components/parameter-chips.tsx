"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { estimateGeneration } from "@/core/cost/estimate";
import { isProviderId, PROVIDER_CATALOG } from "@/core/providers/catalog";
import {
  errorsByParameter,
  effectiveParams,
  validateAgainstSchema,
} from "@/core/providers/validate";
import {
  acceptReference,
  modelSlotSet,
  REFERENCE_SLOTS,
  type ReferenceSlotId,
} from "@/core/references/slots";

import {
  launchGenerationAction,
  type LaunchReferencePayload,
} from "@/app/actions/generations";
import { GenerateButton } from "@/components/generate-button";
import {
  PromptBar,
  type PromptBarReferences,
} from "@/components/prompt-bar";
import type {
  CatalogModelRow,
  ParameterField,
  ParameterSchema,
} from "@/ports/catalog.port";
import { isUserParamField } from "@/ports/catalog.port";

/**
 * Parameter chips row (Story 2.2, UX-DR9 / DESIGN.md §4.2): one row —
 * Model · ratio · duration · output count — generated from the
 * adapter-exported parameter schema (AD-10: schema data is the ONLY
 * validation authority; catalog rows are display metadata). Controls are
 * native <select>s styled as chips (12 px text, 5/10 padding, radius 8,
 * 1 px interactive border; label secondary + value mono) — accessible and
 * keyboard-reachable for free, no popover machinery (UX docs leave chip
 * interaction unspecified).
 *
 * Model change: values are KEPT, never silently reset (§10 open question
 * stays unprescribed). A kept value the new schema no longer accepts flags
 * the chip: warning border + ⚠ icon + a French explanation under the row —
 * never color-only, never removed.
 *
 * Story 2.3 mounts the Generate button with the live estimate; Story 2.4
 * mounts the PromptBar as Créer's last element — the typed reference slots
 * (drag-drop AND paste AND « + Ajouter » picker, UX-DR8), the multi-line
 * prompt textarea, and the button INSIDE the bar (passed as the bar's
 * `children`) so DOM/tab order becomes chips → slots → textarea →
 * Generate (UX-DR18). Story 5.5: the slot set and the counter bound derive
 * from the SELECTED model's stored surface (`modelSlotSet`) — model-driven,
 * no slot on a model whose surface lacks the capacity.
 *
 * Story 2.5: the chips row OWNS the launch — prompt + references are lifted
 * from the PromptBar (now controlled), the object URLs are created/revoked
 * here, and the wired launch collects prompt, File[] references, modelId and
 * the effective params into `launchGenerationAction`; a success clears the
 * bar and calls `router.refresh()` so the server grid re-renders. Submitting
 * disables the button; a failed launch is surfaced with its French message.
 */

export interface ParameterChipsProps {
  /** Active synced image models (display metadata only). */
  models: readonly CatalogModelRow[];
  /** Adapter-exported schema per providerModelId (server-fed via core). */
  schemas: Readonly<Record<string, ParameterSchema>>;
  /**
   * Seed selections — the KEPT values the flagging contract is observed on
   * (a kept value the selected model's schema refuses is flagged, never
   * reset). Absent = start from the schema defaults.
   */
  initialValues?: Record<string, unknown>;
  /** Story 3.4 Réutiliser prefill: the restored prompt. */
  initialPrompt?: string;
  /**
   * Story 3.4 Réutiliser prefill: the restored model. When the id is absent
   * from `models` (drift: the row's model is no longer active) the first
   * active model is selected and the KEPT contract applies to the values —
   * never a silent reset.
   */
  initialModelId?: string;
  /**
   * Story 3.4 prefill (Réutiliser + Utiliser comme référence): the restored
   * reference slots. Reused entries bypass object-URL creation/revocation —
   * `urlsRef` only tracks File entries; their display rides the per-request
   * signed URL and their launch the core-owned reuse triple.
   */
  initialReferences?: PromptBarReferences;
}

const CHIP_CLASS =
  "flex items-center gap-1.5 rounded-control border border-border-interactive bg-surface px-[10px] py-[5px] transition-colors duration-150";
const CHIP_INVALID_CLASS =
  "flex items-center gap-1.5 rounded-control border border-status-warning bg-surface px-[10px] py-[5px] transition-colors duration-150";
const SELECT_CLASS =
  "appearance-none bg-transparent font-mono text-xs text-text outline-none";
/** Shared id of the French-explanation list (aria-describedby target). */
const CHIPS_MESSAGES_ID = "parameter-chips-messages";

/** French label of a provider id (optgroup heading of the model chip). */
export function providerLabel(provider: string): string {
  return isProviderId(provider) ? PROVIDER_CATALOG[provider].label : provider;
}

/**
 * Options of one chip control, current value KEPT: when the schema no longer
 * contains the value, it is appended so the operator still SEES the kept
 * value — the validator flags it (never silently removed or reset).
 */
export function chipOptions(field: ParameterField, keptValue: unknown): string[] {
  // Story 5.5: only the user-param kinds carry a control — the capacity kinds
  // (reference_capacity / frame_slots) are descriptors, never rendered.
  const options = isUserParamField(field)
    ? field.kind === "select"
      ? [...field.options]
      : rangeOptions(field.min, field.max)
    : [];
  const value = keptValue === undefined || keptValue === null ? null : String(keptValue);
  if (value !== null && !options.includes(value)) options.push(value);
  return options;
}

function rangeOptions(min: number, max: number): string[] {
  const options: string[] = [];
  for (let value = min; value <= max; value += 1) options.push(String(value));
  return options;
}

/** Effective params validated: kept values win, schema defaults fill the rest.
    Implementation lives in core (src/core/providers/validate.ts) since Story
    2.5 — the server recomputes the same record before the estimate/persist. */
export { effectiveParams };

/**
 * Model-change handling, extracted for the unit pin: every previously
 * selected value is KEPT (never a reset — the §10 open question stays
 * unprescribed); the new model's validator flags what it no longer accepts.
 */
export function onModelChange(values: Record<string, unknown>): Record<string, unknown> {
  return values;
}

/**
 * Field-change handling, extracted for the unit pin: a number chip converts
 * the raw select string to a real Number (an integer money-safety habit — a
 * raw string would make every value perpetually invalid); selects keep the
 * string.
 */
export function onFieldChange(
  values: Record<string, unknown>,
  field: ParameterField,
  raw: string,
): Record<string, unknown> {
  return {
    ...values,
    [field.id]: field.kind === "number" ? Number(raw) : raw,
  };
}

const EMPTY_REFERENCES: PromptBarReferences = {
  depart: null,
  fin: null,
  personnage: null,
  style: null,
};

/** Generic launch-failure copy (the action's unexpected-error line). */
const LAUNCH_GENERIC_FAILURE = "L'opération a échoué. Réessayez dans un instant.";

/** File → base64 over the server-action wire (chunked — no stack overflow). */
async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const CHUNK = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK));
  }
  return btoa(binary);
}

export function ParameterChips({
  models,
  schemas,
  initialValues,
  initialPrompt,
  initialModelId,
  initialReferences,
}: ParameterChipsProps) {
  const router = useRouter();
  // Story 3.4 prefill: the restored model is honored ONLY while it stays in
  // the active list — drift (inactive/unknown id) falls back to the first
  // active model and the values are KEPT (flagged, never silently reset).
  const restoredModelId =
    initialModelId !== undefined && models.some((model) => model.providerModelId === initialModelId)
      ? initialModelId
      : null;
  const [modelId, setModelId] = useState<string | null>(
    restoredModelId ?? models[0]?.providerModelId ?? null,
  );
  // Selections survive model changes — values are kept, never reset.
  const [values, setValues] = useState<Record<string, unknown>>(initialValues ?? {});
  // Story 2.5: the lifted launch state (prompt + references — the bar is
  // controlled); the object URLs are created/revoked here.
  const [prompt, setPrompt] = useState(initialPrompt ?? "");
  const [references, setReferences] = useState<PromptBarReferences>(
    initialReferences ?? EMPTY_REFERENCES,
  );
  const [submitting, setSubmitting] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  const schema = modelId !== null ? (schemas[modelId] ?? null) : null;
  const fields = schema?.fields ?? [];
  const params = schema ? effectiveParams(schema, values) : {};
  const validation = schema ? validateAgainstSchema(schema, params) : ({ ok: true } as const);
  const messages = validation.ok ? {} : errorsByParameter(validation.errors);

  // Story 5.5: the selected model's slot set derives from ITS stored surface
  // (reference_capacity / frame_slots descriptors) — the bar renders exactly
  // these slots with the surface's exact counter max; a model without the
  // capacity renders no slot (AC 3).
  const slotSet = modelSlotSet(schema);

  // Story 2.3: the live estimate — the selected row's per-output price × the
  // effective output count, recomputed synchronously on every chip change
  // (pure core call, no network). No selected row (empty model list) or an
  // unpriced row degrades to the « Prix indisponible » fallback, never a
  // crash and never a locally re-derived price (AD-5 sole-writer).
  const selectedModel = models.find((model) => model.providerModelId === modelId) ?? null;
  const estimate = selectedModel
    ? estimateGeneration(selectedModel, params)
    : ({ kind: "unpriced" } as const);

  const groups: { provider: string; label: string; models: CatalogModelRow[] }[] = [];
  for (const model of models) {
    const group = groups.find((entry) => entry.provider === model.provider);
    if (group) group.models.push(model);
    else groups.push({ provider: model.provider, label: providerLabel(model.provider), models: [model] });
  }

  // Reference lifecycle: the object URL is created on accept, revoked on
  // replace and on unmount (never leaked) — the mirror ref lets a multi-file
  // event see the just-assigned slots. Story 3.4: prefilled REUSED entries
  // bypass the object-URL lifecycle entirely (their display rides the
  // per-request signed URL) — urlsRef only ever tracks File entries.
  const urlsRef = useRef<Partial<Record<ReferenceSlotId, string>>>({});
  const referencesRef = useRef<PromptBarReferences>(initialReferences ?? EMPTY_REFERENCES);

  useEffect(() => {
    const urls = urlsRef.current;
    return () => {
      for (const url of Object.values(urls)) {
        if (url) URL.revokeObjectURL(url);
      }
    };
  }, []);

  const assignReference = (slotId: ReferenceSlotId, file: File) => {
    const previous = urlsRef.current[slotId];
    if (previous) URL.revokeObjectURL(previous);
    const url = URL.createObjectURL(file);
    urlsRef.current[slotId] = url;
    referencesRef.current = { ...referencesRef.current, [slotId]: { file, url } };
    setReferences((current) => ({ ...current, [slotId]: { file, url } }));
  };

  /**
   * Untargeted routing (the bar delegates): the mirror sees the just-assigned
   * slots within one multi-file event. The pure core decision decides: wrong
   * type → type rejection at the first empty MODEL slot; no free slot → count
   * rejection near the slots; otherwise assign. Story 5.5: the routing walks
   * the model's slot set — a capacity-less model rejects as full (count).
   */
  const acceptUntargeted = (
    file: File,
  ):
    | { assigned: true }
    | { assigned: false; target: ReferenceSlotId | "bar"; reason: "type" | "count" } => {
    const empty = slotSet.slots.find((slot) => referencesRef.current[slot.id] === null);
    const decision = acceptReference({ contentType: file.type }, empty === undefined);
    if (decision.kind === "reject") {
      return {
        assigned: false,
        reason: decision.reason,
        target: decision.reason === "count" ? "bar" : (empty?.id ?? "bar"),
      };
    }
    // An accept implies occupied was false, so a free slot exists.
    if (empty !== undefined) assignReference(empty.id, file);
    return { assigned: true };
  };

  const clearReferences = () => {
    for (const url of Object.values(urlsRef.current)) {
      if (url) URL.revokeObjectURL(url);
    }
    urlsRef.current = {};
    referencesRef.current = EMPTY_REFERENCES;
    setReferences(EMPTY_REFERENCES);
  };

  /**
   * The launch (Story 2.5): collect prompt, references (base64 over the
   * server-action wire), modelId and the effective params into the action;
   * a success clears the bar and refreshes so the server grid re-renders;
   * a failure surfaces the action's French message (role=alert at the
   * button). Submitting disables the button — no double fire.
   */
  const launch = async (): Promise<void> => {
    if (submitting || modelId === null) return;
    setSubmitting(true);
    setLaunchError(null);
    try {
      // Story 3.4: the collected references keep the pinned slot order and
      // split by variant — File entries ride base64 (Story 2.5 path, byte
      // for byte), reused entries ride the core-owned reuse triple (no
      // base64, no client fetch of the bucket object).
      const referencesPayload: LaunchReferencePayload[] = [];
      for (const slot of REFERENCE_SLOTS) {
        const reference = referencesRef.current[slot.id];
        if (!reference) continue;
        if ("file" in reference) {
          referencesPayload.push({
            kind: "upload",
            slot: slot.id,
            fileName: reference.file.name,
            contentType: reference.file.type,
            base64: await fileToBase64(reference.file),
          });
        } else {
          referencesPayload.push({
            kind: "reuse",
            slot: slot.id,
            sourceGenerationId: reference.sourceGenerationId,
            sourceKey: reference.sourceKey,
            contentType: reference.contentType,
          });
        }
      }
      const result = await launchGenerationAction({
        prompt,
        modelId,
        params,
        references: referencesPayload,
      });
      if (!result.ok) {
        setLaunchError(result.error ?? LAUNCH_GENERIC_FAILURE);
        return;
      }
      setPrompt("");
      clearReferences();
      router.refresh();
    } catch {
      setLaunchError(LAUNCH_GENERIC_FAILURE);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {/* Model chip — grouped by provider (optgroups = native, accessible). */}
        <label className={CHIP_CLASS}>
          <span className="text-xs text-text-secondary">Modèle</span>
          <select
            aria-label="Modèle"
            className={SELECT_CLASS}
            value={modelId ?? ""}
            onChange={(event) => {
              setModelId(event.target.value);
              setValues((current) => onModelChange(current));
            }}
          >
            {groups.map((group) => (
              <optgroup key={group.provider} label={group.label}>
                {group.models.map((model) => (
                  <option key={model.providerModelId} value={model.providerModelId}>
                    {model.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>

        {/* One chip per USER-PARAM schema field, in schema order — the 5.5
            capacity kinds (reference_capacity / frame_slots) are descriptors:
            never a control (chipOptions already returns [] for them). */}
        {schema !== null &&
          fields
            .filter(isUserParamField)
            .map((field) => {
              const value = params[field.id];
              const invalid = messages[field.id] !== undefined;
              return (
                <label
                  key={field.id}
                  className={invalid ? CHIP_INVALID_CLASS : CHIP_CLASS}
                >
                  <span className="text-xs text-text-secondary">{field.label}</span>
                  {invalid && <span aria-hidden="true" className="text-xs text-status-warning">⚠</span>}
                  <select
                    aria-label={field.label}
                    aria-invalid={invalid || undefined}
                    aria-describedby={invalid ? CHIPS_MESSAGES_ID : undefined}
                    className={SELECT_CLASS}
                    value={value === undefined || value === null ? "" : String(value)}
                    onChange={(event) => {
                      const raw = event.target.value;
                      setValues((current) => onFieldChange(current, field, raw));
                    }}
                  >
                    {chipOptions(field, value).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
              );
            })}
      </div>

      {/* French explanations under the row — icon + text, never color-only.
          The id is referenced by aria-describedby from every invalid select,
          so the flag and its reason are programmatically associated. */}
      {Object.keys(messages).length > 0 && (
        <ul id={CHIPS_MESSAGES_ID} className="flex flex-col gap-1" aria-live="polite">
          {Object.entries(messages).map(([parameter, message]) => (
            <li key={parameter} className="flex items-center gap-1.5 text-xs text-status-warning">
              <span aria-hidden="true">⚠</span>
              <span>{message}</span>
            </li>
          ))}
        </ul>
      )}
      {/* Story 2.4 + 2.5: the controlled Prompt bar as Créer's last element —
          the four typed reference slots + prompt textarea, with the wired
          Generate button as its trailing child so the tab order ends
          prompt → Generate (UX-DR18). */}
      <PromptBar
        prompt={prompt}
        onPromptChange={setPrompt}
        references={references}
        slots={slotSet.slots}
        maxSlots={slotSet.max}
        onAssign={assignReference}
        onAccept={acceptUntargeted}
      >
        <GenerateButton
          estimate={estimate}
          onLaunch={launch}
          submitting={submitting}
          error={launchError}
        />
      </PromptBar>
    </div>
  );
}
