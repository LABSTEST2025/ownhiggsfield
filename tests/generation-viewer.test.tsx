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
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const { GenerationGallery, DOWNLOAD_STAGGER_MS } = await import(
  "../src/components/generation-viewer",
);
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

  it("the outline actions: « Télécharger » is REAL (Story 3.3); the three Stories 3.4/3.5 actions stay aria-disabled in the pinned order", async () => {
    await mountGallery([view()]);
    await openViewer();

    const dialog = host.querySelector('[role="dialog"]')!;
    // « Fermer » is the pointer close affordance, NOT one of the four outline
    // actions — the deferred three are exactly the aria-disabled buttons.
    const buttons = [...dialog.querySelectorAll("button")].filter(
      (button) => button.getAttribute("aria-disabled") === "true",
    );
    expect(buttons.map((button) => button.textContent)).toEqual([
      "Réutiliser les paramètres",
      "Variation",
      "Utiliser comme référence",
    ]);
    // aria-disabled keeps them in the tab order — inert until Stories 3.4/3.5.
    for (const button of buttons) {
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(button.hasAttribute("disabled")).toBe(false);
    }
    // Story 3.3: « Télécharger » is a real button — never aria-disabled.
    const telecharger = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent === "Télécharger",
    )!;
    expect(telecharger.getAttribute("aria-disabled")).toBeNull();
    expect(telecharger.hasAttribute("disabled")).toBe(false);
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
