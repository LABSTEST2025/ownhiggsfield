/**
 * Generation job policy (Story 2.5, AD-4/AD-5/AD-9) — the closed vocabulary,
 * validation, transition machine and money rules for generations. Pure or
 * port-driven only: the persistence/queue/storage mechanics sit behind the
 * GenerationsPort (src/ports/generations.port.ts), the StoragePort and the
 * JobsPort; every constant the worker/sweeper honour is NAMED here.
 *
 * AD-4 invariants encoded in this module:
 *  - a launch is validated BEFORE any write (French errors, per-parameter for
 *    schema violations — AD-10 schema authority via validateAgainstSchema);
 *  - the estimate is RECOMPUTED server-side with core `estimateGeneration`
 *    (AD-5 sole writer of estimated_cost) — the client value is never trusted
 *    — and frozen at insert with `pricedAt`;
 *  - the status machine is CLOSED: queued → running → completed | failed |
 *    cancelled. `canTransition`/`statusesThatCanTransitionTo` are THE machine
 *    encoding — the persistence adapter derives its SQL guards from them
 *    (never a hand-copied status list);
 *  - `billed` is set ONLY from a response `UsageCostReport` (moneyFromUsage)
 *    or by reconciliation — adapter classification never sets it. Tri-state
 *    (Story 2.7): null = determination pending on the terminal row; resolved
 *    rows carry costSource ∈ {provider, estimated}. The reconciliation leg
 *    (core/jobs/reconciliation.ts) resolves pending rows through the helpers
 *    below, never around them.
 */
import type { CatalogModelRow } from "../../ports/catalog.port";
import type { GenerationKind } from "../../ports/provider.port";
import type { MicroUsdInt } from "../shared/micro-usd";
import { formatUsd } from "../shared/micro-usd";
import { uuidv7 } from "../shared/uuid";
import { estimateGeneration } from "../cost/estimate";
import { createLogger } from "../observability/logger";
import {
  validateAgainstSchema,
  effectiveParams,
  type ParameterError,
} from "../providers/validate";
import {
  MAX_REFERENCES,
  modelSlotSet,
  REFERENCE_SLOTS,
  type ModelSlotSet,
  type ReferenceSlot,
  type ReferenceSlotId,
} from "../references/slots";
import type { ParameterSchema } from "../../ports/catalog.port";
import { isProviderId, PROVIDER_CATALOG } from "../providers/catalog";
import { getCatalogStore } from "../providers/catalog-registry";
import { getProviderModule } from "../providers/registry";
import { resolveParameterSchema } from "../providers/models";
import { getKeyStore } from "../keys/registry";
import { getProjects } from "../projects/registry";
import { getJobs, getGenerations } from "./registry";
import { getStorage } from "../storage/registry";
import type { StoragePort } from "../../ports/storage.port";
import type {
  GenerationLaunchCommand,
  GenerationsPort,
} from "../../ports/generations.port";

const log = createLogger({ service: "nova-web", bindings: { domain: "generations" } });

// ---------------------------------------------------------------------------
// Closed status machine — THE one encoding (the adapter derives its SQL guards
// from TRANSITIONS; queued → completed is structurally impossible).
// ---------------------------------------------------------------------------

export type GenerationStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export const GENERATION_STATUSES: readonly GenerationStatus[] = [
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
];

/** Allowed source statuses per target — derived once from the closed table.
 *  `queued → failed` is part of the machine: a submit that never reached
 *  `running` (ProviderError, key_invalid, internal crash) and the stuck-queued
 *  sweep must land the row `failed` — the I/O matrix pins "row queued → submit
 *  ProviderError → row failed". `queued → completed` stays forbidden. */
const TRANSITIONS: Readonly<Record<GenerationStatus, readonly GenerationStatus[]>> = {
  queued: ["running", "failed", "cancelled"],
  running: ["completed", "failed", "cancelled"],
  completed: [],
  failed: [],
  cancelled: [],
};

export function canTransition(from: GenerationStatus, to: GenerationStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Source statuses that may reach `to` — the persistence guard derives from this. */
export function statusesThatCanTransitionTo(to: GenerationStatus): GenerationStatus[] {
  return GENERATION_STATUSES.filter((from) => canTransition(from, to));
}

export function isTerminalStatus(status: GenerationStatus): boolean {
  return TRANSITIONS[status].length === 0;
}

// ---------------------------------------------------------------------------
// Money rules (AD-5/AD-6): usage present → provider-confirmed real cost and
// billed=true; absent → estimate stays the displayed truth (estimated).
// ---------------------------------------------------------------------------

/** The adapter-captured response usage (UsageCostReport at the port edge). */
export interface GenerationUsage {
  costMicroUsd: MicroUsdInt;
  rawCostUsd: number;
  isByok: boolean | null;
}

export interface GenerationMoneyFields {
  realCost: MicroUsdInt | null;
  rawCostUsd: number | null;
  isByok: boolean | null;
  costSource: "provider" | "estimated" | null;
  /** Tri-state (Story 2.7): null = determination pending, true/false = determined. */
  billed: boolean | null;
}

/**
 * THE money mapping: `billed` and `costSource` are decided HERE and nowhere
 * else. A response usage → provider-confirmed real cost, billed true. A null
 * usage → PENDING (`billed: null`, no costSource) — the terminal transition
 * no longer stamps `estimated`/unbilled prematurely: the reconciliation leg
 * resolves the pending rows (through this module's helpers, never around
 * them).
 */
export function moneyFromUsage(usage: GenerationUsage | null): GenerationMoneyFields {
  if (usage === null) {
    return { realCost: null, rawCostUsd: null, isByok: null, costSource: null, billed: null };
  }
  return {
    realCost: usage.costMicroUsd,
    rawCostUsd: usage.rawCostUsd,
    isByok: usage.isByok,
    costSource: "provider",
    billed: true,
  };
}

/**
 * Resolve-without-figure (Story 2.7 reconciliation): the money question is
 * answered with the estimate — costSource "estimated", billed false. Used
 * when reconciliation finds no match past the bounded window, the provider
 * lacks the capability, or the row has no provider task id.
 */
export function estimatedMoneyFields(): GenerationMoneyFields {
  return { realCost: null, rawCostUsd: null, isByok: null, costSource: "estimated", billed: false };
}

// ---------------------------------------------------------------------------
// Row / view DTOs
// ---------------------------------------------------------------------------

/** One recorded reference on the row (bucket key + content type + bytes). */
export interface GenerationReferenceRecord {
  slot: ReferenceSlotId;
  key: string;
  contentType: string;
  bytes: number;
}

/** One recorded output on the row (uploaded to the bucket BEFORE completion). */
export interface GenerationOutputRecord {
  key: string;
  contentType: string;
  bytes: number;
}

/**
 * Full row as read through the port. Dates are ISO 8601 at this edge
 * (timestamptz UTC inside Postgres — the SafeKeyRecord precedent).
 */
export interface GenerationRow {
  id: string;
  userId: string;
  provider: string;
  providerModelId: string;
  modelLabel: string;
  kind: GenerationKind;
  prompt: string;
  params: Record<string, unknown>;
  references: GenerationReferenceRecord[];
  keyId: string;
  providerTaskId: string | null;
  status: GenerationStatus;
  /** Tri-state: null = détermination du débit en cours (reconciliation pending). */
  billed: boolean | null;
  stale: boolean;
  /** Operator favorite (Story 3.5) — persisted per generation. */
  favorite: boolean;
  /** Owner project (Story 3.6) — at most one; null while unassigned. */
  projectId: string | null;
  costSource: "provider" | "estimated" | null;
  estimatedCost: MicroUsdInt;
  pricedAt: string;
  realCost: MicroUsdInt | null;
  rawCostUsd: number | null;
  isByok: boolean | null;
  outputs: GenerationOutputRecord[] | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

/** One completed output as rendered by the grid: per-request signed URL. */
export interface GenerationOutputView {
  url: string;
  contentType: string;
  kind: GenerationKind;
}

/** The closed read shape for the grid / poll endpoint — never key material. */
export interface GenerationView {
  id: string;
  status: GenerationStatus;
  stale: boolean;
  /** Operator favorite (Story 3.5) — the meta row's ★/☆ toggle state. */
  favorite: boolean;
  /** Owner project (Story 3.6) — the card's assignment select state. */
  projectId: string | null;
  kind: GenerationKind;
  promptExcerpt: string;
  modelLabel: string;
  /** Mono money label (« Remboursé » on an unbilled cancel, the pending copy
   *  while the determination is open, else the cost). */
  moneyLabel: string;
  /** True when the displayed cost is still the estimate (« estimé » chip). */
  moneyEstimated: boolean;
  outputs: GenerationOutputView[];
  canCancel: boolean;
  errorMessage: string | null;
  /** ISO start of the run (running elapsed label) — null until running. */
  startedAt: string | null;
  /** Closed ProviderError code (key_invalid drives the distinct treatment). */
  errorCode: string | null;
  /** Schema-labeled parameter summary (« Ratio 1:1 · Nombre d'images 2 »). */
  paramsSummary: string;
  /** Tri-state billed truth — the grid renders the flag via generationBilledFlagLabel. */
  billed: boolean | null;
  createdAt: string;
}

/** One schema-labeled dossier parameter (AD-10: the schema's French label,
 *  never a raw key). */
export interface GenerationDetailParameter {
  label: string;
  value: string;
}

/** One recorded reference as the viewer renders it: per-request signed URL +
 *  the pinned slot label (REFERENCE_SLOTS vocabulary). */
export interface GenerationDetailReferenceView {
  url: string;
  contentType: string;
  slotLabel: string;
}

/**
 * The closed dossier shape (Story 3.2, UX-DR10) — the full row as the
 * fullscreen viewer renders it, assembled ONLY here (never in the component):
 * full prompt, schema-labeled parameters (drift → empty), seed only when the
 * row carries one, core duration label, the single money mapping, and
 * per-request signed URLs for the outputs AND the references (AD-9).
 */
export interface GenerationDetailView {
  id: string;
  status: GenerationStatus;
  /** Owner project (Story 3.6) — the viewer record panel's select state. */
  projectId: string | null;
  kind: GenerationKind;
  /** The row's FULL prompt — never the excerpt. */
  prompt: string;
  modelLabel: string;
  /** Mono « Seed » only when the row's params carry one — never fabricated. */
  seed: string | null;
  /** Full labeled parameter list; schema drift degrades to empty (house tolerance). */
  parameters: GenerationDetailParameter[];
  /** Slot-labeled reference thumbnails; a failed mint drops that thumbnail. */
  references: GenerationDetailReferenceView[];
  /** Per-request signed outputs; a failed mint drops that output. */
  outputs: GenerationOutputView[];
  /** THE money mapping's label — the figure or the pending/Remboursé copy. */
  moneyLabel: string;
  moneyEstimated: boolean;
  /** Real-cost presence — the « Coût réel » vs « Coût estimé » heading. */
  realCost: MicroUsdInt | null;
  /** Core-computed run duration; null when the row has no start/end pair. */
  durationLabel: string | null;
}

// ---------------------------------------------------------------------------
// Named constants (the four timing constants + caps live HERE, in core).
// ---------------------------------------------------------------------------

/** Poll cadence inside the worker's bounded loop. */
export const POLL_INTERVAL_IMAGE_MS = 2_000;
export const POLL_INTERVAL_VIDEO_MS = 5_000;
/** In-handler wall-clock bound (30 min) — then the row is failed, not hung. */
export const GENERATION_TIME_BOUND_MS = 30 * 60 * 1000;
/** Crash-recovery sweep cadence (60 s). */
export const SWEEPER_INTERVAL_MS = 60_000;
/** Stuck-running sweep threshold (35 min without a row touch). */
export const STUCK_RUNNING_THRESHOLD_MS = 35 * 60 * 1000;
/** Stuck-queued sweep threshold (45 min — expireInSeconds 2400 = 40 min backstop). */
export const STUCK_QUEUED_THRESHOLD_MS = 45 * 60 * 1000;
/** Reconciliation leg cadence (Story 2.7 — same worker idiom as the sweeper). */
export const RECONCILIATION_INTERVAL_MS = 60_000;
/** Bounded retry window: a pending row older than this resolves `estimated`. */
export const RECONCILIATION_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Look-back buffer before the row's createdAt (clock skew / provider lag). */
export const RECONCILIATION_WINDOW_DELTA_MS = 5 * 60 * 1000;
/** Bounded pending-listing per reconciliation tick. */
export const RECONCILIATION_LIST_LIMIT = 50;
/** Signed-URL TTL (AD-9: short, per-request, never persisted). */
export const SIGNED_URL_TTL_SECONDS = 300;
/** Prompt cap (I/O matrix: 1–8000 chars). */
export const PROMPT_MAX_LENGTH = 8_000;
/** Reference byte cap per image (NAMED — rejected in French pre-upload). */
export const REFERENCE_MAX_BYTES = 10 * 1024 * 1024;
/** Prompt excerpt length on the grid card (~80 chars). */
export const PROMPT_EXCERPT_LENGTH = 80;
/** Bounded grid/poll listing. */
export const GENERATIONS_LIST_LIMIT = 50;
/** The always-included set of the bounded listing (the read policy below). */
export const ACTIVE_GENERATION_STATUSES: readonly GenerationStatus[] = ["queued", "running"];
/** UI poll cadence (Story 2.6 live client over /api/generations). */
export const UI_POLL_INTERVAL_MS = 3_000;
/** Job strip visible rows — the overflow renders the counter row. */
export const JOB_STRIP_MAX_ROWS = 3;
/** Strip→card highlight ring duration (auto-removed by the strip). */
export const CARD_HIGHLIGHT_MS = 1_600;

// ---------------------------------------------------------------------------
// French copy (one spelling per concept — validation, recovery, money).
// ---------------------------------------------------------------------------

export const LAUNCH_PROMPT_EMPTY_MESSAGE = "Décrivez votre génération avant de lancer : le prompt est vide.";
export const LAUNCH_PROMPT_TOO_LONG_MESSAGE = `Votre prompt est trop long (${PROMPT_MAX_LENGTH} caractères maximum).`;
export const LAUNCH_MODEL_UNKNOWN_MESSAGE = "Modèle inconnu ou inactif. Choisissez un modèle dans la liste.";
export const LAUNCH_UNPRICED_MESSAGE = "Ce modèle n'a pas de prix connu : la génération est refusée.";
export const LAUNCH_REFERENCE_TYPE_MESSAGE = "Seules les images sont acceptées en référence.";
/** Dedicated duplicate-slot copy — distinct from the count copy (server-callable surface). */
export const LAUNCH_REFERENCE_DUPLICATE_MESSAGE =
  "Chaque emplacement de référence accepte un seul fichier : retirez la référence existante avant d'en ajouter une autre.";
export const LAUNCH_REFERENCE_SIZE_MESSAGE = `Référence trop lourde : ${Math.round(REFERENCE_MAX_BYTES / (1024 * 1024))} Mo maximum par image.`;
export const LAUNCH_REFERENCE_SLOT_UNKNOWN_MESSAGE = "Emplacement de référence inconnu.";
/**
 * Story 5.5 — the model-driven French rejections. The count copy names the
 * MODEL's exact max (the I/O matrix: « French count rejection naming the
 * model max »); a max-0 model (no reference capacity in its surface) gets
 * its own line; a carried reference whose slot the model does not expose
 * (a vary carrying Personnage/Style onto a video model, Fin onto a
 * first_frame-only model) is rejected with the slot named.
 */
export const LAUNCH_REFERENCE_MODEL_NONE_MESSAGE = "Ce modèle n'accepte pas de référence.";
export function launchReferenceCountMessage(max: number): string {
  return max <= 0
    ? LAUNCH_REFERENCE_MODEL_NONE_MESSAGE
    : `Trop de références : ${max} maximum pour ce modèle.`;
}
export function launchReferenceSlotModelMessage(slotLabel: string): string {
  return `Ce modèle n'accepte pas de référence sur l'emplacement « ${slotLabel} ».`;
}
/** Worker-side copy. */
export const GENERATION_OUTPUT_SAVE_FAILURE_MESSAGE = "Le résultat n'a pas pu être sauvegardé.";
/** Story 5.5 — a stored reference object could not be read back at submit. */
export const GENERATION_REFERENCE_RESOLVE_FAILURE_MESSAGE =
  "Une référence n'a pas pu être lue depuis le stockage : la génération a été abandonnée.";
export const GENERATION_TIMEOUT_MESSAGE = "La génération a pris trop de temps et a été abandonnée.";
/** Crash-recovery copy — the stale rows the sweeper produces (distinct voices). */
export const STALE_RUNNING_MESSAGE =
  "La génération a été interrompue par un redémarrage du serveur et n'a pas pu aboutir.";
export const STALE_QUEUED_MESSAGE =
  "La génération n'a pas pu être lancée : le serveur a redémarré pendant la file d'attente.";
/** Grid card labels/icons — closed vocabulary, one spelling. */
export const GENERATION_STATE_LABELS: Readonly<Record<GenerationStatus, string>> = {
  queued: "File d'attente",
  running: "En cours",
  completed: "Terminé",
  failed: "Échoué",
  cancelled: "Annulé",
};
const GENERATION_STATE_ICONS: Readonly<Record<GenerationStatus, string>> = {
  queued: "⏳",
  running: "◐",
  completed: "✓",
  failed: "✕",
  cancelled: "⊘",
};
export const GENERATION_MONEY_REIMBURSED_LABEL = "Remboursé";
export const GENERATION_MONEY_NOT_BILLED_LABEL = "non débité";
/** Terminal card with `billed === null` — no figure until the truth lands. */
export const GENERATION_MONEY_PENDING_LABEL = "détermination du débit en cours";
export const GENERATION_MONEY_ESTIMATED_SUFFIX = "estimé";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Rejected before any write (I/O matrix) — French message, no row, no job. */
export class LaunchValidationError extends Error {}

/** Per-parameter schema violation (AD-10) — carries the ParameterError list. */
export class LaunchParametersError extends LaunchValidationError {
  readonly errors: readonly ParameterError[];

  constructor(message: string, errors: readonly ParameterError[]) {
    super(message);
    this.name = "LaunchParametersError";
    this.errors = errors;
  }
}

/** Ownership failure or vanished row on cancel/relaunch — same behavior as not-found. */
export class GenerationAccessError extends Error {}

/** THE one not-found French copy (Story 3.5 reuses it for a foreign favorite target). */
export const GENERATION_UNKNOWN_MESSAGE = "Génération introuvable.";

/** Deletion is terminal-only (Story 3.7) — French rejection otherwise. */
export const GENERATION_NOT_DELETABLE_MESSAGE =
  "Cette génération est encore en cours : attendez son terme avant de la supprimer.";

/** Relaunch is terminal-only (failed | cancelled) — French rejection otherwise. */
export const RELAUNCH_NOT_TERMINAL_MESSAGE =
  "Seules les générations échouées ou annulées peuvent être relancées.";
/** Variation is completed-only (Story 3.4) — French rejection otherwise. */
export const VARY_NOT_COMPLETED_MESSAGE =
  "Seules les générations terminées peuvent être variées.";
/** A reused reference whose source row is absent/foreign — nothing enqueued. */
export const LAUNCH_REFERENCE_REUSE_UNKNOWN_MESSAGE =
  "Référence réutilisée introuvable : la génération source n'est plus accessible.";
/** A reused reference whose key/contentType does not match the owned source row. */
export const LAUNCH_REFERENCE_REUSE_MISMATCH_MESSAGE =
  "Référence réutilisée invalide : l'objet source ne correspond pas à la génération d'origine.";

// ---------------------------------------------------------------------------
// Launch input validation (pure, unit-tested matrix)
// ---------------------------------------------------------------------------

/**
 * One reference riding a launch (Story 3.4 union). `upload`: bytes decoded by
 * the action from base64. `reuse`: the relaunch idiom over the wire — the
 * source row id + the claimed bucket key/contentType; the core resolves the
 * entry against the OWNED source row (references OR outputs) and records it
 * VERBATIM (no re-upload, no copy, no client fetch of the bucket object).
 */
export interface LaunchUploadReferenceInput {
  kind: "upload";
  slot: ReferenceSlotId;
  fileName: string;
  contentType: string;
  bytes: Uint8Array;
}

export interface LaunchReuseReferenceInput {
  kind: "reuse";
  slot: ReferenceSlotId;
  sourceGenerationId: string;
  sourceKey: string;
  contentType: string;
}

export type LaunchReferenceInput = LaunchUploadReferenceInput | LaunchReuseReferenceInput;

export interface LaunchInput {
  prompt: string;
  modelId: string;
  params: Record<string, unknown>;
  references: readonly LaunchReferenceInput[];
}

/**
 * THE reference validation over the MODEL's slot set (Story 5.5): the closed
 * vocabulary, duplicate-slot and type/size checks keep their existing French
 * copies; the COUNT and slot-membership checks run against the model's
 * derived slot set (`modelSlotSet` over the schema — the stored surface is
 * the single slot authority). A carried reference onto a model lacking the
 * slot or over the model max is refused in French, nothing enqueued.
 */
function validateLaunchReferences(
  references: readonly LaunchReferenceInput[],
  slots: readonly ReferenceSlot[],
  max: number,
): void {
  if (references.length > max) {
    throw new LaunchValidationError(launchReferenceCountMessage(max));
  }
  const seen = new Set<string>();
  for (const reference of references) {
    if (!REFERENCE_SLOTS.some((slot) => slot.id === reference.slot)) {
      throw new LaunchValidationError(LAUNCH_REFERENCE_SLOT_UNKNOWN_MESSAGE);
    }
    if (seen.has(reference.slot)) {
      throw new LaunchValidationError(LAUNCH_REFERENCE_DUPLICATE_MESSAGE);
    }
    seen.add(reference.slot);
    const modelSlot = slots.find((slot) => slot.id === reference.slot);
    if (modelSlot === undefined) {
      // The slot exists in the vocabulary but the model's surface does not
      // expose it (e.g. Personnage/Style carried onto a video model, Fin onto
      // a first_frame-only model) — French rejection, nothing enqueued.
      throw new LaunchValidationError(launchReferenceSlotModelMessage(modelSlotLabel(reference.slot)));
    }
    if (!reference.contentType.startsWith("image/")) {
      throw new LaunchValidationError(LAUNCH_REFERENCE_TYPE_MESSAGE);
    }
    // The byte bounds are kind-agnostic in intent but a reused entry carries
    // no bytes yet — its cap is enforced at resolution time (the source
    // record's recorded byte count, below in launchGeneration). A ZERO-byte
    // upload is rejected too: it would reach the provider as an empty data:
    // URL the model cannot interpret.
    if (
      reference.kind === "upload" &&
      (reference.bytes.byteLength === 0 || reference.bytes.byteLength > REFERENCE_MAX_BYTES)
    ) {
      throw new LaunchValidationError(LAUNCH_REFERENCE_SIZE_MESSAGE);
    }
  }
}

/** The pinned slot label for a reference (REFERENCE_SLOTS vocabulary). */
function modelSlotLabel(slot: ReferenceSlotId): string {
  return REFERENCE_SLOTS.find((candidate) => candidate.id === slot)?.label ?? slot;
}

/**
 * Story 5.5 — the carried-reference re-validation (relaunch/vary): the row's
 * recorded references run against the model's CURRENT slot set (`modelSlotSet`
 * over the re-resolved schema). A carried reference onto a model lacking the
 * slot or over the model's max is refused in French, nothing enqueued —
 * never a queued row the worker cannot submit. The recorded type/size were
 * already validated at the original launch (and the reuse claim re-checks
 * the size at relaunch-record time).
 */
function validateCarriedGenerationReferences(
  references: readonly GenerationReferenceRecord[],
  slotSet: ModelSlotSet,
): void {
  if (references.length > slotSet.max) {
    throw new LaunchValidationError(launchReferenceCountMessage(slotSet.max));
  }
  for (const reference of references) {
    if (!slotSet.slots.some((slot) => slot.id === reference.slot)) {
      throw new LaunchValidationError(
        launchReferenceSlotModelMessage(modelSlotLabel(reference.slot)),
      );
    }
  }
}

/**
 * Pure launch validation — model row, prompt, params (unknown fields AND
 * schema rules) and references. Throws LaunchValidationError /
 * LaunchParametersError; `null` model means "unknown or inactive".
 */
export function validateLaunchInput(
  input: Pick<LaunchInput, "prompt" | "params" | "references">,
  model: CatalogModelRow | null,
  schema: ParameterSchema | null,
): void {
  if (model === null) {
    throw new LaunchValidationError(LAUNCH_MODEL_UNKNOWN_MESSAGE);
  }
  const prompt = input.prompt.trim();
  if (prompt.length === 0) {
    throw new LaunchValidationError(LAUNCH_PROMPT_EMPTY_MESSAGE);
  }
  if (prompt.length > PROMPT_MAX_LENGTH) {
    throw new LaunchValidationError(LAUNCH_PROMPT_TOO_LONG_MESSAGE);
  }
  const declaredFields = schema?.fields ?? [];
  const unknownFields = Object.keys(input.params).filter(
    (key) => !declaredFields.some((field) => field.id === key),
  );
  const parameterErrors: ParameterError[] = unknownFields.map((field) => ({
    parameter: field,
    message: `Paramètre invalide : « ${field} » n'est pas un paramètre de ce modèle.`,
  }));
  if (schema !== null) {
    const schemaResult = validateAgainstSchema(schema, input.params);
    if (!schemaResult.ok) parameterErrors.push(...schemaResult.errors);
  }
  if (parameterErrors.length > 0) {
    throw new LaunchParametersError(parameterErrors[0]!.message, parameterErrors);
  }
  // Story 5.5: the model's slot set derives from the SAME schema — the
  // validation authority for both the params and the reference slots.
  const slotSet = modelSlotSet(schema);
  validateLaunchReferences(input.references, slotSet.slots, slotSet.max);
}

// ---------------------------------------------------------------------------
// Display helpers (the grid renders from these — never a duplicate mapping)
// ---------------------------------------------------------------------------

export function promptExcerpt(prompt: string): string {
  const trimmed = prompt.trim();
  if (trimmed.length <= PROMPT_EXCERPT_LENGTH) return trimmed;
  return `${trimmed.slice(0, PROMPT_EXCERPT_LENGTH - 1)}…`;
}

export function generationStateLabel(status: GenerationStatus): string {
  return GENERATION_STATE_LABELS[status];
}

export function generationStateIcon(status: GenerationStatus): string {
  return GENERATION_STATE_ICONS[status];
}

/**
 * THE one money mapping for display: real cost once provider-confirmed, the
 * frozen estimate otherwise, « Remboursé » iff a cancelled row is unbilled
 * (the sole displayed truth). `estimated` drives the « estimé » chip.
 */
/** THE one card-anchor literal — BOTH the grid and the strip consume it. */
export function generationCardAnchorId(id: string): string {
  return `generation-${id}`;
}

/** Strip/card kind noun — lowercase French, one spelling per concept. */
export function kindLabel(kind: GenerationKind): string {
  return kind === "video" ? "vidéo" : kind === "audio" ? "audio" : "image";
}

/**
 * Running elapsed label (display-only): floor to seconds; < 60 s renders
 * « En cours · 42 s », ≥ 60 s « En cours · 3 min 12 s ». A null startedAt
 * (row not yet running) degrades to « En cours ». Every branch builds on the
 * closed GENERATION_STATE_LABELS vocabulary — a rename cannot leave a stale
 * literal behind.
 */
export function runningElapsedLabel(startedAt: string | null, now: number): string {
  const running = generationStateLabel("running");
  if (startedAt === null) return running;
  const seconds = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  if (seconds < 60) return `${running} · ${seconds} s`;
  return `${running} · ${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/**
 * Schema-labeled parameter summary for the card meta row (« Ratio 1:1 ·
 * Nombre d'images 2 » — the schema's French labels, never raw keys), bounded
 * to ~3 pairs. Schema drift (a param key the exported schema no longer
 * declares, or no schema at all) renders the EMPTY summary — never a raw
 * parameter object.
 */
export function paramsSummary(
  params: Record<string, unknown>,
  schema: ParameterSchema | null,
): string {
  if (schema === null) return "";
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    const field = schema.fields.find((candidate) => candidate.id === key);
    if (field === undefined) return ""; // drift — never render an unlabeled key
    if (pairs.length === 3) break;
    pairs.push(`${field.label} ${String(value)}`);
  }
  return pairs.join(" · ");
}

/**
 * The dossier's run duration label (Story 3.2 — core owns labels): « 42 s »
 * under a minute, « 3 min 12 s » beyond — the same shape as the running
 * elapsed label. Null when the row never recorded a start/end pair (never
 * fabricated).
 */
export function generationDurationLabel(
  startedAt: string | null,
  completedAt: string | null,
): string | null {
  if (startedAt === null || completedAt === null) return null;
  const seconds = Math.floor((Date.parse(completedAt) - Date.parse(startedAt)) / 1000);
  if (!Number.isFinite(seconds)) return null;
  const clamped = Math.max(0, seconds);
  if (clamped < 60) return `${clamped} s`;
  return `${Math.floor(clamped / 60)} min ${clamped % 60} s`;
}

/**
 * The dossier's FULL labeled parameter list (Story 3.2, AD-10): every carried
 * param under its schema's French label — the schema-drift tolerance mirrors
 * `paramsSummary` (an unknown key, or no schema at all, degrades the block to
 * EMPTY — never an unlabeled key). `seed` is excluded: the dossier renders it
 * as its own mono line (generationSeedValue), so a conserved seed must not
 * trip the drift tolerance.
 */
export function generationDetailParameters(
  params: Record<string, unknown>,
  schema: ParameterSchema | null,
): GenerationDetailParameter[] {
  if (schema === null) return [];
  const parameters: GenerationDetailParameter[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (key === "seed") continue;
    const field = schema.fields.find((candidate) => candidate.id === key);
    if (field === undefined) return []; // drift — never render an unlabeled key
    parameters.push({ label: field.label, value: String(value) });
  }
  return parameters;
}

/**
 * The dossier's « Seed » value (Story 3.2 Design Notes — deliberate boundary
 * against UX-DR10's literal seed field): rendered ONLY when the row's params
 * carry one (the closed ParameterField vocabulary has no seed field), never
 * fabricated. Defensive forward-compatibility — Story 3.4 owns seed semantics.
 */
export function generationSeedValue(params: Record<string, unknown>): string | null {
  const seed = params.seed;
  // An empty string is no seed — it would render an empty mono line.
  if (seed === "") return null;
  return typeof seed === "string" || typeof seed === "number" ? String(seed) : null;
}

export function generationMoneyLabel(
  row: Pick<GenerationRow, "status" | "billed" | "realCost" | "estimatedCost">,
): { label: string; estimated: boolean } {
  if (isTerminalStatus(row.status) && row.billed === null) {
    return { label: GENERATION_MONEY_PENDING_LABEL, estimated: false };
  }
  if (row.status === "cancelled" && row.billed === false) {
    return { label: GENERATION_MONEY_REIMBURSED_LABEL, estimated: false };
  }
  if (row.realCost !== null) {
    return { label: formatUsd(row.realCost), estimated: false };
  }
  return { label: formatUsd(row.estimatedCost), estimated: true };
}

/**
 * THE billed flag for the card (mono tertiary): pending → the pending copy;
 * determined unbilled → « non débité » (failed) / « Remboursé » (cancelled);
 * billed true → null — the real-cost figure IS the money truth, no flag.
 * Non-terminal rows carry no flag (billed is null until terminal anyway).
 */
export function generationBilledFlagLabel(
  status: GenerationStatus,
  billed: boolean | null,
): string | null {
  if (!isTerminalStatus(status)) return null;
  if (billed === null) return GENERATION_MONEY_PENDING_LABEL;
  if (billed) return null;
  if (status === "failed") return GENERATION_MONEY_NOT_BILLED_LABEL;
  if (status === "cancelled") return GENERATION_MONEY_REIMBURSED_LABEL;
  return null;
}

/** Prompt-segment cap of the download filename (Story 3.3 — ~40 chars). */
export const DOWNLOAD_FILENAME_PROMPT_CAP = 40;

/**
 * THE download filename composer (Story 3.3, FR-13/AD-9) — pure and
 * unit-pinned: the prompt slugified (diacritics stripped via `normalize("NFD")`,
 * lowercase, non-alphanumerics → `-`, capped at DOWNLOAD_FILENAME_PROMPT_CAP,
 * fallback `generation`) + the row's provider id (the model segment — the
 * stable ASCII id, never the accented display label) + the createdAt date
 * (YYYY-MM-DD) + `seed<value>` ONLY when the row carries one (via
 * generationSeedValue — never fabricated, the Story 3.2 rule), suffixed
 * `-<index+1>` ONLY when the row carries several outputs, and the extension
 * from the recorded contentType via extensionFor. ASCII-safe and CR/LF-free
 * (header-injection safe) — the object key is NEVER part of it.
 */
export function generationDownloadFilename(
  prompt: string,
  provider: string,
  createdAtIso: string,
  seed: string | null,
  contentType: string,
  outputIndex: number,
  outputCount: number,
): string {
  const slug =
    prompt
      .normalize("NFD")
      // Strip the combining marks NFD exposed (é → e + U+0301).
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, DOWNLOAD_FILENAME_PROMPT_CAP)
      .replace(/-+$/g, "") || "generation";
  const parts = [slug, provider, createdAtIso.slice(0, 10)];
  if (seed !== null) parts.push(`seed${seed}`);
  const stem = parts.join("-");
  const base = outputCount > 1 ? `${stem}-${outputIndex + 1}` : stem;
  // ASCII safety (the boundary promise): only printable ASCII survives —
  // CR, LF, quotes and backslashes are dropped (header-injection safe),
  // spaces collapse to '-', and every non-ASCII character (provider and
  // seed are interpolated raw) is dropped too.
  const safe = base
    .replace(/[\r\n"\\]/g, "")
    .replace(/ +/g, "-")
    .replace(/[^\x20-\x7E]/g, "");
  return `${safe}.${extensionFor(contentType)}`;
}

/** Bucket-key extension for a content type (fallback `bin`). */
export function extensionFor(contentType: string): string {
  const MAP: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "video/mp4": "mp4",
    "video/webm": "webm",
  };
  return MAP[contentType] ?? "bin";
}

// ---------------------------------------------------------------------------
// Core launch / cancel / read paths
// ---------------------------------------------------------------------------

/** Newest active model row of ANY modality by providerModelId, or null. */
async function findActiveModel(modelId: string): Promise<CatalogModelRow | null> {
  const store = getCatalogStore();
  const [images, videos] = await Promise.all([
    store.listActiveModels("image"),
    store.listActiveModels("video"),
  ]);
  return [...images, ...videos].find((model) => model.providerModelId === modelId) ?? null;
}

function providerLabel(provider: string): string {
  return isProviderId(provider) ? PROVIDER_CATALOG[provider].label : provider;
}

/**
 * The launch path (AD-4): validate → recompute the estimate (AD-5 sole
 * writer) → resolve the newest active key id for the provider → upload the
 * references to the private bucket → port.launch inserts the queued row AND
 * enqueues the pg-boss job in ONE Postgres transaction. No row without its
 * job, no job without its row.
 *
 * Accepted residual (Design Notes): the uploads precede the transaction, so a
 * rollback can orphan reference objects on the private bucket — no operator
 * surface exists for them and a compensation delete would add a public
 * StoragePort.delete surface for a rare path.
 */
export async function launchGeneration(userId: string, input: LaunchInput): Promise<{ id: string }> {
  const model = await findActiveModel(input.modelId);
  // Story 5.2: the schema resolves through the single core seam — surface-built
  // first, static conservative fallback (null surface / null mapping / drift).
  const schema = model !== null ? resolveParameterSchema(model) : null;
  validateLaunchInput(input, model, schema);
  const modelRow = model as CatalogModelRow;
  if (schema === null) {
    // A model without an adapter-exported schema has no validation authority
    // (AD-10) — never launch it (the latent cast would crash in French-less
    // TypeError territory).
    throw new LaunchValidationError(LAUNCH_MODEL_UNKNOWN_MESSAGE);
  }
  const schemaRow = schema as ParameterSchema;

  // Server-side recompute with the core estimator (AD-5) over the effective
  // params (schema defaults filled server-side — never the client's estimate).
  const params = effectiveParams(schemaRow, input.params);
  const estimate = estimateGeneration(modelRow, params);
  if (estimate.kind === "unpriced") {
    throw new LaunchValidationError(LAUNCH_UNPRICED_MESSAGE);
  }

  const keyId = await getKeyStore().findActiveKeyIdByProvider(modelRow.provider);
  if (keyId === null) {
    throw new LaunchValidationError(
      `Ajoutez une clé ${providerLabel(modelRow.provider)} pour générer.`,
    );
  }

  const id = uuidv7();
  // References are uploaded BEFORE the insert (files are not rows) and recorded
  // on the row always — injection into provider params stays a recorded no-op
  // until a synced schema declares an image-input field (2.4 deferral family).
  // Story 3.4: a REUSED entry claims one of the OWNED source row's recorded
  // objects (references OR outputs) by key + contentType and is recorded
  // VERBATIM — no re-upload, no storage copy, no client fetch of the bucket.
  const storage = getStorage();
  const references: GenerationReferenceRecord[] = [];
  for (const reference of input.references) {
    if (reference.kind === "reuse") {
      const source = await getGenerations().getForUser(reference.sourceGenerationId, userId);
      if (source === null) {
        throw new LaunchValidationError(LAUNCH_REFERENCE_REUSE_UNKNOWN_MESSAGE);
      }
      const claimed = [...source.references, ...(source.outputs ?? [])].find(
        (candidate) =>
          candidate.key === reference.sourceKey && candidate.contentType === reference.contentType,
      );
      if (claimed === undefined) {
        throw new LaunchValidationError(LAUNCH_REFERENCE_REUSE_MISMATCH_MESSAGE);
      }
      if (claimed.bytes > REFERENCE_MAX_BYTES) {
        throw new LaunchValidationError(LAUNCH_REFERENCE_SIZE_MESSAGE);
      }
      references.push({
        slot: reference.slot,
        key: claimed.key,
        contentType: claimed.contentType,
        bytes: claimed.bytes,
      });
      continue;
    }
    const key = `references/${userId}/${id}/${reference.slot}.${extensionFor(reference.contentType)}`;
    const { bytes } = await storage.put(key, reference.bytes, reference.contentType);
    references.push({ slot: reference.slot, key, contentType: reference.contentType, bytes });
  }

  const command: GenerationLaunchCommand = {
    id,
    userId,
    provider: modelRow.provider,
    providerModelId: modelRow.providerModelId,
    modelLabel: modelRow.label,
    kind: modelRow.modality,
    prompt: input.prompt.trim(),
    params,
    references,
    keyId,
    estimatedCost: estimate.micros,
    pricedAt: new Date(),
  };
  await getGenerations().launch(command);
  return { id };
}

/**
 * Operator cancel. Terminal rows: idempotent no-op. Queued rows: guarded
 * transition + the matching pg-boss job cancelled (found via the
 * `data->>'generationId'` query). Running rows: guarded transition FIRST
 * (the committed state is the displayed truth), then the keyId-only cancel
 * job — the worker stops the provider task best-effort; a provider cancel
 * failure never blocks the row transition.
 */
export async function cancelGeneration(userId: string, id: string): Promise<void> {
  const port = getGenerations();
  const row = await port.getForUser(id, userId);
  if (!row) {
    throw new GenerationAccessError(GENERATION_UNKNOWN_MESSAGE);
  }
  if (isTerminalStatus(row.status)) {
    return;
  }
  await port.transition(id, { kind: "cancelled" });
  // Branch on the ACTUAL post-transition status: a queued → running flip
  // between the read and the guarded transition must route the stop to the
  // worker (a pg-boss job cannot be retracted once fetched), and vice versa.
  const after = await port.get(id);
  const actualStatus = after?.status ?? row.status;
  const keyId = after?.keyId ?? row.keyId;
  if (actualStatus === "running" && (after?.providerTaskId ?? row.providerTaskId) !== null) {
    try {
      await getJobs().enqueueGenerationCancel({
        generationId: id,
        keyId,
        providerTaskId: after?.providerTaskId ?? row.providerTaskId!,
      });
    } catch (error) {
      // The row is already cancelled — a queue outage must never undo it, but
      // the lost stop is recorded (the reconciliation sweep can still catch up).
      log.warn("Generation-cancel job could not be enqueued (row already cancelled)", {
        generationId: id,
        error,
      });
    }
  } else if (actualStatus === "queued") {
    await getJobs().cancelGenerationJobs(id);
  }
}

/**
 * Operator relaunch (Story 2.7): one click on a failed/cancelled card creates
 * a NEW queued row with the same prompt/model/params and a FRESHLY RECOMPUTED
 * frozen estimate (AD-5 — the old estimate is never rewritten, the old row is
 * the audit trail; rows are never resurrected). The recorded references
 * ({slot, key, contentType, bytes} bucket objects) are reused verbatim — no
 * re-upload: provider reference injection stays a recorded no-op (2.4
 * deferral) and the bucket objects persist. Same core pipeline as launch:
 * active model → schema/effectiveParams → estimate recompute → active key
 * re-selection → port.launch (new uuidv7 id + same-transaction enqueue).
 */
export async function relaunchGeneration(userId: string, id: string): Promise<{ id: string }> {
  const port = getGenerations();
  const row = await port.getForUser(id, userId);
  if (!row) {
    throw new GenerationAccessError("Génération introuvable.");
  }
  if (row.status !== "failed" && row.status !== "cancelled") {
    throw new LaunchValidationError(RELAUNCH_NOT_TERMINAL_MESSAGE);
  }
  const model = await findActiveModel(row.providerModelId);
  if (model === null) {
    throw new LaunchValidationError(LAUNCH_MODEL_UNKNOWN_MESSAGE);
  }
  const schema = resolveParameterSchema(model);
  if (schema === null) {
    // Same AD-10 stance as launch: no schema authority → never launch.
    throw new LaunchValidationError(LAUNCH_MODEL_UNKNOWN_MESSAGE);
  }
  const params = effectiveParams(schema, row.params);
  // Story 3.4: a carried seed rides the relaunch VERBATIM (effectiveParams
  // drops the schema-unknown key — re-attach it after the recompute so the
  // same parameters re-enqueued keep reproducing the same output).
  if (row.params.seed !== undefined) {
    params.seed = row.params.seed;
  }
  // Story 5.5: the carried references are re-validated against the model's
  // CURRENT slot set (the re-resolved schema) — a surface drift that dropped
  // the slot/capacity refuses the relaunch in French, nothing enqueued.
  validateCarriedGenerationReferences(row.references, modelSlotSet(schema));
  const estimate = estimateGeneration(model, params);
  if (estimate.kind === "unpriced") {
    throw new LaunchValidationError(LAUNCH_UNPRICED_MESSAGE);
  }
  const keyId = await getKeyStore().findActiveKeyIdByProvider(model.provider);
  if (keyId === null) {
    throw new LaunchValidationError(`Ajoutez une clé ${providerLabel(model.provider)} pour générer.`);
  }
  const command: GenerationLaunchCommand = {
    id: uuidv7(),
    userId,
    provider: model.provider,
    providerModelId: model.providerModelId,
    modelLabel: model.label,
    kind: model.modality,
    prompt: row.prompt,
    params,
    // The row's recorded references, verbatim — bucket objects persist, no
    // re-upload (provider injection stays a recorded no-op).
    references: row.references,
    keyId,
    estimatedCost: estimate.micros,
    pricedAt: new Date(),
  };
  await port.launch(command);
  return { id: command.id };
}

/**
 * Operator variation (Story 3.4): ONE click on a completed card creates a NEW
 * queued row with the same prompt/model/params but a FRESH core-generated
 * seed (uuidv7 — never client-fabricated; injected AFTER effectiveParams,
 * which drops the schema-unknown key) and a freshly frozen estimate. The
 * recorded references ride verbatim (the relaunch idiom), the active model
 * and key are re-selected, and the same-transaction enqueue applies.
 */
export async function varyGeneration(userId: string, id: string): Promise<{ id: string }> {
  const port = getGenerations();
  const row = await port.getForUser(id, userId);
  if (!row) {
    throw new GenerationAccessError("Génération introuvable.");
  }
  if (row.status !== "completed") {
    throw new LaunchValidationError(VARY_NOT_COMPLETED_MESSAGE);
  }
  const model = await findActiveModel(row.providerModelId);
  if (model === null) {
    throw new LaunchValidationError(LAUNCH_MODEL_UNKNOWN_MESSAGE);
  }
  const schema = resolveParameterSchema(model);
  if (schema === null) {
    // Same AD-10 stance as launch: no schema authority → never launch.
    throw new LaunchValidationError(LAUNCH_MODEL_UNKNOWN_MESSAGE);
  }
  const params = effectiveParams(schema, row.params);
  // THE variation semantics: identical parameters, NEW seed — core-owned.
  params.seed = uuidv7();
  // Story 5.5: the carried references are re-validated against the model's
  // CURRENT slot set (the re-resolved schema) — a surface drift that dropped
  // the slot/capacity refuses the vary in French, nothing enqueued.
  validateCarriedGenerationReferences(row.references, modelSlotSet(schema));
  const estimate = estimateGeneration(model, params);
  if (estimate.kind === "unpriced") {
    throw new LaunchValidationError(LAUNCH_UNPRICED_MESSAGE);
  }
  const keyId = await getKeyStore().findActiveKeyIdByProvider(model.provider);
  if (keyId === null) {
    throw new LaunchValidationError(`Ajoutez une clé ${providerLabel(model.provider)} pour générer.`);
  }
  const command: GenerationLaunchCommand = {
    id: uuidv7(),
    userId,
    provider: model.provider,
    providerModelId: model.providerModelId,
    modelLabel: model.label,
    kind: model.modality,
    prompt: row.prompt,
    params,
    // The row's recorded references, verbatim — no re-upload (the relaunch
    // idiom; provider injection stays a recorded no-op).
    references: row.references,
    keyId,
    estimatedCost: estimate.micros,
    pricedAt: new Date(),
  };
  await port.launch(command);
  return { id: command.id };
}

/**
 * Operator favorite toggle (Story 3.5): ONE guarded core mutation — the
 * ownership guard first (`getForUser`: an absent or foreign id resolves
 * false, existence never leaked), then the port's guarded `setFavorite`
 * write. Free and reversible — no billing, no transition, no enqueue.
 */
export async function setGenerationFavorite(
  userId: string,
  id: string,
  favorite: boolean,
): Promise<boolean> {
  const port = getGenerations();
  const row = await port.getForUser(id, userId);
  if (!row) {
    return false;
  }
  const updated = await port.setFavorite(id, userId, favorite);
  return updated !== null;
}

/**
 * The closed result of the project assignment (Story 3.6): the two guards
 * produce two distinct French messages — no new error class needed at the
 * actions layer (the boolean-guard idiom, refined).
 */
export type GenerationProjectAssignmentResult =
  | "assigned"
  | "generation_unknown"
  | "project_unknown";

/**
 * Operator project assignment (Story 3.6): ONE guarded core mutation — the
 * GENERATION ownership guard first (`getForUser`: an absent or foreign id
 * resolves generation_unknown, existence never leaked), then the PROJECT
 * ownership guard (`getProjects().get`) when assigning a non-null id. A
 * non-null id REPLACES any previous project (a generation belongs to at most
 * one); null DETACHES the row. Free and reversible — no billing, no
 * transition, no enqueue. The persistence write stays adapter-owned
 * (`setProject`, the `setFavorite` twin).
 */
export async function setGenerationProject(
  userId: string,
  generationId: string,
  projectId: string | null,
): Promise<GenerationProjectAssignmentResult> {
  const port = getGenerations();
  const row = await port.getForUser(generationId, userId);
  if (!row) {
    return "generation_unknown";
  }
  if (projectId !== null) {
    const project = await getProjects().get(projectId, userId);
    if (!project) {
      return "project_unknown";
    }
  }
  const updated = await port.setProject(generationId, userId, projectId);
  // A lost race between the guards and the write (row deleted underneath) —
  // the same existence-never-leaked stance as the first guard.
  return updated === null ? "generation_unknown" : "assigned";
}

/**
 * The closed result of the deletion (Story 3.7): the three guards produce
 * three distinct outcomes — no new error class needed at the actions layer
 * (the result-union idiom of the project assignment).
 */
export type GenerationDeletionResult = "deleted" | "generation_unknown" | "not_deletable";

/**
 * Operator deletion (Story 3.7): ONE guarded core mutation. The GENERATION
 * ownership guard first (`getForUser`: an absent or foreign id resolves
 * generation_unknown, existence never leaked), the TERMINAL gate next (a
 * queued/running row keeps the job lifecycle's own « Annuler » — deletion
 * resolves not_deletable with NO write and NO storage delete), then the
 * guarded `remove` write. Sequencing: the ROW is removed FIRST, then the
 * recorded OUTPUT objects (`outputs[].key`) are deleted best-effort — each
 * object-storage failure is logged and continued (an orphaned object on the
 * private bucket is the documented storage residual; it never blocks the row
 * removal nor fails the operation). Operator-uploaded reference sources are
 * reusable inputs — never deleted.
 */
export async function deleteGeneration(userId: string, id: string): Promise<GenerationDeletionResult> {
  const port = getGenerations();
  const row = await port.getForUser(id, userId);
  if (!row) {
    return "generation_unknown";
  }
  if (!isTerminalStatus(row.status)) {
    return "not_deletable";
  }
  const removed = await port.remove(id, userId);
  // A lost race between the guards and the delete (row deleted underneath) —
  // the same existence-never-leaked stance as the first guard.
  if (!removed) {
    return "generation_unknown";
  }
  const storage = getStorage();
  for (const output of row.outputs ?? []) {
    try {
      await storage.deleteObject(output.key);
    } catch (error) {
      // Non-fatal by contract: the row is already gone and money truth is
      // derived from the remaining rows (AD-5) — the orphan stays on the
      // private bucket, the documented storage residual.
      log.warn("deleteGeneration: output object delete failed (orphan left on the bucket)", {
        id,
        key: output.key,
        error,
      });
    }
  }
  return "deleted";
}

/**
 * Bounded read (LIMIT 50 newest) with parallel per-request URL minting. The
 * listing policy is THE bounded read below: every ACTIVE row survives the
 * newest-50 terminal-history bound (the adapter feeds the merge with the
 * active set alongside the bound) — an active row dropped by the bound would
 * silently vanish from the strip/grid and its completion would never
 * announce (no baseline entry in the live client).
 *
 * Story 3.5: the optional `filters` argument applies the Bibliothèque's
 * type/model/favorites/prompt-search vocabulary AFTER the bounded merge and
 * BEFORE any signed-URL minting — the filtered gallery and the unfiltered
 * gallery read the SAME rows (one read, one merge, one filter, AD-5), and
 * filtered-out rows never mint URLs.
 */
export async function listGenerationViews(
  userId: string,
  filters?: GenerationListFilters,
): Promise<GenerationView[]> {
  const merged = mergeActiveGenerationRows(await getGenerations().listForUser(userId));
  const rows = filters === undefined ? merged : applyGenerationListFilters(merged, filters);
  const storage = getStorage();
  // One row's storage outage degrades ONE card — mint in parallel, drop the
  // failed mints instead of failing the whole surface.
  return Promise.all(rows.map((row) => toGenerationView(row, storage)));
}

/**
 * The Bibliothèque's filter/search vocabulary (Story 3.5, FR-13). Applied
 * ONLY over the bounded listing rows — the page's searchParams parsing owns
 * the validation edge (unknown kind/model values and an empty/whitespace
 * query never reach core); core owns the matching semantics.
 */
export interface GenerationListFilters {
  /** Closed GenerationKind subset — the type filter carries image/video only. */
  kind?: GenerationKind;
  /** The row's providerModelId (the model filter option id). */
  modelId?: string;
  /** favorites-only: matches `favorite = true` rows. */
  favoritesOnly?: boolean;
  /** Owner project id (Story 3.6) — matches rows assigned to that project.
   *  The page's searchParams parsing owns the validation edge (an empty or
   *  project-foreign id never reaches core); core owns the matching. */
  projectId?: string;
  /** Case-insensitive substring match over the STORED prompt (trimmed). */
  query?: string;
}

/**
 * THE filter application (Story 3.5): every present filter narrows the SAME
 * bounded rows conjunctively; a trimmed-empty query degrades to no search.
 */
export function applyGenerationListFilters(
  rows: readonly GenerationRow[],
  filters: GenerationListFilters,
): GenerationRow[] {
  const trimmed = filters.query?.trim() ?? "";
  const needle = trimmed === "" ? null : trimmed.toLowerCase();
  return rows.filter((row) => {
    if (filters.kind !== undefined && row.kind !== filters.kind) return false;
    if (filters.modelId !== undefined && row.providerModelId !== filters.modelId) return false;
    if (filters.favoritesOnly === true && !row.favorite) return false;
    if (filters.projectId !== undefined && row.projectId !== filters.projectId) return false;
    if (needle !== null && !row.prompt.trim().toLowerCase().includes(needle)) return false;
    return true;
  });
}

/**
 * The model filter's options (Story 3.5): the DISTINCT providerModelId /
 * modelLabel pairs over the SAME bounded listing rows — no unbounded scan,
 * no catalog read. Sorted by label; a label collision keeps the FIRST id.
 */
export async function listGenerationModelOptions(
  userId: string,
): Promise<{ id: string; label: string }[]> {
  const rows = mergeActiveGenerationRows(await getGenerations().listForUser(userId));
  const byId = new Map<string, string>();
  for (const row of rows) {
    if (!byId.has(row.providerModelId)) byId.set(row.providerModelId, row.modelLabel);
  }
  return [...byId.entries()]
    .map(([id, label]) => ({ id, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * THE bounded-listing merge (read policy over the port's rows): dedupe by
 * id, keep EVERY active (queued/running) row, bound the terminal history to
 * the newest GENERATIONS_LIST_LIMIT, sort newest first. The result stays
 * bounded (LIMIT + the active set — ≤ 10 concurrent jobs).
 */
export function mergeActiveGenerationRows(rows: readonly GenerationRow[]): GenerationRow[] {
  const byId = new Map<string, GenerationRow>();
  for (const row of rows) {
    if (!byId.has(row.id)) byId.set(row.id, row);
  }
  const unique = [...byId.values()];
  const isActive = (row: GenerationRow): boolean =>
    (ACTIVE_GENERATION_STATUSES as readonly string[]).includes(row.status);
  const terminal = unique
    .filter((row) => !isActive(row))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, GENERATIONS_LIST_LIMIT);
  return [...unique.filter(isActive), ...terminal].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

/**
 * The row's schema label source (Story 5.2): the store's point read
 * (`getActiveModel`) carries the row's verbatim surface, resolved through the
 * single core seam `resolveParameterSchema` — surface-built schema first,
 * static fallback. When the model row is gone (soft-deactivated or drifted
 * out of the catalog), the registered adapter's static schema stays the
 * label source; an unregistered provider in this process (deployment drift)
 * degrades to null — the same tolerance as the page's model loop, never a
 * 500 of the whole read surface.
 */
async function resolveRowSchema(row: GenerationRow): Promise<ParameterSchema | null> {
  try {
    const model = await getCatalogStore().getActiveModel(row.provider, row.providerModelId);
    if (model !== null) return resolveParameterSchema(model);
  } catch (error) {
    // Log-and-continue: store drift (unregistered store in this process, or a
    // failed point read) — fall through to the static path below, same
    // tolerance as the page's model loop, never a 500 of the whole read
    // surface. The cause stays visible, never silent.
    log.warn("Generation row schema point read failed — static schema fallback", {
      generationId: row.id,
      provider: row.provider,
      error,
    });
  }
  try {
    return getProviderModule(row.provider).getParameterSchema(row.providerModelId);
  } catch {
    return null;
  }
}

/**
 * Per-request signed URLs for a completed row's outputs (AD-9: short TTL,
 * never persisted, never logged). One failed mint degrades ONE output —
 * never the whole view.
 */
async function mintOutputViews(
  row: GenerationRow,
  storage: StoragePort,
): Promise<GenerationOutputView[]> {
  if (row.status !== "completed" || row.outputs === null) return [];
  const minted = await Promise.all(
    row.outputs.map(async (output): Promise<GenerationOutputView | null> => {
      try {
        return {
          url: await storage.signedGetUrl(output.key, { ttlSeconds: SIGNED_URL_TTL_SECONDS }),
          contentType: output.contentType,
          kind: row.kind,
        };
      } catch (error) {
        log.warn("Signed URL minting failed for one output — card degraded", {
          generationId: row.id,
          key: output.key,
          error,
        });
        return null;
      }
    }),
  );
  return minted.filter((output): output is GenerationOutputView => output !== null);
}

async function toGenerationView(row: GenerationRow, storage: StoragePort): Promise<GenerationView> {
  const money = generationMoneyLabel(row);
  const schema = await resolveRowSchema(row);
  const outputs = await mintOutputViews(row, storage);
  return {
    id: row.id,
    status: row.status,
    stale: row.stale,
    favorite: row.favorite,
    projectId: row.projectId,
    kind: row.kind,
    promptExcerpt: promptExcerpt(row.prompt),
    modelLabel: row.modelLabel,
    moneyLabel: money.label,
    moneyEstimated: money.estimated,
    outputs,
    canCancel: row.status === "queued" || row.status === "running",
    errorMessage: row.errorMessage,
    startedAt: row.startedAt,
    errorCode: row.errorCode,
    paramsSummary: paramsSummary(row.params, schema),
    billed: row.billed,
    createdAt: row.createdAt,
  };
}

/** The pinned slot label for a recorded reference (REFERENCE_SLOTS vocabulary). */
function referenceSlotLabel(slot: ReferenceSlotId): string {
  return REFERENCE_SLOTS.find((candidate) => candidate.id === slot)?.label ?? slot;
}

/**
 * The dossier read (Story 3.2, UX-DR10): ONE core read over the port's
 * ownership-checked `getForUser` — null when the row is absent or foreign
 * (existence never leaked). Every label is computed here — the single money
 * mapping, the duration label, the REFERENCE_SLOTS slot labels, the
 * schema-labeled full parameter list (drift degrades the block to empty) —
 * and the signed URLs are minted PER REQUEST for the outputs AND the
 * references (AD-9: short TTL, never persisted, never logged). One failed
 * reference mint drops that thumbnail only; the rest of the dossier renders.
 */
export async function getGenerationDetailView(
  userId: string,
  id: string,
): Promise<GenerationDetailView | null> {
  const row = await getGenerations().getForUser(id, userId);
  if (row === null) return null;
  const storage = getStorage();
  const money = generationMoneyLabel(row);
  const schema = await resolveRowSchema(row);
  const [outputs, references] = await Promise.all([
    mintOutputViews(row, storage),
    Promise.all(
      row.references.map(async (reference): Promise<GenerationDetailReferenceView | null> => {
        try {
          return {
            url: await storage.signedGetUrl(reference.key, { ttlSeconds: SIGNED_URL_TTL_SECONDS }),
            contentType: reference.contentType,
            slotLabel: referenceSlotLabel(reference.slot),
          };
        } catch (error) {
          log.warn("Signed URL minting failed for one reference — thumbnail dropped", {
            generationId: row.id,
            key: reference.key,
            error,
          });
          return null;
        }
      }),
    ),
  ]);
  return {
    id: row.id,
    status: row.status,
    projectId: row.projectId,
    kind: row.kind,
    prompt: row.prompt,
    modelLabel: row.modelLabel,
    seed: generationSeedValue(row.params),
    parameters: generationDetailParameters(row.params, schema),
    references: references.filter(
      (reference): reference is GenerationDetailReferenceView => reference !== null,
    ),
    outputs,
    moneyLabel: money.label,
    moneyEstimated: money.estimated,
    realCost: row.realCost,
    durationLabel: generationDurationLabel(row.startedAt, row.completedAt),
  };
}

/**
 * One prefill reference riding the Créer searchParams seam (Story 3.4): the
 * per-request signed thumbnail (AD-9 — display rides the URL) plus the
 * core-owned launch triple (source row id + claimed bucket key + content
 * type). The bucket key travels ONLY inside the launch payload — never
 * rendered outside it, never persisted client-side.
 */
export interface GenerationReusePrefillReference {
  slot: ReferenceSlotId;
  url: string;
  contentType: string;
  sourceGenerationId: string;
  sourceKey: string;
}

/** The closed Réutiliser prefill shape — consumed by the Créer page only. */
export interface GenerationReusePrefill {
  prompt: string;
  modelId: string;
  params: Record<string, unknown>;
  references: GenerationReusePrefillReference[];
}

/**
 * The Réutiliser prefill read (Story 3.4, FR-13): ONE ownership-checked port
 * read (null when the row is absent or foreign — existence never leaked) and
 * per-request signed URLs minted for the row's recorded references. A failed
 * mint drops that entry only (the detail-view idiom) — the rest prefills.
 */
export async function getGenerationReusePrefill(
  userId: string,
  id: string,
): Promise<GenerationReusePrefill | null> {
  const row = await getGenerations().getForUser(id, userId);
  if (row === null) return null;
  const storage = getStorage();
  const minted = await Promise.all(
    row.references.map(async (reference): Promise<GenerationReusePrefillReference | null> => {
      try {
        return {
          slot: reference.slot,
          url: await storage.signedGetUrl(reference.key, { ttlSeconds: SIGNED_URL_TTL_SECONDS }),
          contentType: reference.contentType,
          sourceGenerationId: row.id,
          sourceKey: reference.key,
        };
      } catch (error) {
        log.warn("Signed URL minting failed for one reuse-prefill reference — entry dropped", {
          generationId: row.id,
          key: reference.key,
          error,
        });
        return null;
      }
    }),
  );
  return {
    prompt: row.prompt,
    modelId: row.providerModelId,
    params: row.params,
    references: minted.filter(
      (reference): reference is GenerationReusePrefillReference => reference !== null,
    ),
  };
}

/**
 * The « Utiliser comme référence » prefill read (Story 3.4): the FIRST output
 * when it is an image (UX-DR8 slots accept images only — a video-only or
 * imageless row degrades to null and the chip stays inert), minted per
 * request (AD-9). A failed mint drops the whole prefill (there is exactly
 * one entry).
 */
export async function getGenerationReferencePrefill(
  userId: string,
  id: string,
): Promise<GenerationReusePrefillReference | null> {
  const row = await getGenerations().getForUser(id, userId);
  if (row === null) return null;
  // The FIRST image/* output — not merely the first output — so a mixed
  // (video-first) row still targets its image.
  const output = (row.outputs ?? []).find((candidate) =>
    candidate.contentType.startsWith("image/"),
  );
  if (output === undefined) return null;
  try {
    return {
      slot: "depart",
      url: await getStorage().signedGetUrl(output.key, { ttlSeconds: SIGNED_URL_TTL_SECONDS }),
      contentType: output.contentType,
      sourceGenerationId: row.id,
      sourceKey: output.key,
    };
  } catch (error) {
    log.warn("Signed URL minting failed for the reference prefill — prefill dropped", {
      generationId: row.id,
      key: output.key,
      error,
    });
    return null;
  }
}

/**
 * THE one download-mint failure (Story 3.3): the storage presign threw for an
 * otherwise-eligible row — the route answers 502, never a 404 (the row EXISTS
 * and is eligible) and never a leaked signed URL.
 */
export class GenerationDownloadMintError extends Error {
  constructor() {
    super(DOWNLOAD_MINT_FAILURE_MESSAGE);
    this.name = "GenerationDownloadMintError";
  }
}

/** The route's 502 French copy (I/O matrix) — owned here, one spelling. */
export const DOWNLOAD_MINT_FAILURE_MESSAGE =
  "Le téléchargement n'a pas pu être préparé. Réessayez.";

/** One downloadable output: the freshly minted URL + the composed filename. */
export interface GenerationDownloadResult {
  url: string;
  filename: string;
}

/**
 * The download read (Story 3.3, FR-13/AD-9): ONE ownership-checked port read
 * (null when the row is absent or foreign — existence never leaked), the
 * eligibility gate (completed row, output index within the recorded outputs)
 * and a FRESH per-request signed-GET mint carrying the recorded contentType
 * and the core-composed attachment filename as signed response headers. The
 * mint failure is distinguished from ineligibility (GenerationDownloadMintError
 * → the route's 502) and logged WITHOUT the URL (AD-9: key only, like the
 * view mints — the signed URL is never persisted, never logged).
 */
export async function downloadGenerationOutput(
  userId: string,
  id: string,
  outputIndex: number,
): Promise<GenerationDownloadResult | null> {
  const row = await getGenerations().getForUser(id, userId);
  if (row === null) return null;
  if (row.status !== "completed" || row.outputs === null) return null;
  const output = row.outputs[outputIndex];
  if (output === undefined) return null;
  const filename = generationDownloadFilename(
    row.prompt,
    row.provider,
    row.createdAt,
    generationSeedValue(row.params),
    output.contentType,
    outputIndex,
    row.outputs.length,
  );
  try {
    const url = await getStorage().signedGetUrl(output.key, {
      ttlSeconds: SIGNED_URL_TTL_SECONDS,
      responseContentType: output.contentType,
      downloadFilename: filename,
    });
    return { url, filename };
  } catch (error) {
    log.warn("Download signed-URL minting failed", {
      generationId: id,
      key: output.key,
      error,
    });
    throw new GenerationDownloadMintError();
  }
}

// ---------------------------------------------------------------------------
// Crash-recovery sweep (worker cadence — SWEEPER_INTERVAL_MS)
// ---------------------------------------------------------------------------

/**
 * Closes BOTH stuck states (review pass 1):
 *  - stuck-`running`: untouched past STUCK_RUNNING_THRESHOLD_MS → failed +
 *    stale=true + costSource=estimated (money possibly spent never unrecorded);
 *  - stuck-`queued`: past STUCK_QUEUED_THRESHOLD_MS with a TERMINAL
 *    (failed/cancelled/completed) or ABSENT pg-boss generation job → failed +
 *    stale=true + estimated; a live `created` backlog job is NEVER falsely
 *    failed (a backlog behind the concurrency cap is legitimate). pg-boss
 *    `expireInSeconds: 2400` is the job-level backstop that makes the
 *    observation sound (a fetched-but-unprocessed job expires to failed).
 *
 * Never throws: a sweep error degrades to a logged warning and the next tick.
 */
export async function sweepStaleGenerations(now: Date = new Date()): Promise<void> {
  const port: GenerationsPort = getGenerations();
  try {
    const staleRunning = await port.listStaleRunning(
      new Date(now.getTime() - STUCK_RUNNING_THRESHOLD_MS),
    );
    for (const row of staleRunning) {
      try {
        await port.transition(row.id, {
          kind: "failed",
          code: null,
          plainMessage: STALE_RUNNING_MESSAGE,
          usage: null,
          stale: true,
        });
        log.warn("Stuck running row swept to failed (worker presumed dead)", { generationId: row.id });
      } catch (error) {
        log.warn("Stale-running sweep transition failed — retried next tick", {
          generationId: row.id,
          error,
        });
      }
    }
  } catch (error) {
    log.warn("Stale-running sweep read failed — retried next tick", { error });
  }

  try {
    const staleQueued = await port.listStaleQueued(
      new Date(now.getTime() - STUCK_QUEUED_THRESHOLD_MS),
    );
    for (const row of staleQueued) {
      try {
        const jobState = await getJobs().getGenerationJobState(row.id);
        if (jobState === "live") continue;
        await port.transition(row.id, {
          kind: "failed",
          code: null,
          plainMessage: STALE_QUEUED_MESSAGE,
          usage: null,
          stale: true,
        });
        log.warn("Stuck queued row swept to failed (job terminal or absent)", {
          generationId: row.id,
          jobState,
        });
      } catch (error) {
        log.warn("Stale-queued sweep failed for one row — retried next tick", {
          generationId: row.id,
          error,
        });
      }
    }
  } catch (error) {
    log.warn("Stale-queued sweep read failed — retried next tick", { error });
  }
}
