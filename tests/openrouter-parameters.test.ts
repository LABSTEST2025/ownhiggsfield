/**
 * Story 5.2 — the OpenRouter surface→schema interpreter matrix. The
 * `supported_parameters` / video-array shapes are the ones recorded in
 * fixtures/openrouter/{images,videos}-models-200.json (synthetic, declared in
 * fixtures/README.md): the interpreter must map EXACTLY these shapes into the
 * closed `ParameterField` vocabulary — enum → select, range → number, closed
 * ids only, pinned canonical order, conservative skips (unknown keys,
 * unbounded ranges), defaults falling back to the first option / the minimum.
 * A null/absent/uninterpretable surface → null (core's resolver then falls
 * back to the static conservative schema — pinned in generation-core.test.ts).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const { schemaFromOpenRouterSurface } = await import(
  "../src/adapters/openrouter/parameters"
);

/** The seedream-class surface from the Story 5.2 spec (18 ratios, 1K/2K, n ≤ 10). */
const RATIOS = [
  "1:1", "4:3", "3:4", "16:9", "9:16", "21:9", "2:3", "3:2", "5:4", "4:5",
  "2:1", "1:2", "5:3", "3:5", "9:21", "16:10", "10:16", "1:1",
].filter((value, index, all) => all.indexOf(value) === index);

function imageSurface(supportedParameters: Record<string, unknown>): unknown {
  return { supported_parameters: supportedParameters };
}

const ASPECT_RATIO_ENTRY = {
  type: "string",
  enum: ["1:1", "4:3", "3:4", "16:9", "9:16"],
  default: "1:1",
};
const N_ENTRY = { type: "integer", minimum: 1, maximum: 10, default: 1 };
const RESOLUTION_ENTRY = { type: "string", enum: ["1K", "2K"], default: "2K" };

describe("schemaFromOpenRouterSurface — images shape", () => {
  it("maps a full image surface: selects for aspect_ratio/resolution, number for n, in the canonical order", () => {
    // The seedream-class exemplar: the 18-ratio enum (RATIOS carries one
    // duplicate — the dedup edge), 1K/2K tiers, n up to its true bound.
    const schema = schemaFromOpenRouterSurface(
      imageSurface({
        n: N_ENTRY,
        aspect_ratio: { type: "string", enum: RATIOS, default: "1:1" },
        resolution: RESOLUTION_ENTRY,
      }),
    );
    expect(schema).not.toBeNull();
    // Deterministic field order — images: aspect_ratio → resolution → n,
    // never the surface's own key order.
    expect(schema!.fields.map((field) => field.id)).toEqual(["aspect_ratio", "resolution", "n"]);
    const [ratio, resolution, n] = schema!.fields;
    // The 18-entry enum dedupes to 17 unique ratios — no duplicate options.
    expect(ratio).toMatchObject({
      id: "aspect_ratio",
      label: "Format",
      kind: "select",
      options: [...new Set(RATIOS)],
      default: "1:1",
    });
    expect(resolution).toMatchObject({
      id: "resolution",
      label: "Résolution",
      kind: "select",
      options: ["1K", "2K"],
      default: "2K",
    });
    // TRUE bounds from the surface (the n.max=1 bug class dies by construction).
    expect(n).toMatchObject({
      id: "n",
      label: "Nombre d'images",
      kind: "number",
      min: 1,
      max: 10,
      default: 1,
    });
  });

  it("maps the recorded images-models fixture shape end to end", () => {
    const fixture = JSON.parse(
      readFileSync("fixtures/openrouter/images-models-200.json", "utf8"),
    ) as { data: Record<string, unknown>[] };
    const schema = schemaFromOpenRouterSurface(fixture.data[0]);
    expect(schema).not.toBeNull();
    // Canonical image order — never the fixture's own key order (n first).
    expect(schema!.fields.map((field) => field.id)).toEqual(["aspect_ratio", "n"]);
    expect(schema!.fields[0]).toMatchObject({
      id: "aspect_ratio",
      kind: "select",
      options: ["1:1", "4:3", "3:4", "16:9", "9:16"],
      default: "1:1",
    });
    expect(schema!.fields[1]).toMatchObject({ id: "n", kind: "number", min: 1, max: 1, default: 1 });
  });

  it("falls the default back to the FIRST option when an enum carries none, and to the MINIMUM for a range", () => {
    const schema = schemaFromOpenRouterSurface(
      imageSurface({
        aspect_ratio: { type: "string", enum: ["9:16", "1:1"] },
        n: { type: "integer", minimum: 2, maximum: 8 },
      }),
    );
    expect(schema!.fields[0]!.default).toBe("9:16");
    expect(schema!.fields[1]!.default).toBe(2);
  });

  it("ignores a surface default that is not one of the enum options / out of the range bounds", () => {
    const schema = schemaFromOpenRouterSurface(
      imageSurface({
        aspect_ratio: { type: "string", enum: ["1:1"], default: "99:99" },
        n: { type: "integer", minimum: 1, maximum: 4, default: 99 },
      }),
    );
    expect(schema!.fields[0]!.default).toBe("1:1");
    expect(schema!.fields[1]!.default).toBe(1);
  });

  it("skips keys outside the closed vocabulary (seed, input_references, …) and non-enum/non-range entries", () => {
    const schema = schemaFromOpenRouterSurface(
      imageSurface({
        seed: { type: "integer", minimum: 0, maximum: 2 ** 53 },
        input_references: { type: "integer", minimum: 0, maximum: 14 },
        aspect_ratio: ASPECT_RATIO_ENTRY,
        prompt: { type: "string" },
      }),
    );
    expect(schema!.fields.map((field) => field.id)).toEqual(["aspect_ratio"]);
  });

  it("skips an unbounded range (n without a finite maximum) — the closed validator needs both ends", () => {
    const schema = schemaFromOpenRouterSurface(
      imageSurface({
        n: { type: "integer", minimum: 1 },
        aspect_ratio: ASPECT_RATIO_ENTRY,
      }),
    );
    expect(schema!.fields.map((field) => field.id)).toEqual(["aspect_ratio"]);
  });

  it("skips fractional-bounds ranges and sub-1 output counts (the closed validator/estimator cannot launch them)", () => {
    // Float-typed bounds: the schema's own default (0.5) would fail the
    // integer validator at every launch — skipped, static fallback instead.
    const fractional = schemaFromOpenRouterSurface(
      imageSurface({ n: { type: "number", minimum: 0.5, maximum: 9.5 }, resolution: RESOLUTION_ENTRY }),
    );
    expect(fractional!.fields.map((field) => field.id)).toEqual(["resolution"]);
    // An output count of 0 is never launchable (estimator floors at 1, the
    // transport would send the raw 0) — the n field is skipped.
    const zeroCount = schemaFromOpenRouterSurface(
      imageSurface({ n: { type: "integer", minimum: 0, maximum: 10 }, aspect_ratio: ASPECT_RATIO_ENTRY }),
    );
    expect(zeroCount!.fields.map((field) => field.id)).toEqual(["aspect_ratio"]);
  });

  it("maps a partial surface (n only) — every interpreted field counts", () => {
    const schema = schemaFromOpenRouterSurface(imageSurface({ n: N_ENTRY }));
    expect(schema!.fields.map((field) => field.id)).toEqual(["n"]);
  });

  it("returns null when the images surface maps to zero fields (empty object, no interpretable entry)", () => {
    expect(schemaFromOpenRouterSurface(imageSurface({}))).toBeNull();
    expect(
      schemaFromOpenRouterSurface(imageSurface({ seed: { type: "integer", minimum: 0, maximum: 1 } })),
    ).toBeNull();
    // A non-object / array supported_parameters is uninterpretable as an
    // images shape — and without the video arrays either, null.
    expect(schemaFromOpenRouterSurface(imageSurface([] as unknown as Record<string, unknown>))).toBeNull();
  });
});

describe("schemaFromOpenRouterSurface — videos shape", () => {
  it("maps the top-level video arrays into selects, canonical order aspect_ratio → duration → resolution", () => {
    const schema = schemaFromOpenRouterSurface({
      supported_aspect_ratios: ["16:9", "9:16"],
      supported_durations: [5, 8],
      supported_resolutions: ["720p", "1080p"],
      supported_frame_images: ["first_frame", "last_frame"],
    });
    expect(schema).not.toBeNull();
    expect(schema!.fields.map((field) => field.id)).toEqual([
      "aspect_ratio",
      "duration",
      "resolution",
    ]);
    const [ratio, duration, resolution] = schema!.fields;
    expect(ratio).toMatchObject({
      id: "aspect_ratio",
      label: "Format",
      kind: "select",
      options: ["16:9", "9:16"],
      default: "16:9", // first option — the video arrays carry no default
    });
    // Wire numbers are stringified into the closed select vocabulary.
    expect(duration).toMatchObject({
      id: "duration",
      label: "Durée",
      kind: "select",
      options: ["5", "8"],
      default: "5",
    });
    expect(resolution).toMatchObject({
      id: "resolution",
      label: "Résolution",
      kind: "select",
      options: ["720p", "1080p"],
      default: "720p",
    });
  });

  it("maps the recorded videos-models fixture shape end to end (supported_frame_images skipped)", () => {
    const fixture = JSON.parse(
      readFileSync("fixtures/openrouter/videos-models-200.json", "utf8"),
    ) as { data: Record<string, unknown>[] };
    const schema = schemaFromOpenRouterSurface(fixture.data[0]);
    expect(schema).not.toBeNull();
    // Story 5.5 owns frame images at the schema level — never emitted here.
    expect(schema!.fields.map((field) => field.id)).toEqual([
      "aspect_ratio",
      "duration",
      "resolution",
    ]);
  });

  it("maps a partial video surface (durations only) and skips empty arrays", () => {
    expect(schemaFromOpenRouterSurface({ supported_durations: [8] })!.fields.map((f) => f.id)).toEqual([
      "duration",
    ]);
    expect(schemaFromOpenRouterSurface({ supported_aspect_ratios: [] })).toBeNull();
    expect(schemaFromOpenRouterSurface({})).toBeNull();
  });
});

describe("schemaFromOpenRouterSurface — null/absent/uninterpretable", () => {
  it("returns null for a null surface, non-objects, and a surface with no recognizable shape", () => {
    expect(schemaFromOpenRouterSurface(null)).toBeNull();
    expect(schemaFromOpenRouterSurface(undefined)).toBeNull();
    expect(schemaFromOpenRouterSurface("supported_parameters")).toBeNull();
    expect(schemaFromOpenRouterSurface(42)).toBeNull();
    expect(schemaFromOpenRouterSurface({ unrelated: true })).toBeNull();
  });

  it("never mutates the surface (interpretation, not transformation of the stored payload)", () => {
    const surface = imageSurface({ n: N_ENTRY, aspect_ratio: ASPECT_RATIO_ENTRY });
    const before = JSON.parse(JSON.stringify(surface));
    schemaFromOpenRouterSurface(surface);
    expect(surface).toEqual(before);
  });
});
