/**
 * The typed-reference slot contract (Story 2.4, UX-DR8 / EXPERIENCE §4.1):
 * one module pins the closed slot vocabulary (Départ · Fin · Personnage ·
 * Style, in this stable order) and the reference limit — the PromptBar
 * renders from these, never from component literals. Pure data + a pure
 * acceptance decision over the already-held File object: no upload, no
 * network, no DB (Story 2.5 owns attaching references to the enqueue).
 *
 * Mirrors the core/cost/estimate.ts sole-writer precedent: extracted logic is
 * unit-tested, the component only renders from it.
 */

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
 * The reference limit (one image per slot — the DESIGN mock shows a single
 * thumbnail per slot and the counter « N / 4 références »). The ONLY limit
 * source: no per-model limit is fabricated (no capability data exists on
 * catalog rows — AD-2).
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
