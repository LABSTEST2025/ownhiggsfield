/**
 * Story 2.4 (+5.5) — the reference-slot contract (src/core/references/slots.ts):
 * the closed slot vocabulary (order pinned — the DOM/tab order derives from
 * it), the legacy MAX_REFERENCES bound, the pure acceptReference matrix, and
 * the Story 5.5 per-model slot derivation (`modelSlotSet` — the stored
 * surface decides). Fixture-free, no DOM: the module is pure data + pure
 * decisions over schema DATA.
 */
import { describe, expect, it } from "vitest";
import type { ParameterSchema } from "../src/ports/catalog.port";

const { acceptReference, MAX_REFERENCES, REFERENCE_SLOTS, modelSlotSet, NO_MODEL_SLOTS } =
  await import("../src/core/references/slots");

const IMAGE = { contentType: "image/png" };

describe("REFERENCE_SLOTS (Story 2.4, UX-DR8)", () => {
  it("pins the closed slot list — four slots, French labels, stable ids, in order", () => {
    expect([...REFERENCE_SLOTS]).toEqual([
      { id: "depart", label: "Départ" },
      { id: "fin", label: "Fin" },
      { id: "personnage", label: "Personnage" },
      { id: "style", label: "Style" },
    ]);
  });

  it("the limit is the named constant 4 — the legacy bar bound (Story 5.5: the model max supersedes)", () => {
    expect(MAX_REFERENCES).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// Story 5.5 — the per-model slot derivation (the stored surface is authority)
// ---------------------------------------------------------------------------

describe("modelSlotSet (Story 5.5 — per-model derivation)", () => {
  const capacity = (max: number): ParameterSchema => ({
    fields: [
      { id: "aspect_ratio", label: "Format", kind: "select", options: ["1:1"], default: "1:1" },
      { id: "n", label: "Nombre d'images", kind: "number", min: 1, max: 4, default: 1 },
      { id: "input_references", label: "Références", kind: "reference_capacity", min: 0, max },
    ],
  });
  const frames = (...values: ("first_frame" | "last_frame")[]): ParameterSchema => ({
    fields: [
      { id: "aspect_ratio", label: "Format", kind: "select", options: ["16:9"], default: "16:9" },
      { id: "supported_frame_images", label: "Images de cadrage", kind: "frame_slots", frames: values },
    ],
  });

  it("a null schema, a descriptor-free schema, or a max-0 capacity resolve to NO slots (AC 3)", () => {
    expect(modelSlotSet(null)).toBe(NO_MODEL_SLOTS);
    expect(modelSlotSet({ fields: [] })).toBe(NO_MODEL_SLOTS);
    expect(
      modelSlotSet({
        fields: [
          { id: "aspect_ratio", label: "Format", kind: "select", options: ["1:1"], default: "1:1" },
        ],
      }),
    ).toBe(NO_MODEL_SLOTS);
    // max 0 → the surface declares the model accepts no reference.
    expect(modelSlotSet(capacity(0))).toBe(NO_MODEL_SLOTS);
  });

  it("an image model's capacity bounds the TYPED slots — no invented generic slot", () => {
    // max 2 → Départ·Fin only, counter « N / 2 ».
    expect(modelSlotSet(capacity(2))).toEqual({
      slots: [
        { id: "depart", label: "Départ" },
        { id: "fin", label: "Fin" },
      ],
      max: 2,
    });
    // max 4 → all four typed slots.
    expect(modelSlotSet(capacity(4)).slots).toEqual([...REFERENCE_SLOTS]);
    // max 14 > 4: EXACTLY the 4 typed slots visible, counter at the TRUE max
    // (« N / 14 ») — the surface's exact bound, never a 5th invented slot.
    expect(modelSlotSet(capacity(14))).toEqual({ slots: [...REFERENCE_SLOTS], max: 14 });
  });

  it("a video model's frame values map onto Départ/Fin in SURFACE order (closed map)", () => {
    expect(modelSlotSet(frames("first_frame", "last_frame"))).toEqual({
      slots: [
        { id: "depart", label: "Départ" },
        { id: "fin", label: "Fin" },
      ],
      max: 2,
    });
    // Partial surface (first_frame only): the Fin slot must NOT appear.
    expect(modelSlotSet(frames("first_frame"))).toEqual({
      slots: [{ id: "depart", label: "Départ" }],
      max: 1,
    });
    // Surface order first (last_frame listed before first_frame).
    expect(modelSlotSet(frames("last_frame", "first_frame"))).toEqual({
      slots: [
        { id: "fin", label: "Fin" },
        { id: "depart", label: "Départ" },
      ],
      max: 2,
    });
    // Personnage/Style are reference-typed, never frames — no frame maps them.
    expect(modelSlotSet(frames("first_frame", "last_frame")).slots.some((s) => s.id === "personnage")).toBe(false);
  });
});

describe("acceptReference (the pure acceptance matrix)", () => {
  it("accepts an image/* file with free capacity", () => {
    expect(acceptReference({ contentType: "image/png" }, false)).toEqual({ kind: "accept" });
    expect(acceptReference({ contentType: "image/jpeg" }, false)).toEqual({ kind: "accept" });
    expect(acceptReference({ contentType: "image/webp" }, false)).toEqual({ kind: "accept" });
  });

  it("rejects any non-image content type with reason « type » — occupied or not", () => {
    for (const contentType of ["text/plain", "application/pdf", "video/mp4", ""]) {
      expect(acceptReference({ contentType }, false)).toEqual({
        kind: "reject",
        reason: "type",
      });
      expect(acceptReference({ contentType }, true)).toEqual({
        kind: "reject",
        reason: "type",
      });
    }
  });

  it("the image/ prefix is the boundary — « image » alone is not an image", () => {
    expect(acceptReference({ contentType: "image" }, false)).toEqual({
      kind: "reject",
      reason: "type",
    });
    expect(acceptReference({ contentType: "image/svg+xml" }, false)).toEqual({
      kind: "accept",
    });
  });

  it("rejects with reason « count » when no capacity remains (untargeted, all slots filled)", () => {
    expect(acceptReference(IMAGE, true)).toEqual({ kind: "reject", reason: "count" });
  });

  it("type is decided before count — a non-image never reports « count »", () => {
    expect(acceptReference({ contentType: "text/plain" }, true).kind).toBe("reject");
    expect(acceptReference({ contentType: "text/plain" }, true)).toEqual({
      kind: "reject",
      reason: "type",
    });
  });

  it("an explicitly targeted occupied slot is a caller-side REPLACE: occupied=false accepts", () => {
    // Targeting wins (EXPERIENCE §4.1): the caller replaces the reference —
    // it passes occupied=false; the module never decides replacement itself.
    expect(acceptReference(IMAGE, false)).toEqual({ kind: "accept" });
  });
});
