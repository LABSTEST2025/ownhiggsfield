/**
 * OpenRouter parameter schema (Story 2.2, AD-10) — the SINGLE validation
 * authority for OpenRouter models, exported from the adapter and reached
 * through the `ProviderModule` registry value. Catalog rows never validate.
 *
 * Field ids follow OpenRouter's documented /images contract (model llms.txt
 * + live GET /api/v1/images/models, 2026-10-04): `aspect_ratio` and `n` —
 * NOT the WaveSpeed-style `ratio`/`output_count` the first conservative draft
 * used; OpenRouter's Zod validation rejects unknown/renamed keys.
 *
 * Story 5.2 — the stored surface (Story 5.1's verbatim `parameter_surface`,
 * whole discovery-entry payload) becomes the FIRST schema source:
 * `schemaFromOpenRouterSurface` interprets the two recorded fixture shapes —
 *   images : `supported_parameters` object keyed by param name, entries
 *            `{type:"string", enum:[…], default}` → select
 *            / `{type:"integer", minimum, maximum, default}` → number;
 *   videos : top-level `supported_aspect_ratios` / `supported_durations` /
 *            `supported_resolutions` arrays → selects.
 * Only the CLOSED vocabulary ids (`aspect_ratio`, `resolution`, `n`,
 * `duration`) are ever emitted as user parameters, in the pinned canonical
 * order (images aspect_ratio → resolution → n; videos aspect_ratio →
 * duration → resolution). Keys outside it (`seed`,
 * `allowed_passthrough_parameters`, …) are silently skipped — the closed
 * validator/estimator/transport cannot interpret them (S2FR-1); so are
 * unbounded ranges (no finite `maximum`). Story 5.5: the reference/frame
 * capacity keys ARE interpreted — `input_references` (image branch, after
 * `n`) emits a `reference_capacity` descriptor bounded by the surface's
 * exact maximum (the `minimum < 1` skip guard does NOT apply to it — a
 * 0..14 range is the normal attaching shape), and `supported_frame_images`
 * (video branch, after `resolution`) emits a `frame_slots` descriptor with
 * exactly the surface's frame values in surface order. Defaults fall back to
 * the first option (select) / the minimum (number) when the surface carries
 * none. An empty mapping result → null → core's `resolveParameterSchema`
 * falls back to the static conservative schema (CONSERVATIVE_IMAGE_SCHEMA
 * below, unchanged — fallback models expose NO reference/frame slots, AC 3).
 */
import type { FrameImage, ParameterField, ParameterSchema } from "../../ports/catalog.port";

/**
 * Conservative image schema, shared by every OpenRouter model id (known and
 * unknown alike — no video-capable model exists in the API today, verified;
 * a future video schema would be a per-family extension of this table).
 * Story 5.2: kept verbatim as the FALLBACK schema for surface-less models.
 */
const CONSERVATIVE_IMAGE_SCHEMA: ParameterSchema = {
  fields: [
    {
      id: "aspect_ratio",
      label: "Format",
      kind: "select",
      options: ["1:1", "4:3", "3:4", "16:9", "9:16"],
      default: "1:1",
    },
    {
      id: "n",
      label: "Nombre d'images",
      kind: "number",
      min: 1,
      max: 1,
      default: 1,
    },
  ],
};

export function getOpenRouterParameterSchema(_providerModelId: string): ParameterSchema | null {
  return CONSERVATIVE_IMAGE_SCHEMA;
}

// ---------------------------------------------------------------------------
// Story 5.2 — the stored surface → closed schema interpreter
// ---------------------------------------------------------------------------

/** French chip labels — one spelling per closed field id (chips/summary idiom). */
const LABELS = {
  aspect_ratio: "Format",
  resolution: "Résolution",
  duration: "Durée",
  n: "Nombre d'images",
  input_references: "Références",
  supported_frame_images: "Images de cadrage",
} as const;

function selectField(
  id: "aspect_ratio" | "resolution" | "duration",
  rawOptions: readonly string[],
  defaultOption: string | undefined,
): ParameterField | null {
  // Dedup: a surface enum/array repeating a value must not render duplicate
  // options for the same chip.
  const options = [...new Set(rawOptions)];
  if (options.length === 0) return null;
  return {
    id,
    label: LABELS[id],
    kind: "select",
    options,
    default: defaultOption !== undefined && options.includes(defaultOption)
      ? defaultOption
      : options[0]!,
  };
}

/** `default` when a valid in-bounds integer, else the minimum. */
function boundedDefault(value: unknown, min: number, max: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
    ? value
    : min;
}

/** `{type:"string", enum:[…], default?}` → select; null when uninterpretable. */
function enumEntryToSelect(
  id: "aspect_ratio" | "resolution",
  entry: Record<string, unknown>,
): ParameterField | null {
  if (!Array.isArray(entry.enum)) return null;
  const options = entry.enum.filter((option): option is string => typeof option === "string");
  return selectField(id, options, typeof entry.default === "string" ? entry.default : undefined);
}

/** `{type:"integer", minimum, maximum, default?}` → number; null when uninterpretable. */
function rangeEntryToNumber(id: "n", entry: Record<string, unknown>): ParameterField | null {
  const { minimum, maximum } = entry;
  // Unbounded range → skipped (the validator needs both ends; S2FR-1 keeps
  // the UI from offering what it cannot bound).
  if (typeof minimum !== "number" || !Number.isFinite(minimum)) return null;
  if (typeof maximum !== "number" || !Number.isFinite(maximum) || maximum < minimum) return null;
  // Integer bounds only: the closed number validator accepts integers — a
  // fractional-bounds range would make the schema's own default unlaunchable
  // ("doit être un nombre entier" at every attempt).
  if (!Number.isInteger(minimum) || !Number.isInteger(maximum)) return null;
  // An output count below 1 is never launchable (the estimator floors at 1
  // while the transport would send the raw value) — skipped, conservative.
  if (minimum < 1) return null;
  return {
    id,
    label: LABELS[id],
    kind: "number",
    min: minimum,
    max: maximum,
    default: boundedDefault(entry.default, minimum, maximum),
  };
}

/** `supported_durations`-style array → stringified select options (null-safe). */
function stringOptions(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const options = value
    .map((option) => (typeof option === "string" ? option : typeof option === "number" ? String(option) : null))
    .filter((option): option is string => option !== null);
  return options.length > 0 ? options : null;
}

/**
 * Story 5.5 — the image reference capacity (I/O matrix: `input_references`
 * 0–14): `{type:"integer", minimum, maximum}` → a `reference_capacity`
 * descriptor. Emitted ONLY when the model actually accepts references
 * (`maximum` ≥ 1 — max 0 exposes no slots). The `minimum < 1` skip guard of
 * `rangeEntryToNumber` deliberately does NOT apply here: a `minimum: 0`
 * range is the normal attaching shape (references are optional); what
 * matters is the exact max — the slot/counter/launch authority.
 */
function capacityEntryToField(entry: Record<string, unknown>): ParameterField | null {
  const { minimum, maximum } = entry;
  if (typeof minimum !== "number" || !Number.isFinite(minimum)) return null;
  if (typeof maximum !== "number" || !Number.isFinite(maximum) || maximum < minimum) return null;
  if (!Number.isInteger(minimum) || !Number.isInteger(maximum)) return null;
  if (maximum < 1) return null;
  return {
    id: "input_references",
    label: LABELS.input_references,
    kind: "reference_capacity",
    min: minimum,
    max: maximum,
  };
}

/**
 * Story 5.5 — the video frame slots: `supported_frame_images` (surface
 * order) → a `frame_slots` descriptor carrying EXACTLY the surface's known
 * frame values (`first_frame`/`last_frame` — unknown values are skipped, no
 * invented slot; duplicates deduped). null when the surface lists none.
 */
function frameImagesToField(value: unknown): ParameterField | null {
  if (!Array.isArray(value)) return null;
  const frames = value.filter(
    (frame): frame is FrameImage => frame === "first_frame" || frame === "last_frame",
  );
  const unique = [...new Set(frames)];
  if (unique.length === 0) return null;
  return {
    id: "supported_frame_images",
    label: LABELS.supported_frame_images,
    kind: "frame_slots",
    frames: unique,
  };
}

/**
 * Images shape: `supported_parameters` object keyed by param name → the
 * canonical image order `aspect_ratio → resolution → n → input_references`
 * (unknown keys skipped, never reordered by the surface's own key order;
 * Story 5.5 appends the reference-capacity descriptor after `n`).
 */
function imageSurfaceFields(supportedParameters: Record<string, unknown>): ParameterField[] {
  const fields: ParameterField[] = [];
  const aspectRatio = supportedParameters["aspect_ratio"];
  if (aspectRatio !== null && typeof aspectRatio === "object") {
    const field = enumEntryToSelect("aspect_ratio", aspectRatio as Record<string, unknown>);
    if (field) fields.push(field);
  }
  const resolution = supportedParameters["resolution"];
  if (resolution !== null && typeof resolution === "object") {
    const field = enumEntryToSelect("resolution", resolution as Record<string, unknown>);
    if (field) fields.push(field);
  }
  const n = supportedParameters["n"];
  if (n !== null && typeof n === "object") {
    const field = rangeEntryToNumber("n", n as Record<string, unknown>);
    if (field) fields.push(field);
  }
  const inputReferences = supportedParameters["input_references"];
  if (inputReferences !== null && typeof inputReferences === "object") {
    const field = capacityEntryToField(inputReferences as Record<string, unknown>);
    if (field) fields.push(field);
  }
  return fields;
}

/**
 * Videos shape: top-level `supported_aspect_ratios` / `supported_durations`
 * / `supported_resolutions` arrays → selects, canonical order
 * `aspect_ratio → duration → resolution` then the Story 5.5 frame-slot
 * descriptor (durations are numbers on the wire — the closed select
 * vocabulary is string-only, stringified at this one edge; `5`/`8` →
 * `"5"`/`"8"`, matching the duration chip's mono string values).
 */
function videoSurfaceFields(surface: Record<string, unknown>): ParameterField[] {
  const fields: ParameterField[] = [];
  const aspectRatios = stringOptions(surface["supported_aspect_ratios"]);
  const aspectRatio = aspectRatios && selectField("aspect_ratio", aspectRatios, undefined);
  if (aspectRatio) fields.push(aspectRatio);
  const durations = stringOptions(surface["supported_durations"]);
  const duration = durations && selectField("duration", durations, undefined);
  if (duration) fields.push(duration);
  const resolutions = stringOptions(surface["supported_resolutions"]);
  const resolution = resolutions && selectField("resolution", resolutions, undefined);
  if (resolution) fields.push(resolution);
  const frameSlots = frameImagesToField(surface["supported_frame_images"]);
  if (frameSlots) fields.push(frameSlots);
  return fields;
}

/**
 * The surface interpreter (ProviderModule.schemaFromSurface): maps the
 * verbatim stored payload into the closed schema DATA — never mutated, never
 * validated here. null when the surface is absent/uninterpretable or maps to
 * zero fields (core then falls back to the static conservative schema).
 */
export function schemaFromOpenRouterSurface(surface: unknown): ParameterSchema | null {
  if (surface === null || typeof surface !== "object") return null;
  const record = surface as Record<string, unknown>;
  const supportedParameters = record["supported_parameters"];
  const fields =
    supportedParameters !== null &&
    typeof supportedParameters === "object" &&
    !Array.isArray(supportedParameters)
      ? imageSurfaceFields(supportedParameters as Record<string, unknown>)
      : videoSurfaceFields(record);
  return fields.length > 0 ? { fields } : null;
}
