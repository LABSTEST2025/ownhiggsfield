// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"disableIframePageLoading":true}}
/**
 * Story 3.2 — the fullscreen dossier viewer (UX-DR10/UX-DR11), mounted in the
 * house idiom (createRoot + act, fetch-mocked): opening a completed card's
 * real « Voir » button opens the overlay and moves focus into it, the detail
 * is fetched EXACTLY ONCE per open (AD-9 fetch-on-open), the four outline
 * actions are Tab-reachable aria-disabled in the pinned order (Réutiliser les
 * paramètres · Variation · Télécharger · Utiliser comme référence), the panel
 * renders in the media → actions → parameters order with the full prompt,
 * mono seed, labeled parameters, slot-labeled references and the cost block,
 * video keeps native controls and never autoplays, and Escape closes while
 * focus returns to the originating card anchor. A detail-fetch failure shows
 * the plain-French inline error while the media stays visible and the viewer
 * stays closable.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@/app/actions/generations", () => ({
  cancelGenerationAction: vi.fn(),
  relaunchGenerationAction: vi.fn(),
  varyGenerationAction: vi.fn(),
  toggleGenerationFavoriteAction: vi.fn(),
  assignGenerationProjectAction: vi.fn(),
  deleteGenerationAction: vi.fn(),
}));
// Story 3.4: the navigations/assertions need the router's push/refresh spies —
// the factory stashes them on globalThis (hoisting-safe, one instance).
vi.mock("next/navigation", () => {
  const routerMocks = { refresh: vi.fn(), push: vi.fn() };
  (globalThis as { __routerMocks?: unknown }).__routerMocks = routerMocks;
  return { useRouter: () => routerMocks };
});

function routerMocks(): { refresh: ReturnType<typeof vi.fn>; push: ReturnType<typeof vi.fn> } {
  return (globalThis as { __routerMocks?: { refresh: ReturnType<typeof vi.fn>; push: ReturnType<typeof vi.fn> } })
    .__routerMocks!;
}

const { GenerationGallery, DOWNLOAD_STAGGER_MS } = await import(
  "../src/components/generation-viewer",
);
const { varyGenerationAction } = await import("@/app/actions/generations");
const { toggleGenerationFavoriteAction } = await import("@/app/actions/generations");
const { assignGenerationProjectAction } = await import("@/app/actions/generations");
import type { GenerationDetailView, GenerationView } from "../src/core/jobs/generation";
import { microUsd } from "../src/core/shared/micro-usd";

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

function view(overrides: Partial<GenerationView> = {}): GenerationView {
  return {
    id: "gen-1",
    status: "completed",
    stale: false,
    favorite: false,
    projectId: null,
    kind: "image",
    promptExcerpt: "un chat astronaute…",
    modelLabel: "Test Image",
    moneyLabel: "4,20 $",
    moneyEstimated: false,
    outputs: [PNG_OUTPUT],
    canCancel: false,
    errorMessage: null,
    errorCode: null,
    startedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    paramsSummary: "Ratio 1:1",
    billed: true,
    createdAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    ...overrides,
  };
}

function detail(overrides: Partial<GenerationDetailView> = {}): GenerationDetailView {
  return {
    id: "gen-1",
    status: "completed",
    projectId: null,
    kind: "image",
    prompt: "un chat astronaute en pixel art, casque reflétant la terre, très détaillé",
    modelLabel: "Test Image",
    seed: null,
    parameters: [{ label: "Ratio", value: "1:1" }],
    references: [{ url: "https://signed/references/user-1/gen-1/depart.png", contentType: "image/png", slotLabel: "Départ" }],
    outputs: [PNG_OUTPUT],
    moneyLabel: "4,20 $",
    moneyEstimated: false,
    realCost: microUsd(4_200_000),
    durationLabel: "42 s",
    ...overrides,
  };
}

describe("GenerationViewer mounted (Story 3.2, UX-DR10/DR11)", () => {
  let host: HTMLElement;
  let root: Root | null = null;
  const fetchMock = vi.fn();

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => detail(),
    });
    vi.stubGlobal("fetch", fetchMock);
    // Download iframes persist across tests (reaped after their TTL) — start
    // each test from a clean frame list.
    document.querySelectorAll("iframe").forEach((frame) => frame.remove());
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    host.remove();
    vi.unstubAllGlobals();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  async function mountGallery(views: GenerationView[]) {
    await act(async () => {
      root = createRoot(host);
      root.render(<GenerationGallery views={views} />);
    });
  }

  async function openViewer() {
    await act(async () => {
      const voir = [...host.querySelectorAll("button")].find(
        (button) => button.textContent === "Voir",
      );
      voir!.click();
    });
    // Flush the fetch promise chain into the rendered state.
    await act(async () => {});
  }

  async function pressEscape() {
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
  }

  it("« Voir » opens the overlay, fetches the detail EXACTLY ONCE and moves focus into it", async () => {
    await mountGallery([view()]);
    expect(host.querySelector('[role="dialog"]')).toBeNull();

    await openViewer();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/generations/gen-1");
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    // UX-DR11: focus moved to the media/actions container.
    expect(document.activeElement).toBe(dialog);
    // The dossier renders: full prompt (never the card excerpt), model, cost.
    expect(dialog.textContent).toContain(detail().prompt);
    expect(dialog.textContent).not.toContain("un chat astronaute…");
    expect(dialog.textContent).toContain("Test Image");
    expect(dialog.textContent).toContain("Coût réel");
    expect(dialog.textContent).toContain("4,20 $");
    expect(dialog.textContent).toContain("42 s");
    expect(dialog.textContent).toContain("Échap pour fermer");
  });

  it("the outline actions are ALL real on an image card in the pinned order (Story 3.4 closes the deferral)", async () => {
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    // « Fermer » is the pointer close affordance, NOT one of the four outline
    // actions — on an image card NO action stays aria-disabled anymore.
    const deferred = [...dialog.querySelectorAll("button")].filter(
      (button) => button.getAttribute("aria-disabled") === "true",
    );
    expect(deferred).toEqual([]);
    // The four outline actions render in the pinned order, all real buttons —
    // the DOM order itself is asserted (each label strictly after the last).
    const labels = [
      "Réutiliser les paramètres",
      "Variation",
      "Télécharger",
      "Utiliser comme référence",
    ];
    const allButtons = [...dialog.querySelectorAll("button")];
    let cursor = -1;
    for (const label of labels) {
      const button = allButtons.find((candidate) => candidate.textContent === label)!;
      expect(button).toBeDefined();
      expect(button.getAttribute("aria-disabled")).toBeNull();
      expect(button.hasAttribute("disabled")).toBe(false);
      const index = allButtons.indexOf(button);
      expect(index).toBeGreaterThan(cursor);
      cursor = index;
    }
  });

  it("a video-only card keeps « Utiliser comme référence » aria-disabled in the viewer", async () => {
    await mountGallery([view({ kind: "video", outputs: [MP4_OUTPUT] })]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    const utiliser = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Utiliser comme référence",
    )!;
    expect(utiliser.getAttribute("aria-disabled")).toBe("true");
    // The other three actions stay real.
    for (const label of ["Réutiliser les paramètres", "Variation", "Télécharger"]) {
      const button = [...dialog.querySelectorAll("button")].find(
        (candidate) => candidate.textContent === label,
      )!;
      expect(button.getAttribute("aria-disabled")).toBeNull();
    }
  });

  it("« Réutiliser les paramètres » navigates to /creer?reuse=<id>", async () => {
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    const reuse = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Réutiliser les paramètres",
    )!;
    await act(async () => {
      reuse.click();
    });
    expect(routerMocks().push).toHaveBeenCalledWith("/creer?reuse=gen-1");
  });

  it("« Utiliser comme référence » navigates to /creer?reference=<id>", async () => {
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    const utiliser = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Utiliser comme référence",
    )!;
    await act(async () => {
      utiliser.click();
    });
    expect(routerMocks().push).toHaveBeenCalledWith("/creer?reference=gen-1");
  });

  it("« Variation » calls the action ONCE, announces « Variation lancée » (role=status) and refreshes", async () => {
    vi.mocked(varyGenerationAction).mockResolvedValue({ ok: true, data: { id: "gen-new" } });
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    const variation = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Variation",
    )!;
    await act(async () => {
      variation.click();
      await vi.waitFor(() => expect(vi.mocked(varyGenerationAction)).toHaveBeenCalledTimes(1));
    });
    expect(vi.mocked(varyGenerationAction)).toHaveBeenCalledWith("gen-1");
    expect(routerMocks().refresh).toHaveBeenCalledTimes(1);
    // ONE distinct « Variation » toast (role="status", its own sr-only label).
    const statuses = [...host.querySelectorAll('[role="status"]')];
    expect(statuses.filter((node) => node.textContent!.includes("Variation lancée"))).toHaveLength(1);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("a failed variation surfaces the action's French message via a role=alert toast", async () => {
    vi.mocked(varyGenerationAction).mockResolvedValue({
      ok: false,
      error: "Ajoutez une clé OpenRouter pour générer.",
    });
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    const variation = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Variation",
    )!;
    await act(async () => {
      variation.click();
      await vi.waitFor(() => expect(vi.mocked(varyGenerationAction)).toHaveBeenCalledTimes(1));
    });
    expect(routerMocks().refresh).not.toHaveBeenCalled();
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Ajoutez une clé OpenRouter pour générer.");
  });

  it("a gallery card's « Variation » chip is live too: one action call + the same toast", async () => {
    vi.mocked(varyGenerationAction).mockResolvedValue({ ok: true, data: { id: "gen-new" } });
    await mountGallery([view()]);
    const variation = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Variation",
    )!;
    await act(async () => {
      variation.click();
      await vi.waitFor(() => expect(vi.mocked(varyGenerationAction)).toHaveBeenCalledTimes(1));
    });
    const statuses = [...host.querySelectorAll('[role="status"]')];
    expect(statuses.filter((node) => node.textContent!.includes("Variation lancée"))).toHaveLength(1);
  });

  it("a rejected variation (network crash) degrades to the generic French line — one role=alert toast, no refresh", async () => {
    vi.mocked(varyGenerationAction).mockRejectedValue(new Error("offline"));
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    const variation = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Variation",
    )!;
    await act(async () => {
      variation.click();
      await vi.waitFor(() => expect(vi.mocked(varyGenerationAction)).toHaveBeenCalledTimes(1));
    });
    // The crash toast is the French fallback, never a silent unhandled
    // rejection; the server grid is NOT refreshed (nothing was enqueued).
    const alerts = [...host.querySelectorAll('[role="alert"]')];
    expect(alerts.filter((node) => node.textContent!.includes("La variation a échoué"))).toHaveLength(1);
    expect(routerMocks().refresh).not.toHaveBeenCalled();
  });

  it("re-entrant Variation clicks while the action is in flight are IGNORED — never two billed rows", async () => {
    // A pending action: the in-flight guard must swallow the second click.
    vi.mocked(varyGenerationAction).mockReturnValue(new Promise(() => {}));
    await mountGallery([view()]);
    const variation = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Variation",
    )!;
    await act(async () => {
      variation.click();
      await vi.waitFor(() => expect(vi.mocked(varyGenerationAction)).toHaveBeenCalledTimes(1));
      variation.click();
      variation.click();
    });
    // Exactly ONE action call for the three clicks — the ref-shaped guard.
    expect(vi.mocked(varyGenerationAction)).toHaveBeenCalledTimes(1);
  });

  it("the card-level « Utiliser comme référence » chip navigates to /creer?reference=<id>", async () => {
    await mountGallery([view()]);
    const utiliser = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Utiliser comme référence",
    )!;
    await act(async () => {
      utiliser.click();
    });
    expect(routerMocks().push).toHaveBeenCalledWith("/creer?reference=gen-1");
  });

  it("the viewer « Télécharger » action downloads from view.outputs — WITHOUT waiting for the detail fetch", async () => {
    // A never-resolving fetch: the outline action must still work.
    fetchMock.mockReturnValue(new Promise(() => {}));
    await mountGallery([view({ outputs: [PNG_OUTPUT, MP4_OUTPUT] })]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    const telecharger = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Télécharger",
    )!;
    await act(async () => {
      telecharger.click();
      // Staggered navigations: one per DOWNLOAD_STAGGER_MS per output index.
      await new Promise((resolve) =>
        setTimeout(resolve, 2 * DOWNLOAD_STAGGER_MS + 100),
      );
    });
    // One hidden navigation per output (0, 1) — to the download route.
    const frames = [...document.querySelectorAll("iframe")];
    expect(frames.map((frame) => frame.getAttribute("src"))).toEqual([
      "/api/generations/gen-1/download?output=0",
      "/api/generations/gen-1/download?output=1",
    ]);
    // Exactly ONE toast « Téléchargement lancé » (UX-DR12, role="status").
    const statuses = [...host.querySelectorAll('[role="status"]')];
    const toast = statuses.find((node) => node.textContent!.includes("Téléchargement lancé"))!;
    expect(toast).toBeDefined();
    expect(statuses.filter((node) => node.textContent!.includes("Téléchargement lancé"))).toHaveLength(1);
  });

  it("a gallery card click downloads EVERY output with ONE toast (Story 3.3)", async () => {
    await mountGallery([view({ outputs: [PNG_OUTPUT, MP4_OUTPUT] })]);
    const telecharger = [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Télécharger",
    )!;
    await act(async () => {
      telecharger.click();
      // Staggered navigations: one per DOWNLOAD_STAGGER_MS per output index.
      await new Promise((resolve) =>
        setTimeout(resolve, 2 * DOWNLOAD_STAGGER_MS + 100),
      );
    });
    const frames = [...document.querySelectorAll("iframe")];
    expect(frames.map((frame) => frame.getAttribute("src"))).toEqual([
      "/api/generations/gen-1/download?output=0",
      "/api/generations/gen-1/download?output=1",
    ]);
    const statuses = [...host.querySelectorAll('[role="status"]')];
    expect(statuses.filter((node) => node.textContent!.includes("Téléchargement lancé"))).toHaveLength(1);
  });

  it("the panel renders in the media → actions → parameters order", async () => {
    await mountGallery([view()]);
    await openViewer();

    const html = host.querySelector('[role="dialog"]')!.innerHTML;
    const mediaAt = html.indexOf("<img");
    const actionsAt = html.indexOf("Réutiliser les paramètres");
    const parametersAt = html.indexOf("Paramètres");
    expect(mediaAt).toBeGreaterThan(-1);
    expect(mediaAt).toBeLessThan(actionsAt);
    expect(actionsAt).toBeLessThan(parametersAt);
    // The dossier sections follow: labeled parameters, slot-labeled
    // references, seed (only when carried).
    expect(html).toContain("Ratio");
    expect(html).toContain("Départ");
    expect(html).not.toContain("Seed");
  });

  it("the seed renders mono ONLY when the dossier carries one", async () => {
    await mountGallery([view({ id: "gen-1" })]);
    await openViewer();
    let dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).not.toContain("Seed");

    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => detail({ seed: "42123" }),
    });
    await pressEscape();
    await openViewer();
    dialog = host.querySelector('[role="dialog"]')!;
    const seedValue = [...dialog.querySelectorAll("p")].find((p) => p.textContent === "42123")!;
    expect(seedValue).not.toBeUndefined();
    expect(seedValue.className).toContain("font-mono");
  });

  it("a video result keeps native controls and NEVER autoplays", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => detail({ kind: "video", outputs: [MP4_OUTPUT] }),
    });
    await mountGallery([view({ kind: "video", outputs: [MP4_OUTPUT] })]);
    await openViewer();

    const video = host.querySelector('[role="dialog"] video')!;
    expect(video).not.toBeNull();
    expect(video.hasAttribute("controls")).toBe(true);
    expect(video.hasAttribute("autoplay")).toBe(false);
    expect(video.getAttribute("src")).toBe(MP4_OUTPUT.url);
  });

  it("Tab wraps within the overlay in BOTH directions — focus is trapped (UX-DR11)", async () => {
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    // Freshly opened: focus sits on the dialog container — Shift+Tab from it
    // must wrap to the LAST element, never escape to the page behind.
    await act(async () => {
      dialog.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }),
      );
    });
    const buttons = [...dialog.querySelectorAll("button")];
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Tab on the last element wraps back to the first.
    await act(async () => {
      buttons[buttons.length - 1]!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(buttons[0]);
    expect(dialog.contains(document.activeElement)).toBe(true);

    // Shift+Tab on the first wraps to the last.
    await act(async () => {
      buttons[0]!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
  });

  it("an estimated figure renders « Coût estimé » with the « estimé » chip — never « Coût réel »", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => detail({ realCost: null, moneyEstimated: true, moneyLabel: "5 $" }),
    });
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Coût estimé");
    expect(dialog.textContent).toContain("5 $");
    expect(dialog.textContent).toContain("estimé");
    expect(dialog.textContent).not.toContain("Coût réel");
  });

  it("a pending determination renders the core pending copy with NO cost heading", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () =>
        detail({
          realCost: null,
          moneyEstimated: false,
          moneyLabel: "détermination du débit en cours",
        }),
    });
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("détermination du débit en cours");
    expect(dialog.textContent).not.toContain("Coût réel");
    expect(dialog.textContent).not.toContain("Coût estimé");
  });

  it("an empty parameters block (schema drift) renders « Aucun paramètre. »", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => detail({ parameters: [] }),
    });
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Aucun paramètre.");
  });

  it("a dossier whose output mints ALL failed keeps the card's media rendered", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => detail({ outputs: [] }),
    });
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    const media = dialog.querySelector("img");
    expect(media).not.toBeNull();
    expect(media!.getAttribute("src")).toBe(PNG_OUTPUT.url);
  });

  it("Escape closes the viewer and returns focus to the originating card anchor", async () => {
    await mountGallery([view({ id: "gen-card" })]);
    await openViewer();
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();

    await pressEscape();

    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement?.id).toBe("generation-gen-card");
  });

  it("a detail-fetch failure shows the plain-French inline error; the media stays and Escape still closes", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) });
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain(
      "Le dossier de la génération n'a pas pu être chargé. Fermez puis rouvrez la visionneuse.",
    );
    // The media stays visible (the card's already-signed URLs) and the
    // viewer stays closable.
    expect(dialog.querySelector("img")).not.toBeNull();
    await pressEscape();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("each open performs exactly one fetch — close and reopen fetch again, never poll", async () => {
    await mountGallery([view()]);
    await openViewer();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await pressEscape();
    await openViewer();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// Story 3.5 — the gallery host's ★ favorite toggle
// ---------------------------------------------------------------------------

describe("GenerationGallery favorite toggle (Story 3.5)", () => {
  let host: HTMLElement;
  let root: Root | null = null;
  const fetchMock = vi.fn();

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => detail() });
    vi.stubGlobal("fetch", fetchMock);
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  async function mountGallery(views: GenerationView[]) {
    await act(async () => {
      root = createRoot(host);
      root.render(<GenerationGallery views={views} />);
    });
  }

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    host.remove();
    vi.unstubAllGlobals();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  it("a ☆ click calls the action ONCE with the flipped value and refreshes — success is toast-free", async () => {
    vi.mocked(toggleGenerationFavoriteAction).mockResolvedValue({ ok: true, data: true });
    await mountGallery([view({ favorite: false })]);

    const toggle = [...host.querySelectorAll("button")].find((button) =>
      button.textContent!.includes("Ajouter aux favoris"),
    )!;
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      toggle.click();
      await vi.waitFor(() =>
        expect(vi.mocked(toggleGenerationFavoriteAction)).toHaveBeenCalledTimes(1),
      );
    });

    // The flipped value rides the call — no client-owned favorite state.
    expect(vi.mocked(toggleGenerationFavoriteAction)).toHaveBeenCalledWith("gen-1", true);
    expect(routerMocks().refresh).toHaveBeenCalledTimes(1);
    // No toast noise: the refreshed ★/☆ IS the confirmation.
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(
      [...host.querySelectorAll('[role="status"]')].filter((node) =>
        node.textContent!.includes("favori"),
      ),
    ).toHaveLength(0);
  });

  it("the ★ state is rendered on the card — shape and aria-pressed always agree", async () => {
    await mountGallery([view({ favorite: true })]);
    const toggle = [...host.querySelectorAll("button")].find((button) =>
      button.textContent!.includes("Retirer des favoris"),
    )!;
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(toggle.textContent).toContain("★");
  });

  it("a failed toggle surfaces the action's French message via role=alert — no refresh", async () => {
    vi.mocked(toggleGenerationFavoriteAction).mockResolvedValue({
      ok: false,
      error: "Génération introuvable.",
    });
    await mountGallery([view({ favorite: false })]);
    const toggle = [...host.querySelectorAll("button")].find((button) =>
      button.textContent!.includes("Ajouter aux favoris"),
    )!;

    await act(async () => {
      toggle.click();
      await vi.waitFor(() =>
        expect(vi.mocked(toggleGenerationFavoriteAction)).toHaveBeenCalledTimes(1),
      );
    });

    expect(routerMocks().refresh).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Génération introuvable.");
  });

  it("while the action is in flight THAT card's toggle is disabled (per-card pending)", async () => {
    vi.mocked(toggleGenerationFavoriteAction).mockReturnValue(new Promise(() => {}));
    await mountGallery([
      view({ favorite: false }),
      view({ id: "gen-2", favorite: false }),
    ]);
    const toggle = [...host.querySelectorAll("button")].find((button) =>
      button.textContent!.includes("Ajouter aux favoris"),
    )!;

    await act(async () => {
      toggle.click();
      await vi.waitFor(() =>
        expect(vi.mocked(toggleGenerationFavoriteAction)).toHaveBeenCalledTimes(1),
      );
    });

    // gen-1's button is disabled while ITS toggle is in flight...
    expect(toggle.hasAttribute("disabled")).toBe(true);
    // ...gen-2's stays enabled (no global in-flight lock — the toggle is
    // free and reversible).
    const other = [...host.querySelectorAll("button")].find(
      (button) => button.getAttribute("aria-pressed") === "false" && !button.hasAttribute("disabled"),
    );
    expect(other).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Story 3.6 — the project assignment from the card select AND the viewer
// record panel (toast-free success, French failure toast, per-view pending)
// ---------------------------------------------------------------------------

const STORY_36_PROJECTS = [
  { id: "proj-1", name: "Série TikTok printemps" },
  { id: "proj-2", name: "Alpha clips" },
];

describe("GenerationGallery project assignment (Story 3.6)", () => {
  let host: HTMLElement;
  let root: Root | null = null;
  const fetchMock = vi.fn();

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => detail() });
    vi.stubGlobal("fetch", fetchMock);
    document.querySelectorAll("iframe").forEach((frame) => frame.remove());
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(assignGenerationProjectAction).mockReset();
    routerMocks().refresh.mockReset();
    routerMocks().push.mockReset();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  async function mountGalleryWithProjects(views: GenerationView[]) {
    await act(async () => {
      root = createRoot(host);
      root.render(<GenerationGallery views={views} projects={STORY_36_PROJECTS} />);
    });
  }

  function cardSelect(index = 0) {
    const select = host.querySelectorAll('select[aria-label="Projet"]')[index];
    if (!(select instanceof HTMLSelectElement)) throw new Error("card select not found");
    return select;
  }

  function choose(select: HTMLSelectElement, value: string) {
    // Controlled React select: write through the prototype setter so the
    // value tracker registers the change, then dispatch the change event.
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
    act(() => {
      setter.call(select, value);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  it("the cards render the compact select fed by the view's projectId; a change calls the action ONCE and refreshes — success is toast-free", async () => {
    vi.mocked(assignGenerationProjectAction).mockResolvedValue({ ok: true, data: true });
    await mountGalleryWithProjects([view({ projectId: null }), view({ id: "gen-2", projectId: "proj-2" })]);

    const unassigned = cardSelect(0);
    expect(unassigned.value).toBe("");
    expect([...unassigned.options].map((option) => option.textContent)).toEqual([
      "Sans projet",
      "Série TikTok printemps",
      "Alpha clips",
    ]);
    const assigned = cardSelect(1);
    expect(assigned.value).toBe("proj-2");

    await act(async () => {
      choose(unassigned, "proj-1");
      await vi.waitFor(() =>
        expect(vi.mocked(assignGenerationProjectAction)).toHaveBeenCalledTimes(1),
      );
    });

    expect(vi.mocked(assignGenerationProjectAction)).toHaveBeenCalledWith("gen-1", "proj-1");
    expect(routerMocks().refresh).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("« Sans projet » detaches — the action receives null", async () => {
    vi.mocked(assignGenerationProjectAction).mockResolvedValue({ ok: true, data: true });
    await mountGalleryWithProjects([view({ projectId: "proj-1" })]);

    await act(async () => {
      choose(cardSelect(), "");
      await vi.waitFor(() =>
        expect(vi.mocked(assignGenerationProjectAction)).toHaveBeenCalledTimes(1),
      );
    });

    expect(vi.mocked(assignGenerationProjectAction)).toHaveBeenCalledWith("gen-1", null);
  });

  it("a failed assignment surfaces the action's French message via role=alert AND refreshes (review patch: the uncontrolled selects re-mount from the persisted row)", async () => {
    vi.mocked(assignGenerationProjectAction).mockResolvedValue({
      ok: false,
      error: "Projet introuvable.",
    });
    await mountGalleryWithProjects([view({ projectId: null })]);

    await act(async () => {
      choose(cardSelect(), "proj-1");
      await vi.waitFor(() =>
        expect(vi.mocked(assignGenerationProjectAction)).toHaveBeenCalledTimes(1),
      );
    });

    expect(routerMocks().refresh).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Projet introuvable.");
  });

  it("while the action is in flight THAT card's select is disabled (per-view pending)", async () => {
    vi.mocked(assignGenerationProjectAction).mockReturnValue(new Promise(() => {}));
    await mountGalleryWithProjects([view({ projectId: null }), view({ id: "gen-2", projectId: null })]);

    await act(async () => {
      choose(cardSelect(0), "proj-1");
      await vi.waitFor(() =>
        expect(vi.mocked(assignGenerationProjectAction)).toHaveBeenCalledTimes(1),
      );
    });

    expect(cardSelect(0).hasAttribute("disabled")).toBe(true);
    // gen-2's select stays enabled (no global in-flight lock).
    expect(cardSelect(1).hasAttribute("disabled")).toBe(false);
  });

  it("the viewer record panel gains the same labeled select fed by detail.projectId and wired to the same action", async () => {
    vi.mocked(assignGenerationProjectAction).mockResolvedValue({ ok: true, data: true });
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => detail({ projectId: "proj-1" }),
    });
    await mountGalleryWithProjects([view()]);

    await act(async () => {
      const voir = [...host.querySelectorAll("button")].find(
        (button) => button.textContent === "Voir",
      );
      voir!.click();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });

    // The record panel's select: « Projet » label + the detail's value —
    // scoped to the overlay (the dimmed card's select stays in the DOM).
    const overlay = host.querySelector('[role="dialog"]')!;
    const panelSelects = overlay.querySelectorAll('select[aria-label="Projet"]');
    expect(panelSelects).toHaveLength(1);
    const panelSelect = panelSelects[0] as HTMLSelectElement;
    expect(panelSelect.value).toBe("proj-1");
    expect(host.textContent).toContain("Projet");
    expect([...panelSelect.options].map((option) => option.textContent)).toEqual([
      "Sans projet",
      "Série TikTok printemps",
      "Alpha clips",
    ]);

    await act(async () => {
      choose(panelSelect, "proj-2");
      await vi.waitFor(() =>
        expect(vi.mocked(assignGenerationProjectAction)).toHaveBeenCalledTimes(1),
      );
    });

    expect(vi.mocked(assignGenerationProjectAction)).toHaveBeenCalledWith("gen-1", "proj-2");
    expect(routerMocks().refresh).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Story 3.7 — the cancelable deletion (the host's grace-window machine)
// ---------------------------------------------------------------------------

const { deleteGenerationAction } = await import("@/app/actions/generations");
const { DELETE_GRACE_MS } = await import("../src/components/generation-viewer");
const { LIBRARY_EMPTY_TITLE, LIBRARY_EMPTY_LINE } = await import("../src/components/library-empty-state");

describe("GenerationGallery deletion (Story 3.7)", () => {
  let host: HTMLElement;
  let root: Root | null = null;
  const fetchMock = vi.fn();

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => detail() });
    vi.stubGlobal("fetch", fetchMock);
    document.querySelectorAll("iframe").forEach((frame) => frame.remove());
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    host.remove();
    vi.unstubAllGlobals();
    vi.mocked(deleteGenerationAction).mockReset();
    routerMocks().refresh.mockReset();
    routerMocks().push.mockReset();
    vi.useRealTimers();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  async function mountGallery(views: GenerationView[]) {
    await act(async () => {
      root = createRoot(host);
      root!.render(<GenerationGallery views={views} />);
    });
  }

  async function clickSupprimer(scope: ParentNode = host) {
    await act(async () => {
      const button = [...scope.querySelectorAll("button")].find(
        (candidate) => candidate.textContent === "Supprimer",
      )!;
      button.click();
    });
  }

  function deletionToast() {
    return [...host.querySelectorAll('[role="status"]')].find((node) =>
      node.textContent!.includes("Suppression de la génération"),
    );
  }

  function annulerButton() {
    return [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "Annuler",
    );
  }

  it("« Supprimer » hides the card immediately + pushes the PERSISTED deletion toast with « Annuler » — no action call during the window", async () => {
    await mountGallery([view()]);

    await clickSupprimer();

    // The card left the grid immediately.
    expect(host.querySelectorAll("article")).toHaveLength(0);
    // The persisted toast (no 6 s auto-dismiss) carries the « Annuler »
    // accent text-button.
    const toast = deletionToast();
    expect(toast).toBeDefined();
    expect(annulerButton()).toBeDefined();
    // The deletion toast is HOST-OWNED: no generic ✕ dismiss beside the
    // « Annuler » action (dismissing it manually would kill the affordance
    // while the grace window still runs).
    expect(toast!.querySelector('[aria-label="Fermer la notification"]')).toBeNull();
    // The per-card context: the card's prompt excerpt rides the toast (two
    // simultaneous deletions stay attributable).
    expect(toast!.textContent).toContain("un chat astronaute…");
    // NOTHING is purged during the grace window: no server call at all.
    vi.mocked(deleteGenerationAction).mockResolvedValue({ ok: true, data: true });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(vi.mocked(deleteGenerationAction)).not.toHaveBeenCalled();
  });

  it("« Annuler » restores the card with its full record and issues NO action call", async () => {
    await mountGallery([view()]);
    await clickSupprimer();
    expect(host.querySelectorAll("article")).toHaveLength(0);

    await act(async () => {
      annulerButton()!.click();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    // The card is back, full record unchanged (cost, params, seed summary).
    expect(host.querySelectorAll("article")).toHaveLength(1);
    expect(host.textContent).toContain("4,20 $");
    expect(host.textContent).toContain("Ratio 1:1");
    // NO server call was issued — « Annuler » is a pure client restore.
    expect(vi.mocked(deleteGenerationAction)).not.toHaveBeenCalled();
    expect(routerMocks().refresh).not.toHaveBeenCalled();
    // The toast is dismissed by the host.
    expect(deletionToast()).toBeUndefined();
  });

  it("the grace window expires → deleteGenerationAction ONCE + refresh (spend re-derives)", async () => {
    vi.useFakeTimers();
    vi.mocked(deleteGenerationAction).mockResolvedValue({ ok: true, data: true });
    await mountGallery([view()]);

    await clickSupprimer();
    expect(vi.mocked(deleteGenerationAction)).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELETE_GRACE_MS);
    });

    expect(vi.mocked(deleteGenerationAction)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deleteGenerationAction)).toHaveBeenCalledWith("gen-1");
    expect(routerMocks().refresh).toHaveBeenCalledTimes(1);
    // The host dismissed the deletion toast on resolution.
    expect(deletionToast()).toBeUndefined();
  });

  it("a failed finalization restores the card + a French role=alert toast — never silently lost", async () => {
    vi.useFakeTimers();
    vi.mocked(deleteGenerationAction).mockResolvedValue({
      ok: false,
      error: "Génération introuvable.",
    });
    await mountGallery([view()]);

    await clickSupprimer();
    expect(host.querySelectorAll("article")).toHaveLength(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELETE_GRACE_MS);
    });

    // The card returns to the grid; no refresh (the record stands).
    expect(host.querySelectorAll("article")).toHaveLength(1);
    expect(host.textContent).toContain("4,20 $");
    expect(routerMocks().refresh).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Génération introuvable.");
    // Non-action toasts keep the generic ✕ dismiss (only action toasts are
    // host-owned).
    expect(
      host.querySelector('[role="alert"]')!.querySelector('[aria-label="Fermer la notification"]'),
    ).not.toBeNull();
    // The deletion toast is dismissed once resolved.
    expect(deletionToast()).toBeUndefined();
  });

  it("a network-crash finalization degrades to the French fallback alert and restores the card", async () => {
    vi.useFakeTimers();
    vi.mocked(deleteGenerationAction).mockRejectedValue(new Error("offline"));
    await mountGallery([view()]);

    await clickSupprimer();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELETE_GRACE_MS);
    });

    expect(host.querySelectorAll("article")).toHaveLength(1);
    expect(routerMocks().refresh).not.toHaveBeenCalled();
    expect(
      [...host.querySelectorAll('[role="alert"]')].filter((node) =>
        node.textContent!.includes("La suppression a échoué"),
      ),
    ).toHaveLength(1);
  });

  it("viewer « Supprimer » closes the overlay AND hides the card (same flow)", async () => {
    await mountGallery([view()]);
    await act(async () => {
      const voir = [...host.querySelectorAll("button")].find(
        (button) => button.textContent === "Voir",
      )!;
      voir.click();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });
    const dialog = host.querySelector('[role="dialog"]')!;
    // « Supprimer » is a real button inside the overlay (the host provides
    // onDelete).
    await clickSupprimer(dialog);

    // The overlay closed AND the card left the grid — one flow.
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.querySelectorAll("article")).toHaveLength(0);
    expect(deletionToast()).toBeDefined();
  });

  it("the last visible card hidden renders « Bibliothèque vide » with the CTA to Créer (UX-DR13)", async () => {
    await mountGallery([view()]);
    await clickSupprimer();

    expect(host.querySelectorAll("article")).toHaveLength(0);
    // The client state renders THE shared copy (one source for the page's
    // pinned server state and this host state — no duplication drift).
    expect(host.textContent).toContain(LIBRARY_EMPTY_TITLE);
    expect(host.textContent).toContain(LIBRARY_EMPTY_LINE);
    expect(host.textContent).toContain("Bibliothèque vide");
    const cta = [...host.querySelectorAll("a")].find((link) => link.textContent === "Créer");
    expect(cta?.getAttribute("href")).toBe("/creer");
  });

  it("two pending deletions are independent — each with its own « Annuler », and B finalizes on expiry", async () => {
    vi.useFakeTimers();
    vi.mocked(deleteGenerationAction).mockResolvedValue({ ok: true, data: true });
    await mountGallery([view(), view({ id: "gen-2", promptExcerpt: "un chien" })]);
    expect(host.querySelectorAll("article")).toHaveLength(2);

    // Delete A, then B, within the window.
    await clickSupprimer();
    await clickSupprimer();
    expect(host.querySelectorAll("article")).toHaveLength(0);
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(2);

    // « Annuler » on A: A returns, B stays hidden, nothing finalized.
    await act(async () => {
      annulerButton()!.click();
    });
    expect(host.querySelectorAll("article")).toHaveLength(1);
    expect(host.textContent).toContain("un chat astronaute…");
    // B stays hidden — its toast (with its own excerpt) is the only one left.
    expect(
      [...host.querySelectorAll("article")].map((card) => card.textContent).join(""),
    ).not.toContain("un chien");
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(vi.mocked(deleteGenerationAction)).not.toHaveBeenCalled();

    // B's window expires → exactly ONE finalize, for B (A was cancelled).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELETE_GRACE_MS);
    });
    expect(vi.mocked(deleteGenerationAction)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deleteGenerationAction)).toHaveBeenCalledWith("gen-2");
    expect(host.querySelectorAll("article")).toHaveLength(1);
  });

  it("unmount mid-grace NEVER finalizes — the interrupted grace aborts (the fail-safe)", async () => {
    vi.useFakeTimers();
    vi.mocked(deleteGenerationAction).mockResolvedValue({ ok: true, data: true });
    await mountGallery([view()]);

    await clickSupprimer();
    expect(host.querySelectorAll("article")).toHaveLength(0);

    // The host goes away (client-side navigation) BEFORE the window expires…
    act(() => root!.unmount());
    root = null;

    // …so the orphaned grace timer must never fire the finalize.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELETE_GRACE_MS);
    });
    expect(vi.mocked(deleteGenerationAction)).not.toHaveBeenCalled();
  });

  it("the viewer « Supprimer » is a REAL button (never aria-disabled) when the host provides onDelete", async () => {
    await mountGallery([view()]);
    await act(async () => {
      const voir = [...host.querySelectorAll("button")].find(
        (button) => button.textContent === "Voir",
      )!;
      voir.click();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });
    const dialog = host.querySelector('[role="dialog"]')!;
    const supprimer = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Supprimer",
    )!;
    expect(supprimer).toBeDefined();
    // Real button in the permanent tab order — never a hover-only or inert
    // control when the host wires the handler (UX-DR17).
    expect(supprimer.getAttribute("aria-disabled")).toBeNull();
  });
});

describe("GenerationViewer Story 7.2 pins (UX-DR22 panel width clamp — class-level NFR-4 pin)", () => {
  let host: HTMLElement;
  let root: Root | null = null;
  const fetchMock = vi.fn();

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => detail() });
    vi.stubGlobal("fetch", fetchMock);
    document.querySelectorAll("iframe").forEach((frame) => frame.remove());
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    host.remove();
    vi.unstubAllGlobals();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  async function mountGallery(views: GenerationView[]) {
    await act(async () => {
      root = createRoot(host);
      root!.render(<GenerationGallery views={views} />);
    });
  }

  async function openViewer() {
    await act(async () => {
      const voir = [...host.querySelectorAll("button")].find(
        (button) => button.textContent === "Voir",
      )!;
      voir.click();
    });
    // Flush the fetch promise chain into the rendered state.
    await act(async () => {});
  }

  it("pins the record panel's FULL clamped class string and the action bar's wrap layout", async () => {
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    // Story 7.2 (UX-DR22): below ~412 px viewport the fixed 380 px panel
    // overflowed the vertically-scrolling container and clipped the bar's
    // rightmost actions. `max-w-full` beats `width` in CSS, so the panel
    // clamps at the minimum width. This is a CLASS-level NFR-4 pin: the full
    // exact class string guards BOTH halves — the added `max-w-full` clamp
    // AND the unchanged rendering above the threshold (browser-level
    // reachability itself needs a human walkthrough, not this test).
    const panel = dialog.querySelector("aside")!;
    expect(panel.className).toBe(
      "flex w-[380px] max-w-full shrink-0 flex-col gap-3 rounded-panel border border-border bg-surface p-4",
    );
    // The action bar container is NOT part of the fix: it already wraps, so
    // once the panel fits, every action stays fully clickable. Its wrap
    // layout must never be converted away.
    expect(
      [...panel.querySelectorAll("div")].some((node) =>
        node.className.includes("flex flex-wrap justify-center gap-2"),
      ),
    ).toBe(true);
  });
});
