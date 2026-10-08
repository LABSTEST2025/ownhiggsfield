// @vitest-environment happy-dom
/**
 * Story 2.5/2.6 — the designed generation grid (UX-DR7 / DESIGN.md
 * §Generation card): SSR pins of the card anatomy (state icon + French label,
 * prompt excerpt + model + format, ONE money mapping via the view, meta row
 * model + paramsSummary + mono cost + decorative ★, media on completed only,
 * Cancel on queued/running, NO aria-live/no announcement), the Story 2.6
 * additions (aria-hidden shimmer on queued/running, aria-disabled done-card
 * action chips in permanent tab order revealed on hover AND focus-within,
 * pointer-events-none scrim on outputs-bearing cards only, focusable article,
 * `generation-{id}` anchor id, key_invalid key-glyph treatment) and the
 * mounted cancel wiring (a failed action surfaced with a French role=alert,
 * promise caught).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { renderToString } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@/app/actions/generations", () => ({
  cancelGenerationAction: vi.fn(),
  relaunchGenerationAction: vi.fn(),
}));
// The cancel button refreshes the server grid through the app router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const { GenerationGrid, GenerationCard } = await import("../src/components/generation-grid");
const { GenerationCancelButton } = await import("../src/components/generation-cancel-button");
const { GenerationRelaunchButton } = await import("../src/components/generation-relaunch-button");
const { cancelGenerationAction, relaunchGenerationAction } = await import("@/app/actions/generations");
import type { GenerationView } from "../src/core/jobs/generation";

function view(overrides: Partial<GenerationView> = {}): GenerationView {
  return {
    id: "gen-1",
    status: "queued",
    stale: false,
    favorite: false,
    projectId: null,
    kind: "image",
    promptExcerpt: "un chat en pixel art",
    modelLabel: "Test Image",
    moneyLabel: "5 $",
    moneyEstimated: true,
    outputs: [],
    canCancel: true,
    errorMessage: null,
    errorCode: null,
    startedAt: null,
    paramsSummary: "Ratio 9:16",
    billed: null,
    createdAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    ...overrides,
  };
}

const PNG_OUTPUT = {
  url: "https://signed/generations/user-1/gen-1/0.png",
  contentType: "image/png",
  kind: "image" as const,
};
const MP4_OUTPUT = {
  url: "https://signed/generations/user-1/gen-1/0.mp4",
  contentType: "video/mp4",
  kind: "video" as const,
};

describe("GenerationGrid SSR pins (Story 2.5, UX-DR19)", () => {
  it("renders nothing when there is no generation to restore", () => {
    expect(renderToString(<GenerationGrid views={[]} />)).toBe("");
  });

  it.each([
    { status: "queued" as const, label: "File d'attente" },
    { status: "running" as const, label: "En cours" },
    { status: "completed" as const, label: "Terminé" },
    { status: "failed" as const, label: "Échoué" },
    { status: "cancelled" as const, label: "Annulé" },
  ])("card anatomy: $status → French state label, excerpt, model, mono money", ({ status, label }) => {
    const html = renderToString(<GenerationCard view={view({ status })} />);
    // SSR escapes apostrophes (&#x27;) — compare on the escaped form.
    expect(html).toContain(label.replace(/'/g, "&#x27;"));
    expect(html).toContain("un chat en pixel art");
    expect(html).toContain("Test Image");
    expect(html).toContain("5 $");
    // The estimate stays the displayed truth with the « estimé » chip.
    if (status === "queued" || status === "running") {
      expect(html).toContain("estimé");
    }
    // Deliberately static: no aria-live, no announcement (Story 2.6 adds none here).
    expect(html).not.toContain("aria-live");
  });

  it("media renders only when completed — <img> for images, <video controls> for video", () => {
    const running = renderToString(<GenerationCard view={view({ status: "running" })} />);
    expect(running).not.toContain("<img");
    expect(running).not.toContain("<video");

    const image = renderToString(
      <GenerationCard view={view({ status: "completed", outputs: [PNG_OUTPUT] })} />,
    );
    expect(image).toContain('src="https://signed/generations/user-1/gen-1/0.png"');
    expect(image).not.toContain("<video");

    const video = renderToString(
      <GenerationCard view={view({ status: "completed", kind: "video", outputs: [MP4_OUTPUT] })} />,
    );
    expect(video).toContain("<video");
    expect(video).toContain("controls");
  });

  it("the failed card shows the plain-French errorMessage; cancelled unbilled shows « Remboursé »", () => {
    const failed = renderToString(
      <GenerationCard
        view={view({ status: "failed", errorMessage: "La clé a été révoquée." })}
      />,
    );
    expect(failed).toContain("La clé a été révoquée.");

    const reimbursed = renderToString(
      <GenerationCard view={view({ status: "cancelled", moneyLabel: "Remboursé", moneyEstimated: false })} />,
    );
    expect(reimbursed).toContain("Remboursé");
  });

  it("Cancel renders on queued/running only", () => {
    expect(renderToString(<GenerationCard view={view()} />)).toContain("Annuler");
    expect(
      renderToString(<GenerationCard view={view({ status: "running", canCancel: true })} />),
    ).toContain("Annuler");
    expect(
      renderToString(<GenerationCard view={view({ status: "completed", canCancel: false })} />),
    ).not.toContain("Annuler");
  });
});

describe("GenerationCard Story 2.6 pins (UX-DR7, review pass 1)", () => {
  it("the card is a FOCUSABLE article with the shared core anchor id", () => {
    const html = renderToString(<GenerationCard view={view()} />);
    // §4.3 « each card is a focusable article » — tap/focus reveals actions.
    expect(html).toContain('tabindex="0"');
    // THE one anchor literal, via the core helper (no duplicated string).
    expect(html).toContain('id="generation-gen-1"');
  });

  it("queued/running render the aria-hidden shimmer (dead under reduced motion); other states do not", () => {
    for (const status of ["queued", "running"] as const) {
      const html = renderToString(<GenerationCard view={view({ status })} />);
      expect(html).toContain("animate-pulse");
      expect(html).toContain("motion-reduce:animate-none");
      expect(html).toContain('aria-hidden="true"');
      expect(html).not.toContain("<img");
    }
    const done = renderToString(<GenerationCard view={view({ status: "completed" })} />);
    expect(done).not.toContain("animate-pulse");
  });

  it("the primary model line = model + FORMAT (kindLabel); the meta row = model + paramsSummary + mono cost + ★", () => {
    const html = renderToString(<GenerationCard view={view()} />);
    // The format rides the primary model line (excerpt + model + format).
    expect(html).toContain("Test Image<!-- --> · <!-- -->image");
    const video = renderToString(<GenerationCard view={view({ kind: "video" })} />);
    expect(video).toContain("<!-- --> · <!-- -->vidéo");
    // The parameter summary renders EXACTLY ONCE — in the meta row, never
    // duplicated onto the model line.
    expect(html.match(/Ratio 9:16/g)).toHaveLength(1);
    // ONE money mapping (the view's label) in mono, favorite star decorative.
    expect(html).toContain("font-mono");
    expect(html).toContain("★");
    expect(html).toContain('aria-hidden="true"');
  });

  it("done cards WITH outputs carry the scrim action row: four aria-disabled real buttons in permanent tab order", () => {
    const html = renderToString(
      <GenerationCard view={view({ status: "completed", canCancel: false, outputs: [PNG_OUTPUT] })} />,
    );
    const labels = ["Télécharger", "Variation", "Utiliser comme référence", "Voir"];
    let cursor = 0;
    for (const label of labels) {
      expect(html).toContain(label);
      // Permanent tab order = the DOM order of the real <button>s.
      const at = html.indexOf(label);
      expect(at).toBeGreaterThan(cursor);
      cursor = at;
    }
    // aria-disabled keeps them Tab-reachable (NOT the disabled attribute —
    // that would remove them from the tab order the AC demands).
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(4);
    expect(html).not.toMatch(/\sdisabled([=> ]|$)/);
  });

  it("the hidden scrim never hit-tests (pointer-events-none until revealed) and shows on hover AND focus-within", () => {
    const html = renderToString(
      <GenerationCard view={view({ status: "completed", canCancel: false, outputs: [PNG_OUTPUT] })} />,
    );
    // Base state: invisible AND unclickable — an opacity-0 overlay would
    // otherwise block the video controls under it.
    expect(html).toContain("pointer-events-none");
    expect(html).toContain("opacity-0");
    expect(html).toContain("group-hover:pointer-events-auto");
    expect(html).toContain("group-hover:opacity-100");
    expect(html).toContain("group-focus-within:pointer-events-auto");
    expect(html).toContain("group-focus-within:opacity-100");
  });

  it("the scrim renders ONLY on cards that have outputs (all-signed-URLs-failed card stays plain)", () => {
    const noOutputs = renderToString(
      <GenerationCard view={view({ status: "completed", canCancel: false, outputs: [] })} />,
    );
    expect(noOutputs).not.toContain("Télécharger");
    expect(noOutputs).not.toContain("pointer-events-none");
  });

  it("key_invalid failures carry the key-glyph + « Clé » treatment; job failures keep the ⚠ treatment", () => {
    const key = renderToString(
      <GenerationCard
        view={view({
          status: "failed",
          canCancel: false,
          errorCode: "key_invalid",
          errorMessage: "La clé a été révoquée.",
        })}
      />,
    );
    expect(key).toContain("<svg");
    expect(key).toContain("Clé");
    expect(key).toContain("text-status-error");
    expect(key).not.toContain("⚠");

    const job = renderToString(
      <GenerationCard
        view={view({
          status: "failed",
          canCancel: false,
          errorCode: "provider_error",
          errorMessage: "Le fournisseur a refusé la génération.",
        })}
      />,
    );
    expect(job).toContain("⚠");
    expect(job).not.toContain("Clé");
  });
});

describe("GenerationCard Story 7.1 pins (UX-DR21 meta-row wrap)", () => {
  it("the gallery meta row wraps (flex-wrap) so nothing clips; the strip row stays single-line (NFR-4)", () => {
    const gallery = renderToString(
      <GenerationCard
        view={view({ status: "completed" })}
        variant="gallery"
        onToggleFavorite={vi.fn()}
        projects={[]}
        onAssignProject={vi.fn()}
        onDelete={vi.fn()}
      />,
    );
    // THE Story 7.1 wrap pin: the gallery meta row carries flex-wrap so a
    // narrow 3-column card wraps instead of clipping the cost or controls.
    expect(gallery).toContain(
      "flex min-w-0 items-center gap-2 text-xs text-text-tertiary flex-wrap",
    );
    // The Créer strip keeps the original single-line meta row — byte-identical
    // (no wrap anywhere in the strip rendering).
    const strip = renderToString(<GenerationCard view={view({ status: "completed" })} />);
    expect(strip).toContain("flex min-w-0 items-center gap-2 text-xs text-text-tertiary");
    expect(strip).not.toContain("flex-wrap");
  });
});

describe("GenerationCancelButton mounted (the cancel wiring, happy-dom)", () => {
  let host: HTMLElement;
  let root: Root | null = null;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    host.remove();
    vi.restoreAllMocks();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  function mountButton() {
    return act(async () => {
      root = createRoot(host);
      root.render(<GenerationCancelButton generationId="gen-1" />);
    });
  }

  it("a failed cancel is SURFACED with a French role=alert (promise caught)", async () => {
    vi.mocked(cancelGenerationAction).mockResolvedValue({
      ok: false,
      error: "Génération introuvable.",
    });
    await mountButton();

    await act(async () => {
      host.querySelector("button")!.click();
    });

    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Génération introuvable.");
    // The button re-enables (the promise settled — no stuck pending state).
    expect(host.querySelector("button")!.hasAttribute("disabled")).toBe(false);
  });

  it("a rejected action (network crash) degrades to the generic French line", async () => {
    vi.mocked(cancelGenerationAction).mockRejectedValue(new Error("offline"));
    await mountButton();

    await act(async () => {
      host.querySelector("button")!.click();
    });

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "L'annulation a échoué. Réessayez dans un instant.",
    );
  });

  it("the cancel action is called with the card's generation id", async () => {
    vi.mocked(cancelGenerationAction).mockResolvedValue({ ok: true, data: true });
    await mountButton();

    await act(async () => {
      host.querySelector("button")!.click();
    });

    expect(cancelGenerationAction).toHaveBeenCalledWith("gen-1");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Story 2.7 — billed flag (mono tertiary) + accent Relancer on failed AND
// cancelled cards
// ---------------------------------------------------------------------------

describe("GenerationCard Story 2.7 pins (billed truth + Relancer)", () => {
  it("a terminal card with billed null shows the pending copy and NO figure flag — rendered EXACTLY once", () => {
    const failed = renderToString(
      <GenerationCard view={view({ status: "failed", canCancel: false, billed: null, moneyLabel: "détermination du débit en cours" })} />,
    );
    expect(failed).toContain("détermination du débit en cours");
    expect(failed.split("détermination du débit en cours").length - 1).toBe(1); // dedup: money line XOR flag, never both
    expect(failed).not.toContain("non débité");
    expect(failed).toContain("font-mono");
  });

  it("failed + determined unbilled → « non débité »; cancelled + unbilled → « Remboursé »", () => {
    const failed = renderToString(
      <GenerationCard view={view({ status: "failed", canCancel: false, billed: false })} />,
    );
    expect(failed).toContain("non débité");
    const cancelled = renderToString(
      <GenerationCard view={view({ status: "cancelled", canCancel: false, billed: false })} />,
    );
    expect(cancelled).toContain("Remboursé");
    expect(cancelled.split("Remboursé").length - 1).toBe(1); // dedup: the flag never doubles the money line
  });

  it("a billed-true failed card shows NO flag — the real-cost figure is the money truth", () => {
    const billed = renderToString(
      <GenerationCard
        view={view({ status: "failed", canCancel: false, billed: true, moneyLabel: "4,20 $", moneyEstimated: false })}
      />,
    );
    expect(billed).toContain("4,20 $");
    expect(billed).not.toContain("non débité");
    expect(billed).not.toContain("détermination du débit en cours");
  });

  it("a billed-true CANCELLED card (charged mid-run cancel) shows the figure — never « Remboursé », no flag", () => {
    const billed = renderToString(
      <GenerationCard
        view={view({ status: "cancelled", canCancel: false, billed: true, moneyLabel: "0,02 $", moneyEstimated: false })}
      />,
    );
    expect(billed).toContain("0,02 $");
    expect(billed).not.toContain("Remboursé");
    expect(billed).not.toContain("détermination du débit en cours");
  });

  it("non-terminal cards carry no billed flag even with billed null", () => {
    for (const status of ["queued", "running"] as const) {
      expect(renderToString(<GenerationCard view={view({ status })} />)).not.toContain(
        "détermination du débit en cours",
      );
    }
  });

  it("Relancer renders on failed AND cancelled cards; never on queued/running/completed", () => {
    expect(renderToString(<GenerationCard view={view({ status: "failed", canCancel: false })} />)).toContain("Relancer");
    expect(renderToString(<GenerationCard view={view({ status: "cancelled", canCancel: false })} />)).toContain("Relancer");
    expect(renderToString(<GenerationCard view={view({ status: "queued", canCancel: true })} />)).not.toContain("Relancer");
    expect(renderToString(<GenerationCard view={view({ status: "running", canCancel: true })} />)).not.toContain("Relancer");
    expect(renderToString(<GenerationCard view={view({ status: "completed", canCancel: false })} />)).not.toContain("Relancer");
  });

  it("the Relancer button is a real accent button (permanent tab order — no aria-disabled)", () => {
    const html = renderToString(<GenerationCard view={view({ status: "failed", canCancel: false })} />);
    expect(html).toContain("<button");
    expect(html).toContain("bg-accent");
    expect(html).not.toContain('aria-disabled="true"');
  });
});

describe("GenerationRelaunchButton mounted (the relaunch wiring, happy-dom)", () => {
  let host: HTMLElement;
  let root: Root | null = null;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    host.remove();
    vi.restoreAllMocks();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  async function mountButton() {
    await act(async () => {
      root = createRoot(host);
      root!.render(<GenerationRelaunchButton generationId="gen-1" />);
    });
  }

  it("a success click announces « Génération relancée » (role=status) and refreshes the grid", async () => {
    vi.mocked(relaunchGenerationAction).mockResolvedValue({ ok: true, data: { id: "gen-2" } });
    await mountButton();

    await act(async () => {
      host.querySelector("button")!.click();
    });

    expect(relaunchGenerationAction).toHaveBeenCalledWith("gen-1");
    const status = host.querySelector('[role="status"]');
    expect(status?.textContent).toContain("Génération relancée");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("a French validation failure surfaces verbatim in a role=alert (never swallowed)", async () => {
    vi.mocked(relaunchGenerationAction).mockResolvedValue({
      ok: false,
      error: "Ajoutez une clé OpenRouter pour générer.",
    });
    await mountButton();

    await act(async () => {
      host.querySelector("button")!.click();
    });

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Ajoutez une clé OpenRouter pour générer.",
    );
    expect(host.querySelector("button")!.hasAttribute("disabled")).toBe(false);
  });

  it("a rejected action (network crash) degrades to the generic French line", async () => {
    vi.mocked(relaunchGenerationAction).mockRejectedValue(new Error("offline"));
    await mountButton();

    await act(async () => {
      host.querySelector("button")!.click();
    });

    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "La relance a échoué. Réessayez dans un instant.",
    );
  });
});

// ---------------------------------------------------------------------------
// Story 3.1 — gallery variant (Bibliothèque): 3-column grid, 14 px gutters,
// media capped 360 px; the default strip stays byte-identical.
// ---------------------------------------------------------------------------

describe("GenerationGrid gallery variant (Story 3.1, UX-DR3)", () => {
  it("renders the 3-column gallery grid (14 px gutters) with every card inside the semantic list", () => {
    const html = renderToString(
      <GenerationGrid
        views={[
          view(),
          view({ id: "gen-2", status: "failed", canCancel: false, billed: false }),
          view({ id: "gen-3", status: "completed", canCancel: false }),
        ]}
        variant="gallery"
      />,
    );
    // Gallery geometry: grid + collapsing columns + 14 px gutters.
    expect(html).toContain("grid list-none grid-cols-1 gap-3.5 p-0 sm:grid-cols-2 lg:grid-cols-3");
    // The semantic list (<ul> implicit role="list") wraps EVERY card.
    expect(html.match(/<li[\s>]/g)).toHaveLength(3);
    // All terminal + in-flight states render together as the same cards.
    expect(html).toContain("File d&#x27;attente");
    expect(html).toContain("Échoué");
    expect(html).toContain("Terminé");
  });

  it("gallery media carries the 360 px cap; the strip keeps max-h-64", () => {
    const completed = view({ status: "completed", canCancel: false, outputs: [PNG_OUTPUT] });
    const gallery = renderToString(<GenerationCard view={completed} variant="gallery" />);
    expect(gallery).toContain("max-h-[360px]");
    expect(gallery).not.toContain("max-h-64");

    // The default (strip) variant is unchanged — the Story 2.6 pins must hold.
    const strip = renderToString(<GenerationCard view={completed} />);
    expect(strip).toContain("max-h-64");
    expect(strip).not.toContain("max-h-[360px]");

    const stripGrid = renderToString(<GenerationGrid views={[view()]} />);
    expect(stripGrid).toContain("flex list-none flex-col gap-2 p-0");
    expect(stripGrid).not.toContain("grid-cols");
  });
});

// ---------------------------------------------------------------------------
// Story 3.2 — the gallery-only onOpenViewer wiring: « Voir » becomes a real
// button on completed cards with outputs WHEN the client host provides the
// handler; without it (Créer strip) every chip stays aria-disabled.
// ---------------------------------------------------------------------------

describe("GenerationGrid Story 3.2 pins (onOpenViewer wiring)", () => {
  const completed = view({ status: "completed", canCancel: false, outputs: [PNG_OUTPUT] });
  const onOpenViewer = vi.fn();

  it("without a handler the « Voir » chip stays aria-disabled (existing pins untouched)", () => {
    const html = renderToString(<GenerationCard view={completed} variant="gallery" />);
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(4);
  });

  it("with the gallery handler a completed card's « Voir » is a REAL button (never aria-disabled)", () => {
    const html = renderToString(
      <GenerationCard view={completed} variant="gallery" onOpenViewer={onOpenViewer} />,
    );
    // The three deferred chips stay aria-disabled; « Voir » does not.
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(3);
    expect(html).toMatch(/<button[^>]*>Voir<\/button>/);
    // The other three chips keep the deferred attribute.
    for (const label of ["Télécharger", "Variation", "Utiliser comme référence"]) {
      const chip = html.slice(Math.max(0, html.indexOf(label) - 200), html.indexOf(label));
      expect(chip).toContain('aria-disabled="true"');
    }
  });

  it("with the gallery handler a FAILED card renders no « Voir » button at all", () => {
    const failed = view({
      id: "gen-fail",
      status: "failed",
      canCancel: false,
      billed: false,
      errorCode: "provider_error",
      errorMessage: "Le fournisseur a refusé la génération.",
    });
    const html = renderToString(
      <GenerationCard view={failed} variant="gallery" onOpenViewer={onOpenViewer} />,
    );
    expect(html).not.toContain("Voir");
    expect(html).not.toContain("pointer-events-none");
  });

  it("the strip branch never forwards the handler — the Créer chips stay byte-identical", () => {
    const html = renderToString(
      <GenerationGrid views={[completed]} variant="gallery" onOpenViewer={onOpenViewer} />,
    );
    expect(html).toMatch(/<button[^>]*>Voir<\/button>/);

    const strip = renderToString(
      <GenerationGrid views={[completed]} onOpenViewer={onOpenViewer} />,
    );
    // Even with a handler passed, the strip branch ignores it (gallery-only).
    expect(strip).toMatch(/aria-disabled="true"[^>]*>Voir</);
  });
});

// ---------------------------------------------------------------------------
// Story 3.3 — the gallery-only onDownload wiring: « Télécharger » becomes a
// real button on completed cards with outputs WHEN the client host provides
// the handler; without it (Créer strip) it stays the aria-disabled deferred
// control, byte-identical (Story 2.6 pins).
// ---------------------------------------------------------------------------

describe("GenerationGrid Story 3.3 pins (onDownload wiring)", () => {
  const completed = view({ status: "completed", canCancel: false, outputs: [PNG_OUTPUT] });
  const onDownload = vi.fn();

  it("with the gallery handler « Télécharger » is a REAL button; the three other chips stay aria-disabled", () => {
    const html = renderToString(
      <GenerationCard view={completed} variant="gallery" onDownload={onDownload} />,
    );
    // « Voir » stays deferred (no onOpenViewer here) — only « Télécharger »
    // goes live with its handler.
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(3);
    expect(html).toMatch(/<button[^>]*>Télécharger<\/button>/);
    for (const label of ["Variation", "Utiliser comme référence", "Voir"]) {
      const chip = html.slice(Math.max(0, html.indexOf(label) - 200), html.indexOf(label));
      expect(chip).toContain('aria-disabled="true"');
    }
  });

  it("without a handler the « Télécharger » chip stays aria-disabled (Story 2.6 pins untouched)", () => {
    const html = renderToString(<GenerationCard view={completed} variant="gallery" />);
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(4);
    // The chip exists but carries the deferred attribute (no real button).
    expect(html).toMatch(/aria-disabled="true"[^>]*>Télécharger</);
  });

  it("the strip branch never forwards the handler — the Créer chip stays aria-disabled", () => {
    const html = renderToString(
      <GenerationGrid views={[completed]} variant="gallery" onDownload={onDownload} />,
    );
    expect(html).toMatch(/<button[^>]*>Télécharger<\/button>/);

    const strip = renderToString(
      <GenerationGrid views={[completed]} onDownload={onDownload} />,
    );
    // Even with a handler passed, the strip branch ignores it (gallery-only).
    expect(strip).toMatch(/aria-disabled="true"[^>]*>Télécharger</);
  });
});

// ---------------------------------------------------------------------------
// Story 3.4 — the remaining deferred chips go live, gallery-only:
// « Variation » (onVary) and « Utiliser comme référence » (onUseAsReference,
// gated on the FIRST image output). The strip stays byte-identical.
// ---------------------------------------------------------------------------

describe("GenerationGrid Story 3.4 pins (onVary / onUseAsReference wiring)", () => {
  const completed = view({ status: "completed", canCancel: false, outputs: [PNG_OUTPUT] });
  const onVary = vi.fn();
  const onUseAsReference = vi.fn();

  it("without handlers both chips stay aria-disabled (Story 2.6 pins untouched)", () => {
    const html = renderToString(<GenerationCard view={completed} variant="gallery" />);
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(4);
  });

  it("with onVary « Variation » is a REAL button; the three other chips stay deferred", () => {
    const html = renderToString(
      <GenerationCard view={completed} variant="gallery" onVary={onVary} />,
    );
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(3);
    expect(html).toMatch(/<button[^>]*>Variation<\/button>/);
    for (const label of ["Télécharger", "Utiliser comme référence", "Voir"]) {
      const chip = html.slice(Math.max(0, html.indexOf(label) - 200), html.indexOf(label));
      expect(chip).toContain('aria-disabled="true"');
    }
  });

  it("with onUseAsReference and an IMAGE first output « Utiliser comme référence » is a REAL button", () => {
    const html = renderToString(
      <GenerationCard view={completed} variant="gallery" onUseAsReference={onUseAsReference} />,
    );
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(3);
    expect(html).toMatch(/<button[^>]*>Utiliser comme référence<\/button>/);
  });

  it("a VIDEO-ONLY card keeps « Utiliser comme référence » aria-disabled (UX-DR8 slots accept images only)", () => {
    const videoOnly = view({
      status: "completed",
      canCancel: false,
      kind: "video",
      outputs: [MP4_OUTPUT],
    });
    const html = renderToString(
      <GenerationCard view={videoOnly} variant="gallery" onUseAsReference={onUseAsReference} onVary={onVary} />,
    );
    // « Variation » is real, « Utiliser comme référence » stays deferred.
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(3);
    expect(html).toMatch(/<button[^>]*>Variation<\/button>/);
    expect(html).toMatch(/aria-disabled="true"[^>]*>Utiliser comme référence</);
  });

  it("a MIXED (video-first) card keeps « Utiliser comme référence » REAL — the FIRST image output targets", () => {
    const mixed = view({
      status: "completed",
      canCancel: false,
      kind: "video",
      outputs: [MP4_OUTPUT, PNG_OUTPUT],
    });
    const html = renderToString(
      <GenerationCard view={mixed} variant="gallery" onUseAsReference={onUseAsReference} onVary={onVary} />,
    );
    // The image output exists — the reference chip is live despite the
    // leading video.
    expect(html).toMatch(/<button[^>]*>Utiliser comme référence<\/button>/);
    expect(html).toMatch(/<button[^>]*>Variation<\/button>/);
  });

  it("with BOTH handlers both chips go real together (image first output)", () => {
    const html = renderToString(
      <GenerationCard
        view={completed}
        variant="gallery"
        onVary={onVary}
        onUseAsReference={onUseAsReference}
      />,
    );
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(2);
    expect(html).toMatch(/<button[^>]*>Variation<\/button>/);
    expect(html).toMatch(/<button[^>]*>Utiliser comme référence<\/button>/);
  });

  it("the strip branch never forwards the handlers — the Créer chips stay aria-disabled", () => {
    const html = renderToString(
      <GenerationGrid
        views={[completed]}
        variant="gallery"
        onVary={onVary}
        onUseAsReference={onUseAsReference}
      />,
    );
    expect(html).toMatch(/<button[^>]*>Variation<\/button>/);
    expect(html).toMatch(/<button[^>]*>Utiliser comme référence<\/button>/);

    const strip = renderToString(
      <GenerationGrid views={[completed]} onVary={onVary} onUseAsReference={onUseAsReference} />,
    );
    // Even with handlers passed, the strip branch ignores them (gallery-only).
    expect(strip).toMatch(/aria-disabled="true"[^>]*>Variation</);
    expect(strip).toMatch(/aria-disabled="true"[^>]*>Utiliser comme référence</);
  });
});

describe("GenerationGrid Story 3.5 pins (onToggleFavorite wiring)", () => {
  const onToggleFavorite = vi.fn();

  it("with the handler the meta-row ★ is a REAL toggle: aria-pressed + ★/☆ glyph + sr-only French label", () => {
    const notFavorite = renderToString(
      <GenerationCard view={view()} onToggleFavorite={onToggleFavorite} />,
    );
    expect(notFavorite).toMatch(/<button type="button" aria-pressed="false"[^>]*>/);
    expect(notFavorite).toContain("☆");
    expect(notFavorite).toContain("Ajouter aux favoris");

    const favorite = renderToString(
      <GenerationCard view={view({ favorite: true })} onToggleFavorite={onToggleFavorite} />,
    );
    expect(favorite).toMatch(/<button type="button" aria-pressed="true"[^>]*>/);
    expect(favorite).toContain("★");
    expect(favorite).toContain("Retirer des favoris");
  });

  it("that card's toggle renders disabled while ITS toggle is pending (host-owned ids)", () => {
    const pending = renderToString(
      <GenerationCard
        view={view()}
        onToggleFavorite={onToggleFavorite}
        favoritePendingIds={new Set(["gen-1"])}
      />,
    );
    expect(pending).toMatch(/<button type="button" aria-pressed="false"[^>]*disabled[^>]*>/);
    const other = renderToString(
      <GenerationCard
        view={view({ id: "gen-2" })}
        onToggleFavorite={onToggleFavorite}
        favoritePendingIds={new Set(["gen-1"])}
      />,
    );
    // The OTHER card's toggle stays enabled — pending is per-card.
    expect(other).not.toMatch(/aria-pressed="false" disabled/);
  });

  it("without the handler the decorative aria-hidden ★ span stays byte-identical — never a toggle", () => {
    const html = renderToString(<GenerationCard view={view()} />);
    expect(html).toMatch(/<span aria-hidden="true" class="shrink-0">★<\/span>/);
    expect(html).not.toContain("aria-pressed");
    expect(html).not.toContain("Ajouter aux favoris");
  });

  it("the strip branch ignores the handler — the Créer meta row keeps the decorative span", () => {
    const html = renderToString(
      <GenerationGrid views={[view()]} onToggleFavorite={onToggleFavorite} />,
    );
    expect(html).toMatch(/<span aria-hidden="true" class="shrink-0">★<\/span>/);
    expect(html).not.toContain("aria-pressed");

    const gallery = renderToString(
      <GenerationGrid views={[view()]} variant="gallery" onToggleFavorite={onToggleFavorite} />,
    );
    expect(gallery).toMatch(/<button type="button" aria-pressed="false"/);
  });
});

describe("GenerationCard favorite toggle mounted (Story 3.5)", () => {
  let host: HTMLElement;
  let root: Root | null = null;
  const onToggleFavorite = vi.fn();

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    host.remove();
    onToggleFavorite.mockClear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("a ★ click calls the handler EXACTLY ONCE with the card's view", async () => {
    await act(async () => {
      root = createRoot(host);
      root!.render(
        <GenerationCard view={view({ favorite: false })} onToggleFavorite={onToggleFavorite} />,
      );
    });

    const toggle = [...host.querySelectorAll("button")].find((button) =>
      button.textContent!.includes("Ajouter aux favoris"),
    )!;
    expect(toggle).toBeDefined();
    await act(async () => {
      toggle.click();
    });

    expect(onToggleFavorite).toHaveBeenCalledTimes(1);
    expect(onToggleFavorite).toHaveBeenCalledWith(expect.objectContaining({ id: "gen-1" }));
  });
});

// ---------------------------------------------------------------------------
// Story 3.6 — the gallery-only project assignment select (deferred-control)
// ---------------------------------------------------------------------------

const PROJECTS = [
  { id: "proj-1", name: "Série TikTok printemps" },
  { id: "proj-2", name: "Alpha clips" },
];

describe("GenerationGrid Story 3.6 pins (project assignment select)", () => {
  it("renders NOTHING assignment-related without the handler/projects — the strip stays byte-identical", () => {
    const html = renderToString(<GenerationCard view={view()} />);
    expect(html).not.toContain("Projet");
    expect(html).not.toContain("Sans projet");
    expect(html).not.toContain("<select");

    const withProjectsOnly = renderToString(
      <GenerationCard view={view()} projects={PROJECTS} />,
    );
    expect(withProjectsOnly).not.toContain("Sans projet");

    const withHandlerOnly = renderToString(
      <GenerationCard
        view={view()}
        projects={PROJECTS}
        onAssignProject={undefined}
      />,
    );
    expect(withHandlerOnly).not.toContain("Sans projet");
  });

  it("with the handler AND projects the meta row renders the compact « Projet » select", () => {
    const unassigned = renderToString(
      <GenerationCard
        view={view({ projectId: null })}
        projects={PROJECTS}
        onAssignProject={vi.fn()}
      />,
    );
    expect(unassigned).toContain('aria-label="Projet"');
    expect(unassigned).toMatch(/<option value=""[^>]*>Sans projet<\/option>/);
    expect(unassigned).toContain("Série TikTok printemps");
    expect(unassigned).toContain("Alpha clips");
    // The select's value IS the row's projectId — « Sans projet » selected.
    expect(unassigned).toMatch(/<option value=""[^>]*selected/);

    const assigned = renderToString(
      <GenerationCard
        view={view({ projectId: "proj-2" })}
        projects={PROJECTS}
        onAssignProject={vi.fn()}
      />,
    );
    expect(assigned).toMatch(/<option value="proj-2"[^>]*selected/);
    expect(assigned).not.toMatch(/<option value=""[^>]*selected/);
  });

  it("that card's select renders disabled while ITS assignment is pending (host-owned ids)", () => {
    const pending = renderToString(
      <GenerationCard
        view={view()}
        projects={PROJECTS}
        onAssignProject={vi.fn()}
        assignmentPendingIds={new Set(["gen-1"])}
      />,
    );
    expect(pending).toMatch(/<select[^>]*aria-label="Projet"[^>]*disabled/);

    const other = renderToString(
      <GenerationCard
        view={view({ id: "gen-2" })}
        projects={PROJECTS}
        onAssignProject={vi.fn()}
        assignmentPendingIds={new Set(["gen-1"])}
      />,
    );
    expect(other).not.toMatch(/<select[^>]*aria-label="Projet"[^>]*disabled/);
  });

  it("the strip branch ignores the props — the Créer cards never render a select", () => {
    const html = renderToString(
      <GenerationGrid
        views={[view()]}
        projects={PROJECTS}
        onAssignProject={vi.fn()}
        assignmentPendingIds={new Set()}
      />,
    );
    expect(html).not.toContain("Sans projet");
    expect(html).not.toContain('aria-label="Projet"');
  });
});

describe("GenerationCard assignment select mounted (Story 3.6)", () => {
  let host: HTMLElement;
  let root: Root | null = null;
  const onAssignProject = vi.fn();

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    host.remove();
    onAssignProject.mockClear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  async function mount(overrides: Partial<GenerationView> = {}) {
    await act(async () => {
      root = createRoot(host);
      root!.render(
        <GenerationCard view={view(overrides)} projects={PROJECTS} onAssignProject={onAssignProject} />,
      );
    });
  }

  function selectProject(value: string) {
    const select = host.querySelector('select[aria-label="Projet"]') as HTMLSelectElement;
    if (!(select instanceof HTMLSelectElement)) throw new Error("select not found");
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
    act(() => {
      setter.call(select, value);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  it("choosing a project calls the handler EXACTLY ONCE with (view, projectId)", async () => {
    await mount({ projectId: null });

    selectProject("proj-2");

    expect(onAssignProject).toHaveBeenCalledTimes(1);
    expect(onAssignProject).toHaveBeenCalledWith(expect.objectContaining({ id: "gen-1" }), "proj-2");
  });

  it("choosing « Sans projet » DETACHES — the handler receives null", async () => {
    await mount({ projectId: "proj-2" });

    selectProject("");

    expect(onAssignProject).toHaveBeenCalledTimes(1);
    expect(onAssignProject).toHaveBeenCalledWith(expect.objectContaining({ id: "gen-1" }), null);
  });
});

// ---------------------------------------------------------------------------
// Story 3.7 — the gallery-only « Supprimer » chip (terminal cards, deferred
// control: without the handler NOTHING renders)
// ---------------------------------------------------------------------------

describe("GenerationGrid Story 3.7 pins (deletion chip)", () => {
  const onDelete = vi.fn();

  beforeEach(() => {
    onDelete.mockClear();
  });

  it("a TERMINAL card with the handler renders the compact real « Supprimer » chip in the meta row", () => {
    const completed = renderToString(
      <GenerationCard view={view({ status: "completed" })} onDelete={onDelete} />,
    );
    expect(completed).toContain("Supprimer");
    // A real button — never aria-disabled, never hover-only (UX-DR17).
    expect(completed).toMatch(/<button type="button"[^>]*>Supprimer<\/button>/);

    const failed = renderToString(
      <GenerationCard view={view({ status: "failed" })} onDelete={onDelete} />,
    );
    expect(failed).toContain("Supprimer");

    const cancelled = renderToString(
      <GenerationCard view={view({ status: "cancelled" })} onDelete={onDelete} />,
    );
    expect(cancelled).toContain("Supprimer");
  });

  it.each(["queued", "running"] as const)(
    "a %s card renders NO chip — the job lifecycle's own « Annuler » stays unambiguous",
    (status) => {
      const html = renderToString(
        <GenerationCard view={view({ status })} onDelete={onDelete} />,
      );
      expect(html).not.toContain("Supprimer");
    },
  );

  it("without the handler NOTHING deletion-related renders — the strip stays byte-identical", () => {
    const terminal = renderToString(<GenerationCard view={view({ status: "completed" })} />);
    expect(terminal).not.toContain("Supprimer");

    // The strip branch ignores the handler even when passed (Créer never
    // receives it, but the pin holds).
    const strip = renderToString(
      <GenerationGrid views={[view({ status: "completed" })]} onDelete={onDelete} />,
    );
    expect(strip).not.toContain("Supprimer");
  });
});

describe("GenerationCard deletion chip mounted (Story 3.7)", () => {
  let host: HTMLElement;
  let root: Root | null = null;
  const onDelete = vi.fn();

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    host.remove();
    onDelete.mockClear();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("a « Supprimer » click calls the handler EXACTLY ONCE with the card's view", async () => {
    await act(async () => {
      root = createRoot(host);
      root!.render(
        <GenerationCard view={view({ status: "completed" })} onDelete={onDelete} />,
      );
    });

    const supprimer = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Supprimer",
    )!;
    expect(supprimer).toBeDefined();
    expect(supprimer.getAttribute("aria-disabled")).toBeNull();
    await act(async () => {
      supprimer.click();
    });

    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: "gen-1" }));
  });
});
