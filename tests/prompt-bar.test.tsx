/**
 * Story 2.4 (+2.5, +5.5) — PromptBar SSR pins (house idiom: extracted logic is
 * unit-tested in tests/reference-slots.test.ts, markup is SSR-pinned here
 * per the spec's I/O matrix): the bar as a surface band with a 1 px top
 * border, the model-driven typed slots in Départ → Fin → Personnage → Style
 * order, the empty visuals, the mono « N / {max} références » counter (the
 * surface's exact max — the 4-slot legacy default below), the 13 px 2-line
 * accent-caret textarea, and the Generate button rendered AFTER the textarea
 * (children — the UX-DR18 DOM order). Since Story 2.5 the bar is CONTROLLED
 * — the SSR pins render it through the parent's lifted state (empty initial
 * state). Since Story 5.5 the slot set is model-driven: the legacy default
 * below feeds ALL four slots at max 4, the Story 5.5 describe pins the
 * model-driven subsets (2 slots, empty set).
 */
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";

const { PromptBar } = await import("../src/components/prompt-bar");
const { MAX_REFERENCES, REFERENCE_SLOTS, NO_MODEL_SLOTS } = await import(
  "../src/core/references/slots"
);

function renderBar(): string {
  return renderToString(
    <PromptBar
      prompt=""
      onPromptChange={() => {}}
      references={{ depart: null, fin: null, personnage: null, style: null }}
      slots={REFERENCE_SLOTS}
      maxSlots={MAX_REFERENCES}
      onAssign={() => {}}
      onAccept={() => ({ assigned: true })}
    >
      <button type="button">Générer</button>
    </PromptBar>,
  );
}

describe("PromptBar SSR pins (Story 2.4)", () => {
  it("renders the surface band: 1 px top border on the surface background", () => {
    const html = renderBar();
    expect(html).toContain("border-t border-border bg-surface");
  });

  it("renders the four typed slots from core data, in pinned order", () => {
    const html = renderBar();
    let position = -1;
    for (const slot of REFERENCE_SLOTS) {
      const next = html.indexOf(`Référence ${slot.label}`);
      expect(next).toBeGreaterThan(position);
      position = next;
    }
    // Exactly four slots, each a focus target with its French label.
    expect(html.match(/Référence (Départ|Fin|Personnage|Style)/g)).toHaveLength(4);
    expect(html.match(/tabIndex="0"|tabindex="0"/g)?.length).toBe(4);
  });

  it("empty slots: dashed 1 px border + slot label + « + Ajouter »", () => {
    const html = renderBar();
    expect(html).toContain("border border-dashed border-border");
    expect(html).toContain("+ Ajouter");
    // The keyboard path: one file picker per slot, images only.
    expect(html.match(/type="file"/g)?.length).toBe(4);
    expect(html.match(/accept="image\/\*"/g)?.length).toBe(4);
    // No filled visual without a reference.
    expect(html).not.toContain("bg-raised");
  });

  it("renders the limit counter « 0 / 4 références » in mono tertiary — plain text", () => {
    const html = renderBar();
    expect(html).toContain(`0 / ${MAX_REFERENCES} références`);
    expect(html).toContain("font-mono text-xs text-text-tertiary");
  });

  it("renders the multi-line prompt: 13 px primary text, 2-line min-height, accent caret", () => {
    const html = renderBar();
    // text-sm = 13 px (locked scale), text-text primary, caret-accent cursor,
    // min-h-[3em] = two lines at the default 1.5 line-height.
    expect(html).toContain("text-sm text-text caret-accent");
    expect(html).toContain("min-h-[3em]");
    expect(html).toContain('aria-label="Prompt"');
  });

  it("the Generate button (children) renders AFTER the textarea in DOM order", () => {
    const html = renderBar();
    const textarea = html.indexOf("<textarea");
    const generate = html.indexOf(">Générer</button>");
    expect(textarea).toBeGreaterThan(-1);
    expect(generate).toBeGreaterThan(textarea);
  });
});

// ---------------------------------------------------------------------------
// Story 3.4 — the reused reference variant: display rides the per-request
// signed URL, « réutilisée » stands for the filename, replacement works like
// any slot.
// ---------------------------------------------------------------------------

describe("PromptBar reused reference slot (Story 3.4)", () => {
  function renderBarWithReuse(): string {
    return renderToString(
      <PromptBar
        prompt=""
        onPromptChange={() => {}}
        references={{
          depart: {
            url: "https://signed/references/user-1/gen-1/depart.png",
            contentType: "image/png",
            sourceGenerationId: "gen-1",
            sourceKey: "references/user-1/gen-1/depart.png",
          },
          fin: null,
          personnage: null,
          style: null,
        }}
        slots={REFERENCE_SLOTS}
        maxSlots={MAX_REFERENCES}
        onAssign={() => {}}
        onAccept={() => ({ assigned: true })}
      >
        <button type="button">Générer</button>
      </PromptBar>,
    );
  }

  it("a reused entry renders the signed thumbnail and « réutilisée » instead of a filename", () => {
    const html = renderBarWithReuse();
    // The display rides the signed URL (no object URL, no File).
    expect(html).toContain('src="https://signed/references/user-1/gen-1/depart.png"');
    // The alt carries the slot label + the « réutilisée » word (never a File
    // property access on the reused variant).
    expect(html).toContain("Référence Départ — réutilisée");
    expect(html).toContain(">réutilisée</span>");
    // The filled-slot chrome: replace affordance + counter + filled border.
    expect(html).toContain("Remplacer");
    expect(html).toContain("1 / 4 références");
    expect(html).toContain("bg-raised");
  });

  it("an empty reused-free bar keeps the Story 2.4 pins unchanged", () => {
    const html = renderBar();
    expect(html).not.toContain("réutilisée");
    expect(html).toContain("0 / 4 références");
  });
});

// ---------------------------------------------------------------------------
// Story 5.5 — the model-driven slot set: the bar renders EXACTLY the slots
// the selected model's stored surface exposes, counter at the surface's exact
// max; a capacity-less model renders NO slot (AC 3) and its count rejection
// carries the dedicated no-reference copy.
// ---------------------------------------------------------------------------

describe("PromptBar model-driven slots (Story 5.5)", () => {
  /** A 2-slot model (input_references max 2 — Départ·Fin only). */
  function renderBarWithSlots(
    slots: readonly { id: "depart" | "fin" | "personnage" | "style"; label: string }[],
    maxSlots: number,
  ): string {
    return renderToString(
      <PromptBar
        prompt=""
        onPromptChange={() => {}}
        references={{ depart: null, fin: null, personnage: null, style: null }}
        slots={slots}
        maxSlots={maxSlots}
        onAssign={() => {}}
        onAccept={() => ({ assigned: false, target: "bar", reason: "count" })}
      >
        <button type="button">Générer</button>
      </PromptBar>,
    );
  }

  it("a 2-slot model renders ONLY Départ·Fin with the mono counter at the model max", () => {
    const html = renderBarWithSlots(REFERENCE_SLOTS.slice(0, 2), 2);
    expect(html).toContain("Référence Départ");
    expect(html).toContain("Référence Fin");
    expect(html).not.toContain("Référence Personnage");
    expect(html).not.toContain("Référence Style");
    expect(html).toContain("0 / 2 références");
    expect(html.match(/type="file"/g)?.length).toBe(2);
  });

  it("a capacity-less model renders NO slot — attaching impossible in the UI (AC 3)", () => {
    const html = renderBarWithSlots(NO_MODEL_SLOTS.slots, NO_MODEL_SLOTS.max);
    expect(html).not.toContain("Référence Départ");
    expect(html).not.toContain("+ Ajouter");
    expect(html).not.toContain('type="file"');
    // The counter stays a plain mono line at the model max (0).
    expect(html).toContain("0 / 0 références");
    expect(html).toContain("font-mono text-xs text-text-tertiary");
  });
});
