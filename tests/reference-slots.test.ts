/**
 * Story 2.4 — the reference-slot contract (src/core/references/slots.ts):
 * the closed slot vocabulary (order pinned — the DOM/tab order derives from
 * it), the MAX_REFERENCES limit, and the pure acceptReference matrix.
 * Fixture-free, no DOM: the module is pure data + a pure decision.
 */
import { describe, expect, it } from "vitest";

const { acceptReference, MAX_REFERENCES, REFERENCE_SLOTS } = await import(
  "../src/core/references/slots"
);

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

  it("the limit is the named constant 4 — no per-model limit is fabricated", () => {
    expect(MAX_REFERENCES).toBe(4);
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
