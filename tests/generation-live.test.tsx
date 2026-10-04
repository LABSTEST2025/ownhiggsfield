// @vitest-environment happy-dom
/**
 * Story 2.6 — the live client (poll/diff/toast): fetch-mocked poll sequences —
 * first snapshot silent for states already visible at mount, running →
 * completed pushes exactly one role=status toast (video gets the distinct
 * long-job wording), failure pushes role=alert with the row's French cause,
 * key_invalid uses the key-error treatment, poll/401/network errors degrade
 * to a silent retry next tick, an IN-FLIGHT GUARD skips a tick while a fetch
 * is unresolved, a router.refresh-driven props sync moves the diff baseline
 * (no duplicate announcement), the composition renders the composer
 * `children` BETWEEN the strip and the grid, and the viewport carries
 * aria-live="polite". Plus the pure toastForTransition mapping pin.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@/app/actions/generations", () => ({
  cancelGenerationAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const { GenerationLive, toastForTransition } = await import("../src/components/generation-live");
const { UI_POLL_INTERVAL_MS } = await import("../src/core/jobs/generation");
import type { GenerationView } from "../src/core/jobs/generation";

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
    startedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    paramsSummary: "Ratio 9:16",
    billed: null,
    createdAt: "2026-10-04T10:00:00Z",
    ...overrides,
  };
}

describe("toastForTransition (the one terminal-toast mapping)", () => {
  it("completed image → job-success « Génération terminée » (role=status)", () => {
    expect(toastForTransition(view({ status: "completed", canCancel: false }))).toEqual({
      kind: "job-success",
      title: "Génération terminée",
      message: "un chat en pixel art",
    });
  });

  it("completed video → the distinct long-job wording « Vidéo terminée »", () => {
    expect(toastForTransition(view({ status: "completed", kind: "video", canCancel: false }))).toEqual(
      expect.objectContaining({ kind: "job-success", title: "Vidéo terminée" }),
    );
  });

  it("failed → job-error « Génération échouée » with the row's French cause", () => {
    expect(
      toastForTransition(
        view({ status: "failed", canCancel: false, errorCode: "provider_error", errorMessage: "Le fournisseur a refusé la génération." }),
      ),
    ).toEqual({
      kind: "job-error",
      title: "Génération échouée",
      message: "Le fournisseur a refusé la génération.",
    });
  });

  it("failed key_invalid → the distinct key-error treatment (key icon + « Clé » label)", () => {
    expect(
      toastForTransition(
        view({ status: "failed", canCancel: false, errorCode: "key_invalid", errorMessage: "La clé a été révoquée." }),
      ),
    ).toEqual(expect.objectContaining({ kind: "key-error", title: "Clé invalide" }));
  });

  it("queued/running/cancelled announce nothing", () => {
    expect(toastForTransition(view())).toBeNull();
    expect(toastForTransition(view({ status: "queued" }))).toBeNull();
    expect(toastForTransition(view({ status: "cancelled", canCancel: false }))).toBeNull();
  });
});

describe("GenerationLive mounted (fetch-mocked poll sequences)", () => {
  let host: HTMLElement;
  let root: Root | null = null;
  const fetchMock = vi.fn();

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (root) act(() => root!.unmount());
    root = null;
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  /** A poll source answering each call with the next snapshot (or throwing). */
  function pollSequence(snapshots: (GenerationView[] | Error)[]) {
    let index = 0;
    fetchMock.mockImplementation(() => {
      const snapshot = snapshots[Math.min(index, snapshots.length - 1)];
      index += 1;
      if (snapshot instanceof Error) return Promise.reject(snapshot);
      return Promise.resolve({ ok: true, status: 200, json: async () => snapshot });
    });
  }

  async function mountLive(views: GenerationView[], children?: React.ReactNode) {
    await act(async () => {
      root = createRoot(host);
      root.render(
        children === undefined ? (
          <GenerationLive views={views} />
        ) : (
          <GenerationLive views={views}>{children}</GenerationLive>
        ),
      );
    });
  }

  async function tick() {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(UI_POLL_INTERVAL_MS);
    });
  }

  it("a job already terminal at mount toasts NEVER (first-snapshot silence)", async () => {
    pollSequence([[view({ status: "completed", canCancel: false })]]);
    await mountLive([view({ status: "completed", canCancel: false })]);
    await tick();
    await tick();

    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    // The grid still restores the terminal state statically.
    expect(host.textContent).toContain("Terminé");
  });

  it("running → completed: exactly ONE role=status toast « Génération terminée », no duplicate on later ticks", async () => {
    pollSequence([[view({ status: "completed", canCancel: false, outputs: [] })]]);
    await mountLive([view()]);

    await tick();
    const statuses = host.querySelectorAll('[role="status"]');
    expect(statuses).toHaveLength(1);
    expect(statuses[0]!.textContent).toContain("Génération terminée");

    // Later polls carry the SAME snapshot — the diff pushes nothing more, so
    // the toast count never accumulates (the 6 s auto-dismiss may clear it).
    await tick();
    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(host.querySelectorAll('[role="status"]').length).toBeLessThanOrEqual(1);
    // The grid + strip re-render from the poll: the running row left the strip.
    expect(host.textContent).toContain("Terminé");
    expect(host.textContent).not.toContain("En cours ·");
  });

  it("a running video completing gets the distinct « Vidéo terminée » wording", async () => {
    pollSequence([[view({ status: "completed", kind: "video", canCancel: false })]]);
    await mountLive([view({ kind: "video" })]);

    await tick();

    expect(host.querySelector('[role="status"]')?.textContent).toContain("Vidéo terminée");
  });

  it("running → failed: role=alert toast with the row's French cause", async () => {
    pollSequence([
      [view({ status: "failed", canCancel: false, errorCode: "provider_error", errorMessage: "Le fournisseur a refusé la génération." })],
    ]);
    await mountLive([view()]);

    await tick();

    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Génération échouée");
    expect(alert?.textContent).toContain("Le fournisseur a refusé la génération.");
  });

  it("key_invalid failures use the key-error treatment — visually distinct from job failures", async () => {
    pollSequence([
      [view({ status: "failed", canCancel: false, errorCode: "key_invalid", errorMessage: "La clé a été révoquée." })],
    ]);
    await mountLive([view()]);

    await tick();

    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Clé invalide");
    // The sr-only « Clé : » label prefix is the key-error toast's own treatment.
    expect(alert?.textContent).toContain("Clé");
  });

  it("a poll error (network/401) degrades silently and the next tick retries", async () => {
    let failing = true;
    fetchMock.mockImplementation(() => {
      if (failing) return Promise.reject(new Error("offline"));
      return Promise.resolve({ ok: true, status: 200, json: async () => [view({ status: "completed", canCancel: false })] });
    });
    await mountLive([view()]);

    await tick();
    expect(host.querySelector('[role="status"]')).toBeNull(); // silent
    expect(host.textContent).toContain("En cours"); // state untouched

    failing = false;
    await tick();
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Génération terminée");
  });

  it("an HTTP 401 degrades silently too", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    await mountLive([view()]);

    await tick();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain("En cours");
  });

  it("the IN-FLIGHT GUARD skips a tick while a fetch is unresolved — a slow response never overlaps", async () => {
    let resolveFetch: (response: unknown) => void = () => {};
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    await mountLive([view()]);

    // First tick: the fetch starts and stays unresolved.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(UI_POLL_INTERVAL_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second tick: SKIPPED — no overlapping second fetch.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(UI_POLL_INTERVAL_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // The slow response lands: the state adopts (exactly once), the guard
    // releases, and the next tick polls again.
    await act(async () => {
      resolveFetch({ ok: true, status: 200, json: async () => [view({ status: "completed", canCancel: false })] });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(host.textContent).toContain("Terminé");

    await tick();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("a poll started before a props adoption is DISCARDED — it never reverts adopted state", async () => {
    let resolveFetch: (response: unknown) => void = () => {};
    fetchMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    await mountLive([view()]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(UI_POLL_INTERVAL_MS); // fetch starts
    });

    // The refresh lands with the terminal state adopted server-side.
    await act(async () => {
      root!.render(<GenerationLive views={[view({ status: "completed", canCancel: false })]} />);
    });

    // The pre-adoption response now resolves with the STALE running row.
    await act(async () => {
      resolveFetch({ ok: true, status: 200, json: async () => [view()] });
      await vi.advanceTimersByTimeAsync(0);
    });

    // The adopted terminal state SURVIVES — no silent revert, no toast.
    expect(host.textContent).toContain("Terminé");
    expect(host.textContent).not.toContain("En cours ·");
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it("a router.refresh-driven props sync moves the diff baseline — the refreshed transition toasts nothing", async () => {
    pollSequence([[view({ status: "completed", canCancel: false })]]);
    await mountLive([view()]);

    // The launch/cancel action's router.refresh() re-renders the page with the
    // fresh server views — the sync effect adopts them AND the baseline.
    await act(async () => {
      root!.render(<GenerationLive views={[view({ status: "completed", canCancel: false })]} />);
    });
    await tick();

    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});

describe("GenerationLive composition (the UX-DR18 tab-order floor)", () => {
  let host: HTMLElement;
  let root: Root | null = null;
  const fetchMock = vi.fn();

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => [] });
    vi.stubGlobal("fetch", fetchMock);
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

  it("the composer `children` render BETWEEN the strip and the grid — never after the composer", async () => {
    await act(async () => {
      root = createRoot(host);
      root.render(
        <GenerationLive views={[view()]}>
          <div data-testid="composer">chips → slots → prompt → Generate</div>
        </GenerationLive>,
      );
    });

    const viewport = host.querySelector("[aria-live]")!;
    const strip = host.querySelector('section[aria-label="Suivi des générations en cours"]')!;
    const composer = host.querySelector('[data-testid="composer"]')!;
    const grid = host.querySelector('section[aria-label="Vos générations"]')!;

    // Document order: viewport → strip → composer → grid.
    expect(viewport.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(strip.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(composer.compareDocumentPosition(grid) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The announcement viewport stays polite (the single announcement point).
    expect(viewport.getAttribute("aria-live")).toBe("polite");
  });
});
