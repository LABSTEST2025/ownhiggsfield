// @vitest-environment happy-dom
/**
 * Story 3.6 — the projects manager (UX-DR14 idiom, mounted): create flow
 * (one createProjectAction call with the typed name, refresh, no toast),
 * inline rename (per-row form — the key-panel pattern — pending `disabled`),
 * the two-step delete (« Supprimer » → « Confirmer »), and the French error
 * surfacing via role="alert" with no refresh. Success is toast-free — the
 * refreshed row IS the confirmation.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@/app/actions/generations", () => ({
  createProjectAction: vi.fn(),
  renameProjectAction: vi.fn(),
  deleteProjectAction: vi.fn(),
}));
vi.mock("next/navigation", () => {
  const routerMocks = { refresh: vi.fn(), push: vi.fn() };
  (globalThis as { __routerMocks?: unknown }).__routerMocks = routerMocks;
  return { useRouter: () => routerMocks };
});

function routerMocks(): { refresh: ReturnType<typeof vi.fn>; push: ReturnType<typeof vi.fn> } {
  return (globalThis as { __routerMocks?: { refresh: ReturnType<typeof vi.fn>; push: ReturnType<typeof vi.fn> } })
    .__routerMocks!;
}

const { ProjectsManager } = await import("../src/components/projects-manager");
const {
  createProjectAction,
  renameProjectAction,
  deleteProjectAction,
} = await import("@/app/actions/generations");
import type { ProjectRecord } from "../src/ports/projects.port";

function project(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  return {
    id: "proj-1",
    userId: "user-1",
    name: "Série TikTok printemps",
    createdAt: new Date("2026-10-04T09:00:00Z").toISOString(),
    ...overrides,
  };
}

describe("ProjectsManager mounted (Story 3.6, UX-DR14)", () => {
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
    vi.mocked(createProjectAction).mockReset();
    vi.mocked(renameProjectAction).mockReset();
    vi.mocked(deleteProjectAction).mockReset();
    routerMocks().refresh.mockReset();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });

  async function mount(projects: ProjectRecord[] = [project()]) {
    await act(async () => {
      root = createRoot(host);
      root!.render(<ProjectsManager projects={projects} />);
    });
  }

  function typeInto(input: HTMLInputElement, value: string) {
    // Controlled input: React's value tracker must NOT see the direct setter —
    // write through the prototype setter, then dispatch the input event.
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    act(() => {
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function submit(form: HTMLFormElement) {
    return act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(routerMocks().refresh).toHaveBeenCalled());
    });
  }

  it("renders the create form and one row per project with rename/delete controls", async () => {
    await mount([project(), project({ id: "proj-2", name: "Alpha clips" })]);

    expect(host.querySelector('section[aria-label="Projets"]')).not.toBeNull();
    expect(host.textContent).toContain("Nouveau projet");
    expect(host.textContent).toContain("Série TikTok printemps");
    expect(host.textContent).toContain("Alpha clips");
    expect(
      [...host.querySelectorAll("button")].filter((button) => button.textContent === "Renommer"),
    ).toHaveLength(2);
    expect(
      [...host.querySelectorAll("button")].filter((button) => button.textContent === "Supprimer"),
    ).toHaveLength(2);
    // The rename input honours the 64-cap at the source too.
    const createInput = host.querySelector('input[placeholder="ex. Série TikTok printemps"]');
    expect(createInput?.getAttribute("maxlength")).toBe("64");
  });

  it("the create flow calls createProjectAction ONCE with the typed name and refreshes — toast-free", async () => {
    vi.mocked(createProjectAction).mockResolvedValue({ ok: true, data: { id: "proj-new" } });
    await mount([]);

    const input = host.querySelector('input[placeholder="ex. Série TikTok printemps"]')!;
    typeInto(input as HTMLInputElement, "Nouveau projet");
    const form = input.closest("form")!;

    await submit(form);

    expect(vi.mocked(createProjectAction)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createProjectAction)).toHaveBeenCalledWith("Nouveau projet");
    expect(routerMocks().refresh).toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("a failed create surfaces the action's French copy via role=alert — no refresh", async () => {
    vi.mocked(createProjectAction).mockResolvedValue({
      ok: false,
      error: "Donnez un nom au projet (ex. « Série TikTok printemps »).",
    });
    await mount([]);

    const input = host.querySelector('input[placeholder="ex. Série TikTok printemps"]')!;
    typeInto(input as HTMLInputElement, "   ");
    const form = input.closest("form")!;

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await vi.waitFor(() => expect(vi.mocked(createProjectAction)).toHaveBeenCalledTimes(1));
    });

    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Donnez un nom au projet");
    expect(routerMocks().refresh).not.toHaveBeenCalled();
  });

  it("the inline rename follows the key-panel idiom: per-row form, pending disabled, refresh on save", async () => {
    vi.mocked(renameProjectAction).mockResolvedValue({ ok: true, data: { id: "proj-1" } });
    let resolveRename: ((value: { ok: boolean; data?: { id: string } }) => void) | undefined;
    vi.mocked(renameProjectAction).mockImplementation(
      () => new Promise((resolve) => (resolveRename = resolve)),
    );
    await mount();

    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Renommer")!
        .click();
    });

    // THE per-row form (UX-DR14): the row switched to an inline form.
    const form = host.querySelector('form[aria-label="Renommer le projet"]')!;
    expect(form).not.toBeNull();
    const input = form.querySelector('input[aria-label="Nouveau nom du projet"]')!;
    expect((input as HTMLInputElement).value).toBe("Série TikTok printemps");
    typeInto(input as HTMLInputElement, "Série TikTok été");

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await vi.waitFor(() => expect(vi.mocked(renameProjectAction)).toHaveBeenCalledTimes(1));
    });

    // The pending save button renders `disabled` while in flight.
    const save = [...form.querySelectorAll("button")].find(
      (button) => button.textContent === "Enregistrer",
    )!;
    expect(save.hasAttribute("disabled")).toBe(true);

    await act(async () => {
      resolveRename!({ ok: true, data: { id: "proj-1" } });
    });
    expect(vi.mocked(renameProjectAction)).toHaveBeenCalledWith("proj-1", "Série TikTok été");
    expect(routerMocks().refresh).toHaveBeenCalled();
  });

  it("a failed rename surfaces the French copy inline and keeps the form open — no refresh", async () => {
    vi.mocked(renameProjectAction).mockResolvedValue({
      ok: false,
      error: "Le nom du projet est trop long (64 caractères maximum).",
    });
    await mount();

    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Renommer")!
        .click();
    });
    const form = host.querySelector('form[aria-label="Renommer le projet"]')!;
    typeInto(form.querySelector('input[aria-label="Nouveau nom du projet"]')!, "x".repeat(65));

    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await vi.waitFor(() => expect(vi.mocked(renameProjectAction)).toHaveBeenCalledTimes(1));
    });

    expect(host.querySelector('[role="alert"]')?.textContent).toContain("trop long");
    expect(routerMocks().refresh).not.toHaveBeenCalled();
    // The form stays open for the correction.
    expect(host.querySelector('form[aria-label="Renommer le projet"]')).not.toBeNull();
  });

  it("the delete is TWO-STEP: « Supprimer » reveals « Confirmer », the confirm calls the action and refreshes", async () => {
    vi.mocked(deleteProjectAction).mockResolvedValue({ ok: true, data: true });
    await mount();

    // Step one only arms the confirm — NO action call.
    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Supprimer")!
        .click();
    });
    expect(vi.mocked(deleteProjectAction)).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Supprimer ce projet ?");

    // Step two executes.
    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Confirmer")!
        .click();
    });
    await act(async () => {
      await vi.waitFor(() => expect(vi.mocked(deleteProjectAction)).toHaveBeenCalledTimes(1));
    });

    expect(vi.mocked(deleteProjectAction)).toHaveBeenCalledWith("proj-1");
    expect(routerMocks().refresh).toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("the two-step delete can be cancelled without any action call", async () => {
    await mount();

    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Supprimer")!
        .click();
    });
    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Annuler")!
        .click();
    });

    expect(vi.mocked(deleteProjectAction)).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("Supprimer ce projet ?");
    expect(
      [...host.querySelectorAll("button")].filter((button) => button.textContent === "Supprimer"),
    ).toHaveLength(1);
  });

  it("a failed delete surfaces the French copy via role=alert — no refresh", async () => {
    vi.mocked(deleteProjectAction).mockResolvedValue({ ok: false, error: "Projet introuvable." });
    await mount();

    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Supprimer")!
        .click();
    });

    await act(async () => {
      [...host.querySelectorAll("button")]
        .find((button) => button.textContent === "Confirmer")!
        .click();
    });
    await act(async () => {
      await vi.waitFor(() => expect(vi.mocked(deleteProjectAction)).toHaveBeenCalledTimes(1));
    });

    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Projet introuvable.");
    expect(routerMocks().refresh).not.toHaveBeenCalled();
  });
});
