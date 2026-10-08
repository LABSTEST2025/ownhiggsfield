/**
 * The typed-reference slot contract (Story 2.4, UX-DR8 / EXPERIENCE §4.1):
 * one module pins the closed slot vocabulary (Départ · Fin · Personnage ·
 * Style, in this stable order) — the PromptBar renders from these, never
 * from component literals. Pure data + a pure acceptance decision over the
 * already-held File object: no upload, no network, no DB (Story 2.5 owns
 * attaching references to the enqueue).
 *
 * Story 5.5: the vocabulary is DEFAULT-FREE — which slots a model exposes
 * (and the counter's max) is decided by `modelSlotSet` from the model's
 * stored surface (the schema's `reference_capacity` / `frame_slots`
 * descriptors): a model whose surface lacks the capacity exposes NO slot
 * (AC 3 — pinned behavior change from the always-4-slot bar). The frame→
 * slot mapping is closed: `first_frame` → Départ, `last_frame` → Fin
 * (Personnage/Style are reference-typed, never frames). Mirrors the
 * core/cost/estimate.ts sole-writer precedent: extracted logic is
 * unit-tested, the component only renders from it.
 */
import type {
  FrameImage,
  ParameterField,
  ParameterSchema,
} from "../../ports/catalog.port";

/** Stable slot ids — closed vocabulary, order pinned by REFERENCE_SLOTS. */
export type ReferenceSlotId = "depart" | "fin" | "personnage" | "style";

export interface ReferenceSlot {
  readonly id: ReferenceSlotId;
  /** French label (DESIGN.md §Prompt bar — the mock's slot names). */
  readonly label: string;
}

/**
 * The four typed image references of the Prompt bar, in fixed order —
 * DOM/tab order (UX-DR18) derives from this list, never re-declared in UI.
 */
export const REFERENCE_SLOTS: readonly ReferenceSlot[] = [
  { id: "depart", label: "Départ" },
  { id: "fin", label: "Fin" },
  { id: "personnage", label: "Personnage" },
  { id: "style", label: "Style" },
];

/**
 * The reference limit of the DEFAULT-FREE vocabulary (Story 5.5): the
 * legacy bar bound (one image per typed slot) — no longer a launch/UI
 * authority by itself; the model's `reference_capacity` max is. Kept for
 * the mounted-bar test default and as the typed-slot upper bound.
 */
export const MAX_REFERENCES = 4;

/** Closed acceptance result: accept, or reject with a typed reason. */
export type AcceptReferenceResult =
  | { kind: "accept" }
  | { kind: "reject"; reason: "type" | "count" };

/**
 * Pure acceptance decision for one incoming reference. `image/*` only —
 * any other content type is a `type` rejection (« Seules les images sont
 * acceptées. »). `occupied` means no capacity remains for this input
 * (untargeted paste with every slot filled) — a `count` rejection; an
 * explicitly targeted occupied slot is a caller-side REPLACE (targeting
 * wins, EXPERIENCE §4.1 semantics), so it passes `occupied: false` and the
 * caller assigns over the old reference.
 */
export function acceptReference(
  file: { readonly contentType: string },
  occupied: boolean,
): AcceptReferenceResult {
  if (!file.contentType.startsWith("image/")) {
    return { kind: "reject", reason: "type" };
  }
  if (occupied) {
    return { kind: "reject", reason: "count" };
  }
  return { kind: "accept" };
}

// ---------------------------------------------------------------------------
// Story 5.5 — per-model slot derivation (the stored surface is the authority)
// ---------------------------------------------------------------------------

/**
 * The model-driven slot set (Story 5.5): which typed slots the selected
 * model exposes, in pinned REFERENCE_SLOTS order, and the mono counter's
 * max (« N / max références » — the surface's EXACT bound, possibly above
 * the four typed slots).
 */
export interface ModelSlotSet {
  readonly slots: readonly ReferenceSlot[];
  /** The counter bound: the surface's `input_references` maximum, or the
   *  frame-slot count for a frame-only model — 0 when the model accepts
   *  no references at all (AC 3). */
  readonly max: number;
}

/** The slot set of a model whose surface exposes no reference capacity. */
export const NO_MODEL_SLOTS: ModelSlotSet = { slots: [], max: 0 };

/** Closed frame→slot map (Design Notes): frames never map Personnage/Style. */
const FRAME_SLOTS: Readonly<Record<FrameImage, ReferenceSlotId>> = {
  first_frame: "depart",
  last_frame: "fin",
};

/**
 * THE slot derivation (pure, Story 5.5): the schema's capacity descriptor
 * bounds the typed slots (`REFERENCE_SLOTS.slice(0, min(max, 4))` — no
 * invented generic slot above 4; the counter stays at the TRUE max, e.g.
 * « N / 14 » with the 4 typed slots visible), and the frame descriptor maps
 * its surface-order values onto Départ/Fin. A null schema, a schema without
 * the descriptors, or a max-0 capacity resolves to `NO_MODEL_SLOTS` — no
 * slot, nothing attachable (AC 3, surface-less fallback included).
 */
export function modelSlotSet(schema: ParameterSchema | null): ModelSlotSet {
  if (schema === null) return NO_MODEL_SLOTS;
  const capacity = schema.fields.find(
    (field): field is Extract<ParameterField, { kind: "reference_capacity" }> =>
      field.kind === "reference_capacity",
  );
  const frameField = schema.fields.find(
    (field): field is Extract<ParameterField, { kind: "frame_slots" }> =>
      field.kind === "frame_slots",
  );
  if (capacity === undefined && frameField === undefined) return NO_MODEL_SLOTS;

  const slots: ReferenceSlot[] = [];
  const addSlot = (slot: ReferenceSlot): void => {
    if (!slots.some((existing) => existing.id === slot.id)) slots.push(slot);
  };

  // Image branch: the typed slots bounded by the capacity — every visible
  // slot is one of the four typed ones, never an invented generic.
  if (capacity !== undefined && capacity.max >= 1) {
    const visible = Math.min(capacity.max, REFERENCE_SLOTS.length);
    for (const slot of REFERENCE_SLOTS.slice(0, visible)) addSlot(slot);
  }
  // Video branch: the surface's frame values, in surface order, mapped onto
  // the closed frame→slot map (only Départ/Fin exist there).
  if (frameField !== undefined) {
    for (const frame of frameField.frames) {
      addSlot(REFERENCE_SLOTS.find((slot) => slot.id === FRAME_SLOTS[frame])!);
    }
  }
  if (slots.length === 0) return NO_MODEL_SLOTS;

  // The counter bound: the surface's exact reference maximum when a capacity
  // exists (typed slots capped at 4, counter at the true max); a frame-only
  // model counts its frame slots (one image per frame slot).
  const max = capacity !== undefined && capacity.max >= 1 ? capacity.max : slots.length;
  return { slots, max };
}
