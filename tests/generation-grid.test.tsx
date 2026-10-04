// @vitest-environment happy-dom
/**
 * Story 2.5 — the minimal generation grid (UX-DR19): SSR pins of the card
 * anatomy (state icon + French label, prompt excerpt, model, ONE money
 * mapping via the view, media on completed only, Cancel on queued/running,
 * NO aria-live/no announcement) and the mounted cancel wiring (a failed
 * action surfaced with a French role=alert, promise caught).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { renderToString } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@/app/actions/generations", () => ({
  cancelGenerationAction: vi.fn(),
}));
// The cancel button refreshes the server grid through the app router.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const { GenerationGrid, GenerationCard } = await import("../src/components/generation-grid");
const { GenerationCancelButton } = await import("../src/components/generation-cancel-button");
const { cancelGenerationAction } = await import("@/app/actions/generations");
import type { GenerationView } from "../src/core/jobs/generation";

function view(overrides: Partial<GenerationView> = {}): GenerationView {
  return {
    id: "gen-1",
    status: "queued",
    stale: false,
    kind: "image",
    promptExcerpt: "un chat en pixel art",
    modelLabel: "Test Image",
    moneyLabel: "5 $",
    moneyEstimated: true,
    outputs: [],
    canCancel: true,
    errorMessage: null,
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
        view={view({ status: "failed", errorMessage: "La clé a été refusée par le fournisseur." })}
      />,
    );
    expect(failed).toContain("La clé a été refusée par le fournisseur.");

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
