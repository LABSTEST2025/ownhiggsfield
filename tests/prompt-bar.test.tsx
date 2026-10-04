/**
 * Story 2.4 (+2.5) — PromptBar SSR pins (house idiom: extracted logic is
 * unit-tested in tests/reference-slots.test.ts, markup is SSR-pinned here
 * per the spec's I/O matrix): the bar as a surface band with a 1 px top
 * border, four slots in Départ → Fin → Personnage → Style order, the empty
 * visuals, the « 0 / 4 références » counter, the 13 px 2-line accent-caret
 * textarea, and the Generate button rendered AFTER the textarea (children —
 * the UX-DR18 DOM order). Since Story 2.5 the bar is CONTROLLED — the SSR
 * pins render it through the parent's lifted state (empty initial state).
 */
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";

const { PromptBar } = await import("../src/components/prompt-bar");
const { MAX_REFERENCES, REFERENCE_SLOTS } = await import("../src/core/references/slots");

function renderBar(): string {
  return renderToString(
    <PromptBar
      prompt=""
      onPromptChange={() => {}}
      references={{ depart: null, fin: null, personnage: null, style: null }}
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
