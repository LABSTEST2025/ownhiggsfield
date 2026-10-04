// @vitest-environment happy-dom
/**
 * Story 2.6 — the job strip (UX-DR6/§4.9): SSR pins of the row anatomy
 * (spinner ring / queue bars + « En cours · N s » / « File d'attente » +
 * SPACED « type · model » + mono cost + tertiary « Annuler », the STATE-AWARE
 * overflow counter, NO aria-live — the strip is a status echo, not a live
 * region), the running-first/queued-tail ordering with the
 * JOB_STRIP_MAX_ROWS cap, and the mounted navigate-to-card behavior (smooth
 * scroll + brief accent-ring highlight driven by ONE timer, auto scroll
 * under reduced motion) plus the no-scroll pin on « Annuler ».
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { renderToString } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@/app/actions/generations", () => ({
  cancelGenerationAction: vi.fn(),
}));
// The strip's « Annuler » reuses the cancel button, which refreshes the server
// grid through the app router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const { JobStrip, stripRows, overflowLabel } = await import("../src/components/job-strip");
const { cancelGenerationAction } = await import("@/app/actions/generations");
import type { GenerationView } from "../src/core/jobs/generation";

/** SSR interleaves {<!-- -->} comment markers and escapes apostrophes. */
function textOf(html: string): string {
  return html.replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");
}

function view(overrides: Partial<GenerationView> = {}): GenerationView {
  return {
    id: "gen-1",
    status: "running",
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
    startedAt: new Date(Date.now() - 42_000).toISOString(),
    paramsSummary: "Ratio 9:16",
    billed: null,
    createdAt: new Date(Date.now() - 60_000).toISOString(),
    ...overrides,
  };
}

describe("JobStrip SSR pins (Story 2.6, UX-DR6)", () => {
  it("no active job → no band at all", () => {
    expect(renderToString(<JobStrip views={[view({ status: "completed", canCancel: false })]} />)).toBe("");
    expect(renderToString(<JobStrip views={[]} />)).toBe("");
  });

  it("row anatomy: spinner ring + « En cours · 42 s » + SPACED « image · Test Image » + mono cost + « Annuler »", () => {
    const text = textOf(renderToString(<JobStrip views={[view()]} />));
    expect(text).toContain("En cours · 42 s");
    // Spaced « type · model » — the accessible name is structured, never the
    // unspaced « image·Modèle » run-together.
    expect(text).toContain("image · Test Image");
    expect(text).not.toContain("image·Test Image");
    expect(text).toContain("5 $");
    expect(text).toContain("Annuler");
    expect(text).toContain("animate-spin");
    // Font-mono on the cost, one money mapping (the view's label, verbatim).
    expect(text).toContain("font-mono");
  });

  it("queued row: « File d'attente » + the two 3×10 px tertiary bars, no spinner", () => {
    const text = textOf(renderToString(<JobStrip views={[view({ status: "queued", startedAt: null })]} />));
    expect(text).toContain("File d'attente");
    expect(text).not.toContain("animate-spin");
  });

  it("strip rows capped at JOB_STRIP_MAX_ROWS; a hidden QUEUED tail renders « +N en file d'attente »", () => {
    const views = [
      view({ id: "gen-1", modelLabel: "Modèle 1" }),
      view({ id: "gen-2", modelLabel: "Modèle 2" }),
      view({ id: "gen-3", modelLabel: "Modèle 3" }),
      view({ id: "gen-4", modelLabel: "Modèle 4", status: "queued", startedAt: null }),
    ];
    const text = textOf(renderToString(<JobStrip views={views} />));
    // Exactly three visible rows; the tail (always queued) hides and counts.
    for (const label of ["Modèle 1", "Modèle 2", "Modèle 3"]) {
      expect(text).toContain(label);
    }
    expect(text).not.toContain("Modèle 4");
    expect(text).toContain("+1 en file d'attente");
  });

  it("the overflow counter is STATE-AWARE: hidden RUNNING rows are « +N autres tâches » (singular « +1 autre tâche »), never a false queue claim", () => {
    // A running burst can overflow the cap on its own (localConcurrency: 10
    // hides nothing, but a cap of 3 against 5 running rows does).
    const hidden = [
      view({ id: "gen-4" }),
      view({ id: "gen-5" }),
    ];
    expect(overflowLabel(hidden)).toBe("+2 autres tâches");
    // Singular French for a single hidden RUNNING row — never « +1 autres ».
    expect(overflowLabel([view({ id: "gen-4" })])).toBe("+1 autre tâche");
    expect(overflowLabel([view({ id: "gen-4", status: "queued", startedAt: null })])).toBe(
      "+1 en file d'attente",
    );
    const views = [
      view({ id: "gen-1", modelLabel: "Modèle 1" }),
      view({ id: "gen-2", modelLabel: "Modèle 2" }),
      view({ id: "gen-3", modelLabel: "Modèle 3" }),
      view({ id: "gen-4", modelLabel: "Modèle 4" }),
      view({ id: "gen-5", modelLabel: "Modèle 5" }),
    ];
    const text = textOf(renderToString(<JobStrip views={views} />));
    expect(text).not.toContain("en file d'attente");
    expect(text).toContain("+2 autres tâches");
  });

  it("running rows order first (elapsed order), then queued; terminal rows never show", () => {
    const views = [
      view({ id: "gen-queued", status: "queued", startedAt: null }),
      view({ id: "gen-running-old", startedAt: new Date(Date.now() - 90_000).toISOString() }),
      view({ id: "gen-running-new", startedAt: new Date(Date.now() - 10_000).toISOString() }),
      view({ id: "gen-done", status: "completed", canCancel: false }),
    ];
    expect(stripRows(views).map((v) => v.id)).toEqual(["gen-running-old", "gen-running-new", "gen-queued"]);
  });

  it("the strip is NOT a live region — no aria-live, no role=status/alert announcement", () => {
    const html = renderToString(<JobStrip views={[view(), view({ status: "queued", startedAt: null })]} />);
    expect(html).not.toContain("aria-live");
  });

  it("« Annuler » is a STRUCTURAL SIBLING of the row button (no stopPropagation wrapper)", () => {
    const html = renderToString(<JobStrip views={[view()]} />);
    // The cancel button sits OUTSIDE the row <button> element — its clicks
    // never bubble into the row's navigate-to-card handler.
    const rowButtonEnd = html.indexOf("</button>");
    const cancelStart = html.indexOf("Annuler");
    expect(rowButtonEnd).toBeGreaterThan(-1);
    expect(cancelStart).toBeGreaterThan(rowButtonEnd);
  });
});

describe("JobStrip mounted — navigate to card (happy-dom)", () => {
  let host: HTMLElement;
  let root: Root | null = null;
  let card: HTMLElement;
  const scrollIntoView = vi.fn();

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    scrollIntoView.mockClear();
    vi.mocked(cancelGenerationAction).mockResolvedValue({ ok: true, data: true });
    // Element.scrollIntoView is not implemented in happy-dom — pin the call.
    Element.prototype.scrollIntoView = scrollIntoView;
    host = document.createElement("div");
    document.body.appendChild(host);
    card = document.createElement("article");
    card.id = "generation-gen-1";
    document.body.appendChild(card);
  });

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    host.remove();
    card.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  async function mountStrip() {
    await act(async () => {
      root = createRoot(host);
      root.render(<JobStrip views={[view()]} />);
    });
  }

  it("clicking a row scrolls to the card and highlights it for CARD_HIGHLIGHT_MS", async () => {
    await mountStrip();

    await act(async () => {
      host.querySelector("button")!.click();
    });

    expect(scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: "smooth", block: "center" }),
    );
    expect(card.classList.contains("generation-card-highlight")).toBe(true);

    // The accent ring is auto-removed after CARD_HIGHLIGHT_MS.
    await act(async () => {
      vi.advanceTimersByTime(1_600);
    });
    expect(card.classList.contains("generation-card-highlight")).toBe(false);
  });

  it("a re-click RESCHEDULES the single timer (no stale removal, no timer accumulation)", async () => {
    await mountStrip();
    const rowButton = host.querySelector("button")!;

    await act(async () => {
      rowButton.click();
    });
    // Halfway through the first highlight window, re-click: the prior timer
    // must be CLEARED, not stacked — the ring survives past the first window.
    await act(async () => {
      vi.advanceTimersByTime(800);
      rowButton.click();
    });
    expect(card.classList.contains("generation-card-highlight")).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(800); // first window elapsed — ring must stay
    });
    expect(card.classList.contains("generation-card-highlight")).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(800); // second window elapsed — ring goes
    });
    expect(card.classList.contains("generation-card-highlight")).toBe(false);
  });

  it("navigating to a DIFFERENT card within the window removes the PRIOR card's ring at once", async () => {
    const cardB = document.createElement("article");
    cardB.id = "generation-gen-2";
    document.body.appendChild(cardB);
    try {
      await act(async () => {
        root = createRoot(host);
        root.render(<JobStrip views={[view({ id: "gen-1" }), view({ id: "gen-2" })]} />);
      });

      // One row button per row, interleaved with the « Annuler » buttons.
      const rowButtons = [...host.querySelectorAll("button")].filter(
        (button) => button.textContent !== "Annuler",
      );
      expect(rowButtons).toHaveLength(2);

      await act(async () => {
        rowButtons[0]!.click(); // row A → card A highlighted
      });
      expect(card.classList.contains("generation-card-highlight")).toBe(true);

      await act(async () => {
        rowButtons[1]!.click(); // row B within the 1.6 s window
      });
      // Card A's ring is GONE immediately — no stuck ring until reload.
      expect(card.classList.contains("generation-card-highlight")).toBe(false);
      expect(cardB.classList.contains("generation-card-highlight")).toBe(true);

      // B's own ring still resolves on schedule.
      await act(async () => {
        vi.advanceTimersByTime(1_600);
      });
      expect(cardB.classList.contains("generation-card-highlight")).toBe(false);
    } finally {
      cardB.remove();
    }
  });

  it("a row click honors prefers-reduced-motion (auto scroll, no smooth)", async () => {
    const matchMedia = vi.fn(() => ({ matches: true, addListener: vi.fn(), removeListener: vi.fn() }));
    (window as unknown as { matchMedia: typeof matchMedia }).matchMedia = matchMedia;
    await mountStrip();

    await act(async () => {
      host.querySelector("button")!.click();
    });

    expect(scrollIntoView).toHaveBeenCalledWith(
      expect.objectContaining({ behavior: "auto", block: "center" }),
    );
  });

  it("clicking « Annuler » does NOT scroll or highlight — it is a structural sibling, not a row click", async () => {
    await mountStrip();
    // Two buttons per row: the row button first, then « Annuler ».
    const buttons = host.querySelectorAll("button");
    expect(buttons).toHaveLength(2);

    await act(async () => {
      buttons[buttons.length - 1]!.click();
    });

    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(card.classList.contains("generation-card-highlight")).toBe(false);
    expect(cancelGenerationAction).toHaveBeenCalledWith("gen-1");
  });
});
