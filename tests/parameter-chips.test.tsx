/**
 * Story 2.2 — parameter chips: the row renders from the adapter-exported
 * SCHEMA DATA (AD-10), native selects with schema options, invalid
 * combinations flagged live (warning border + ⚠ icon + French message, never
 * color-only) with the value KEPT, model-change invalidation, and the pure
 * helpers the component renders from (house idiom: extracted logic is
 * unit-tested, markup is SSR-pinned).
 */
import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

// The mounted Generate button reuses the balance read path (balance-pill
// idiom): the real action is never called in tests — mocked before import.
vi.mock("@/app/actions/keys", () => ({
  balanceSnapshotAction: vi.fn(async () => ({ ok: true, data: null })),
}));

// Story 2.5: the wired launch action — mocked (the launch path is exercised
// in generation-core/worker-generations; the chips only collect the state).
vi.mock("@/app/actions/generations", () => ({
  launchGenerationAction: vi.fn(async () => ({ ok: true, data: { id: "gen-1" } })),
}));

// Story 2.5: the chips row is a client component under the app router —
// `useRouter` needs the router context, absent under renderToString.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { microUsd } from "../src/core/shared/micro-usd";
import type { CatalogModelRow, ParameterSchema } from "../src/ports/catalog.port";

const { ParameterChips, chipOptions, effectiveParams, providerLabel, onModelChange, onFieldChange } = await import(
  "../src/components/parameter-chips"
);
const { REFERENCE_SLOTS } = await import("../src/core/references/slots");
type PromptBarReferences = import("../src/components/prompt-bar").PromptBarReferences;
const { validateAgainstSchema, errorsByParameter } = await import("../src/core/providers/validate");

const IMAGE_SCHEMA: ParameterSchema = {
  fields: [
    { id: "ratio", label: "Ratio", kind: "select", options: ["1:1", "16:9", "21:9"], default: "1:1" },
    { id: "output_count", label: "Nombre d'images", kind: "number", min: 1, max: 4, default: 1 },
    // Story 5.5: the reference capacity rides the schema as a NON-scalar
    // descriptor — the bar renders 4 typed slots with « N / 4 références »,
    // and NO chip is rendered for it (isUserParamField filter).
    { id: "input_references", label: "Références", kind: "reference_capacity", min: 0, max: 4 },
  ],
};

/** Video-style schema carrying the duration chip (rendered when the schema provides it). */
const FULL_SCHEMA: ParameterSchema = {
  fields: [
    { id: "ratio", label: "Ratio", kind: "select", options: ["1:1", "16:9"], default: "1:1" },
    { id: "duration", label: "Durée", kind: "select", options: ["5", "10"], default: "5" },
    { id: "output_count", label: "Nombre d'images", kind: "number", min: 1, max: 2, default: 1 },
  ],
};

const MODEL_OR: CatalogModelRow = {
  provider: "openrouter",
  providerModelId: "openrouter/z-image-fixture",
  label: "Z-Image Fixture",
  modality: "image",
  priceMicroUsd: microUsd(10_000),
  parameterSurface: null,
};
const MODEL_WS: CatalogModelRow = {
  provider: "wavespeed",
  providerModelId: "wavespeed-ai/z-image/turbo",
  label: "Z-Image Turbo",
  modality: "image",
  priceMicroUsd: null,
  parameterSurface: null,
};

function render(
  overrides: {
    models?: CatalogModelRow[];
    schemas?: Record<string, ParameterSchema>;
    initialValues?: Record<string, unknown>;
    initialPrompt?: string;
    initialModelId?: string;
    initialReferences?: PromptBarReferences;
  } = {},
): string {
  return renderToString(
    <ParameterChips
      models={overrides.models ?? [MODEL_OR, MODEL_WS]}
      schemas={overrides.schemas ?? { [MODEL_OR.providerModelId]: IMAGE_SCHEMA, [MODEL_WS.providerModelId]: IMAGE_SCHEMA }}
      initialValues={overrides.initialValues}
      initialPrompt={overrides.initialPrompt}
      initialModelId={overrides.initialModelId}
      initialReferences={overrides.initialReferences}
    />,
  );
}

describe("ParameterChips (Story 2.2)", () => {
  it("renders the chips row from schema data — model chip grouped by provider, schema options", () => {
    const html = render();
    // Chip styling per UX-DR9: 12 px text, 5/10 padding, radius 8, 1 px
    // interactive border; label secondary + value mono.
    expect(html).toContain("rounded-control");
    expect(html).toContain("border-border-interactive");
    expect(html).toContain("px-[10px] py-[5px]");
    expect(html).toContain("text-xs text-text-secondary");
    expect(html).toContain("font-mono text-xs");
    // Model chip: optgroups labelled with the French provider name.
    expect(html).toContain("Modèle");
    expect(html).toContain('label="OpenRouter"');
    expect(html).toContain('label="WaveSpeedAI"');
    expect(html).toContain("Z-Image Fixture");
    expect(html).toContain("Z-Image Turbo");
    // Schema options reach the native selects.
    expect(html).toMatch(/<option[^>]*>1:1<\/option>/);
    expect(html).toMatch(/<option[^>]*>16:9<\/option>/);
    expect(html).toMatch(/<option[^>]*>21:9<\/option>/);
    // output_count range 1..4 from the schema (min/max), not hand-built.
    expect(html).toMatch(/<option[^>]*>4<\/option>/);
  });

  it("renders one chip per schema field in schema order — incl. duration when provided", () => {
    const html = render({
      models: [MODEL_OR],
      schemas: { [MODEL_OR.providerModelId]: FULL_SCHEMA },
    });
    const ratioPos = html.indexOf(">Ratio</span>");
    const durationPos = html.indexOf(">Durée</span>");
    const countPos = html.indexOf(">Nombre d&#x27;images</span>");
    expect(Math.min(ratioPos, durationPos, countPos)).toBeGreaterThan(html.indexOf("Modèle"));
    expect(ratioPos).toBeLessThan(durationPos);
    expect(durationPos).toBeLessThan(countPos);
    expect(html).toMatch(/<option[^>]*>10<\/option>/);
  });

  it("flags an invalid kept value: warning border + ⚠ icon + French message, value kept", () => {
    // 4:3 is not in the OpenRouter schema options — the kept value is flagged.
    const html = render({ models: [MODEL_OR], schemas: { [MODEL_OR.providerModelId]: IMAGE_SCHEMA }, initialValues: { ratio: "4:3" } });
    // Warning border + icon + text — never color-only.
    expect(html).toContain("border-status-warning");
    expect(html).toContain("⚠");
    expect(html).toContain(
      "Paramètre invalide : ratio « 4:3 » n&#x27;est pas accepté par ce modèle.",
    );
    expect(html).toContain("aria-invalid");
    // The flag is programmatically linked to its reason (aria-describedby →
    // the id'd French-explanation list).
    expect(html).toContain('aria-describedby="parameter-chips-messages"');
    expect(html).toContain('id="parameter-chips-messages"');
    // The value is KEPT — visible and selected in the select, never silently
    // removed/reset.
    expect(html).toMatch(/<option[^>]*>4:3<\/option>/);
    expect(html).toMatch(/<option[^>]*selected[^>]*>4:3<\/option>/);
  });

  it("an invalid number value is flagged with its bounded range message", () => {
    const result = validateAgainstSchema(IMAGE_SCHEMA, { output_count: 8, ratio: "1:1" });
    expect(result).toEqual({
      ok: false,
      errors: [{ parameter: "output_count", message: "Paramètre invalide : nombre d'images doit être entre 1 et 4." }],
    });
  });

  it("kept values fill from the schema defaults before validation (no default = valid)", () => {
    expect(effectiveParams(IMAGE_SCHEMA, {})).toEqual({ ratio: "1:1", output_count: 1 });
    expect(validateAgainstSchema(IMAGE_SCHEMA, effectiveParams(IMAGE_SCHEMA, {}))).toEqual({ ok: true });
  });

  it("model-change invalidation: the new schema flags the kept value, nothing is reset", () => {
    // Operator picked 4:3 on the OpenRouter model, then switched to a model
    // whose schema refuses it. Values are kept as-is; the validator flags.
    const kept = { ratio: "4:3" };
    const otherSchema: ParameterSchema = {
      fields: [{ id: "ratio", label: "Ratio", kind: "select", options: ["1:1", "16:9"], default: "1:1" }],
    };
    const validation = validateAgainstSchema(otherSchema, effectiveParams(otherSchema, kept));
    expect(validation).toEqual({
      ok: false,
      errors: [
        {
          parameter: "ratio",
          message: "Paramètre invalide : ratio « 4:3 » n'est pas accepté par ce modèle.",
        },
      ],
    });
    // The kept value stays selectable (flagged) in the new chip — never removed.
    expect(chipOptions(otherSchema.fields[0]!, "4:3")).toEqual(["1:1", "16:9", "4:3"]);
    // errorsByParameter keys the message onto the offending chip only.
    expect(errorsByParameter(validation.ok ? [] : validation.errors)).toEqual({
      ratio: "Paramètre invalide : ratio « 4:3 » n'est pas accepté par ce modèle.",
    });
  });

  it("chipOptions appends only the kept value outside the schema range (number kind)", () => {
    const field = IMAGE_SCHEMA.fields[1]!;
    expect(chipOptions(field, 8)).toEqual(["1", "2", "3", "4", "8"]);
    expect(chipOptions(field, 2)).toEqual(["1", "2", "3", "4"]);
    expect(chipOptions(field, undefined)).toEqual(["1", "2", "3", "4"]);
  });

  it("onModelChange keeps every previously selected value (never a reset — §10)", () => {
    const kept = { ratio: "16:9", output_count: 3 };
    // The exact wiring the component's model select uses — the values object
    // is returned untouched: a silent reset on model change is pinned out.
    expect(onModelChange(kept)).toBe(kept);
  });

  it("onFieldChange converts a number chip's raw string to a real Number, keeps selects as strings", () => {
    const countField = IMAGE_SCHEMA.fields[1]!;
    expect(onFieldChange({ ratio: "1:1" }, countField, "3")).toEqual({ ratio: "1:1", output_count: 3 });
    // A raw string would make the value perpetually invalid at runtime —
    // the conversion is the pin.
    const converted = onFieldChange({}, countField, "2").output_count;
    expect(typeof converted).toBe("number");

    const ratioField = IMAGE_SCHEMA.fields[0]!;
    expect(onFieldChange({}, ratioField, "16:9")).toEqual({ ratio: "16:9" });
  });

  it("unknown provider ids label the optgroup with the raw id (never crash)", () => {
    expect(providerLabel("openrouter")).toBe("OpenRouter");
    expect(providerLabel("wavespeed")).toBe("WaveSpeedAI");
    expect(providerLabel("future-provider")).toBe("future-provider");
  });
});

describe("ParameterChips — Story 2.3: the mounted Generate button", () => {
  it("mounts under the row with the live estimate of the selected row + effective params", () => {
    // MODEL_OR first (selected), price 10 000 micros, output_count default 1
    // → « Générer · 0,01 $ »; changing the count re-derives through the core
    // estimator (10 000 × 3), never a local re-computation.
    expect(render()).toMatch(/Générer/);
    expect(render()).toMatch(/0,01\s\$/);
    const counted = render({ initialValues: { output_count: 3 } });
    expect(counted).toMatch(/0,03\s\$/);
    expect(counted).not.toMatch(/0,01\s\$/);
    // The accent button shape per DESIGN.md §4.2.
    expect(render()).toContain("bg-accent");
    expect(render()).toContain("font-mono opacity-75");
  });

  it("an unpriced selected model renders the disabled « Prix indisponible » fallback", () => {
    const html = render({ models: [MODEL_WS] });
    expect(html).toContain("Prix indisponible");
    // The disabled attribute itself (house pin), not a weak substring any
    // occurrence (e.g. a class name) would satisfy.
    expect(html).toContain('disabled=""');
    expect(html).not.toMatch(/Générer/);
  });
});

describe("ParameterChips — Story 2.4: the mounted Prompt bar (UX-DR8/DR18)", () => {
  it("mounts the Prompt bar as the last element, between the messages and the Generate button", () => {
    const html = render();
    // The bar surface band (1 px top border on the surface) arrives inside
    // the chips column — Créer's last element.
    expect(html).toContain("border-t border-border bg-surface");
    // DOM order: chips (Modèle) → bar slots → textarea → Generate.
    const chips = html.indexOf("Modèle");
    const firstSlot = html.indexOf("Référence Départ");
    const textarea = html.indexOf("<textarea");
    const generate = html.indexOf(">Générer</span>");
    expect(chips).toBeGreaterThan(-1);
    expect(firstSlot).toBeGreaterThan(chips);
    expect(textarea).toBeGreaterThan(firstSlot);
    expect(generate).toBeGreaterThan(textarea);
  });

  it("renders the four slots in pinned order with the « 0 / 4 références » counter", () => {
    const html = render();
    let position = -1;
    for (const slot of REFERENCE_SLOTS) {
      const next = html.indexOf(`Référence ${slot.label}`);
      expect(next).toBeGreaterThan(position);
      position = next;
    }
    expect(html).toContain("0 / 4 références");
    expect(html).toContain("font-mono text-xs text-text-tertiary");
    expect(html).toContain("+ Ajouter");
    expect(html).toContain("border border-dashed border-border");
  });

  it("the bar textarea keeps its prompt styling (13 px, accent caret) and stays after the slots", () => {
    const html = render();
    expect(html).toContain("text-sm text-text caret-accent");
    expect(html).toContain('aria-label="Prompt"');
    expect(html.indexOf("<textarea")).toBeGreaterThan(html.indexOf("Référence Style"));
  });

  it("a capacity-less schema renders NO slot — the model-driven AC 3 (deliberate change)", () => {
    // The same schema minus the reference_capacity descriptor: the chips row
    // derives an EMPTY slot set — no slot, nothing attachable.
    const bareSchema: ParameterSchema = {
      fields: [
        { id: "ratio", label: "Ratio", kind: "select", options: ["1:1"], default: "1:1" },
      ],
    };
    const html = render({ models: [MODEL_OR], schemas: { [MODEL_OR.providerModelId]: bareSchema } });
    expect(html).not.toContain("Référence Départ");
    expect(html).not.toContain("+ Ajouter");
    expect(html).toContain("0 / 0 références");
    // The capacity descriptor NEVER renders a chip (the non-scalar filter).
    expect(html).not.toContain(">Références</span>");
  });
});

// ---------------------------------------------------------------------------
// Story 3.4 — the Créer prefill (Réutiliser / Utiliser comme référence):
// initialPrompt, initialModelId (drift → first active, values KEPT) and
// initialReferences (reused entries bypass the object-URL lifecycle).
// ---------------------------------------------------------------------------

describe("ParameterChips — Story 3.4 prefill pins", () => {
  it("restores the prompt, the model and the carried params from the prefill", () => {
    const html = render({
      models: [MODEL_OR, MODEL_WS],
      schemas: { [MODEL_OR.providerModelId]: IMAGE_SCHEMA, [MODEL_WS.providerModelId]: IMAGE_SCHEMA },
      initialPrompt: "un chat astronaute en pixel art",
      initialModelId: MODEL_WS.providerModelId,
      initialValues: { output_count: 3 },
    });
    // The prompt reaches the controlled textarea (React SSR renders the
    // controlled value into the element).
    expect(html).toContain("un chat astronaute en pixel art");
    // The RESTORED model is selected — not the first of the list.
    expect(html).toMatch(new RegExp(`<option[^>]*selected[^>]*>[^<]*${MODEL_WS.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    // The estimate recomputes synchronously from the RESTORED params (FR-8):
    // MODEL_WS is unpriced → the « Prix indisponible » fallback, never a crash.
    expect(html).toContain("Prix indisponible");
  });

  it("the mono estimate reflects the restored parameters before launch (FR-8)", () => {
    const html = render({
      models: [MODEL_OR],
      schemas: { [MODEL_OR.providerModelId]: IMAGE_SCHEMA },
      initialValues: { output_count: 3 },
    });
    expect(html).toMatch(/0,03\s\$/);
    expect(html).not.toMatch(/0,01\s\$/);
  });

  it("model drift (inactive/unknown restored id) falls back to the first active model and KEEPS the values", () => {
    const html = render({
      models: [MODEL_OR, MODEL_WS],
      schemas: { [MODEL_OR.providerModelId]: IMAGE_SCHEMA, [MODEL_WS.providerModelId]: IMAGE_SCHEMA },
      initialModelId: "gone/inactive-model",
      initialValues: { ratio: "4:3" },
    });
    // The first active model is selected instead.
    expect(html).toMatch(new RegExp(`<option[^>]*selected[^>]*>[^<]*${MODEL_OR.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    // The KEPT contract: the carried value is displayed and flagged — never
    // silently reset.
    expect(html).toContain("border-status-warning");
    expect(html).toContain("ratio « 4:3 » n&#x27;est pas accepté par ce modèle.");
    expect(html).toMatch(/<option[^>]*>4:3<\/option>/);
  });

  it("restores a reused reference slot: the signed thumbnail renders and « réutilisée » stands for the name", () => {
    const html = render({
      models: [MODEL_OR],
      schemas: { [MODEL_OR.providerModelId]: IMAGE_SCHEMA },
      initialReferences: {
        depart: {
          url: "https://signed/references/user-1/gen-1/depart.png",
          contentType: "image/png",
          sourceGenerationId: "gen-1",
          sourceKey: "references/user-1/gen-1/depart.png",
        },
        fin: null,
        personnage: null,
        style: null,
      },
    });
    // The display rides the signed URL — no object-URL machinery involved.
    expect(html).toContain('src="https://signed/references/user-1/gen-1/depart.png"');
    expect(html).toContain("réutilisée");
    expect(html).toContain("Remplacer");
    expect(html).toContain("1 / 4 références");
  });
});
