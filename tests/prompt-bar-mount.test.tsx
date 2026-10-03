// @vitest-environment happy-dom
/**
 * Story 2.4 — the REAL PromptBar mounted: paste/drop/file-change wiring only
 * runs in a DOM. Events are dispatched on the mounted tree (clipboardData /
 * dataTransfer stubbed with the files — the acceptance decision is the pure
 * core `acceptReference`), object URLs are spied so the revoke-on-replace
 * and revoke-on-unmount lifecycle is asserted, never the real upload path.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const { PromptBar, filesFromTransfer } = await import(
  "../src/components/prompt-bar"
);

const PNG = () => new File(["png-bytes"], "ref.png", { type: "image/png" });
const TXT = () => new File(["text"], "note.txt", { type: "text/plain" });

let host: HTMLElement;
let root: Root | null = null;
let urlCounter = 0;
let createdUrls: string[] = [];
const revokeObjectURL = vi.fn();
const createObjectURL = vi.fn(() => {
  const url = `blob:mock-${(urlCounter += 1)}`;
  createdUrls.push(url);
  return url;
});

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  createdUrls = [];
  urlCounter = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(createObjectURL);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(revokeObjectURL);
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

function mount() {
  return act(async () => {
    root = createRoot(host);
    root.render(
      <PromptBar>
        <button type="button">Générer</button>
      </PromptBar>,
    );
  });
}

function slot(label: string): HTMLElement {
  const element = host.querySelector(`[aria-label="Référence ${label}"]`);
  if (!(element instanceof HTMLElement)) throw new Error(`slot ${label} not found`);
  return element;
}

function fire(element: Element, type: string, transfer: { files: File[] }) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, type === "paste" ? "clipboardData" : "dataTransfer", {
    value: transfer,
  });
  act(() => {
    element.dispatchEvent(event);
  });
}

function counterText(): string {
  const counters = Array.from(host.querySelectorAll("span")).filter((span) =>
    span.textContent?.includes("références"),
  );
  return counters.map((span) => span.textContent!.trim()).join(" | ");
}

describe("PromptBar mounted (the event wiring, happy-dom)", () => {
  it("untargeted image paste on the textarea routes to the first empty slot (Départ)", async () => {
    await mount();
    fire(host.querySelector("textarea")!, "paste", { files: [PNG()] });

    const depart = slot("Départ");
    expect(depart.querySelector("img")?.getAttribute("alt")).toBe("Référence Départ — ref.png");
    expect(depart.textContent).toContain("ref.png");
    expect(depart.className).toContain("bg-raised");
    expect(counterText()).toContain("1 / 4 références");
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("a drop onto a filled slot replaces it — the old object URL is revoked", async () => {
    await mount();
    fire(slot("Fin"), "drop", { files: [PNG()] });
    fire(slot("Fin"), "drop", { files: [new File(["b"], "other.jpg", { type: "image/jpeg" })] });

    const fin = slot("Fin");
    expect(fin.textContent).toContain("other.jpg");
    expect(fin.querySelector("img")?.getAttribute("alt")).toBe("Référence Fin — other.jpg");
    expect(counterText()).toContain("1 / 4 références");
    // Replace revokes the first URL; one object URL remains live.
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:mock-1");
    expect(createdUrls).toHaveLength(2);
  });

  it("a non-image pasted at a slot is rejected in French at the slot, state unchanged", async () => {
    await mount();
    const depart = slot("Départ");
    fire(depart, "paste", { files: [TXT()] });

    const message = depart.querySelector("#depart-rejection");
    expect(message?.textContent).toContain("Seules les images sont acceptées.");
    // Icon + text, never color-only; programmatically associated with the
    // focusable slot via aria-describedby.
    expect(message?.textContent).toContain("⚠");
    expect(depart.getAttribute("aria-describedby")).toBe("depart-rejection");
    expect(depart.querySelector("img")).toBeNull();
    expect(counterText()).toContain("0 / 4 références");
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("paste with all slots filled and no slot focus: count rejection near the slots, no slot changes", async () => {
    await mount();
    for (const label of ["Départ", "Fin", "Personnage", "Style"]) {
      fire(slot(label), "drop", {
        files: [new File(["x"], `${label.toLowerCase()}.png`, { type: "image/png" })],
      });
    }
    expect(counterText()).toContain("4 / 4 références");
    const createdBefore = createdUrls.length;

    fire(host.querySelector("textarea")!, "paste", { files: [PNG()] });

    expect(host.querySelector("#prompt-bar-rejection")?.textContent).toContain(
      "Aucun emplacement libre : les 4 références sont déjà utilisées.",
    );
    // The textarea references the explanation (keyboard-readable).
    expect(host.querySelector("textarea")?.getAttribute("aria-describedby")).toBe(
      "prompt-bar-rejection",
    );
    expect(counterText()).toContain("4 / 4 références");
    expect(createdUrls).toHaveLength(createdBefore);
  });

  it("the « + Ajouter » picker fills its slot through the file input change", async () => {
    await mount();
    const button = Array.from(host.querySelectorAll("button")).find((candidate) =>
      candidate.textContent === "+ Ajouter",
    );
    button!.click();
    // The clicked button is Départ's: ITS input must be the one opened.
    const input = slot("Départ").querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("picker not found");
    Object.defineProperty(input, "files", { value: [PNG()], configurable: true });
    fire(input, "change", { files: [PNG()] });

    const depart = slot("Départ");
    expect(depart.querySelector("img")?.getAttribute("alt")).toBe("Référence Départ — ref.png");
    expect(counterText()).toContain("1 / 4 références");
  });

  it("a filled slot keeps its keyboard path: « Remplacer » opens the same picker", async () => {
    await mount();
    fire(slot("Fin"), "drop", { files: [PNG()] });
    const replace = Array.from(slot("Fin").querySelectorAll("button")).find(
      (candidate) => candidate.textContent === "Remplacer",
    );
    expect(replace).toBeDefined();
    replace!.click();
    const input = slot("Fin").querySelector('input[type="file"]');
    if (!(input instanceof HTMLInputElement)) throw new Error("picker not found");
    Object.defineProperty(input, "files", {
      value: [new File(["b"], "picked.jpg", { type: "image/jpeg" })],
      configurable: true,
    });
    fire(input, "change", { files: [new File(["b"], "picked.jpg", { type: "image/jpeg" })] });

    expect(slot("Fin").querySelector("img")?.getAttribute("alt")).toBe("Référence Fin — picked.jpg");
  });

  it("a non-image pasted on the textarea with all slots full shows the TYPE message, not the count one", async () => {
    await mount();
    for (const label of ["Départ", "Fin", "Personnage", "Style"]) {
      fire(slot(label), "drop", {
        files: [new File(["x"], `${label.toLowerCase()}.png`, { type: "image/png" })],
      });
    }
    fire(host.querySelector("textarea")!, "paste", { files: [TXT()] });

    const message = host.querySelector("#prompt-bar-rejection")?.textContent ?? "";
    expect(message).toContain("Seules les images sont acceptées.");
    expect(message).not.toContain("Aucun emplacement libre");
  });

  it("typing updates the prompt value (controlled textarea wiring)", async () => {
    await mount();
    const textarea = host.querySelector("textarea") as HTMLTextAreaElement;
    textarea.value = "un prompt";
    act(() => {
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(textarea.value).toBe("un prompt");
  });

  it("dragover shows the drop-target state on the hovered slot only", async () => {
    await mount();
    fire(slot("Personnage"), "dragover", { files: [] });
    expect(slot("Personnage").className).toContain("border-border-interactive-hover");
    expect(slot("Départ").className).not.toContain("border-border-interactive-hover");
    fire(slot("Personnage"), "drop", { files: [PNG()] });
    expect(slot("Personnage").className).not.toContain("border-border-interactive-hover");
  });

  it("unmount revokes every live object URL", async () => {
    await mount();
    fire(host.querySelector("textarea")!, "paste", { files: [PNG()] });
    fire(slot("Fin"), "drop", { files: [PNG()] });
    const live = [...createdUrls];
    expect(live).toHaveLength(2);

    act(() => root!.unmount());
    root = null;
    for (const url of live) expect(revokeObjectURL).toHaveBeenCalledWith(url);
  });

  it("the event adapter extracts the files from a transfer, tolerating null", () => {
    const file = PNG();
    expect(filesFromTransfer({ files: [file] } as unknown as DataTransfer)).toEqual([file]);
    expect(filesFromTransfer(null)).toEqual([]);
  });

  it("extra files in a drop route through the untargeted path (first empty slots)", async () => {
    await mount();
    fire(slot("Personnage"), "drop", {
      files: [
        new File(["a"], "one.png", { type: "image/png" }),
        new File(["b"], "two.png", { type: "image/png" }),
        new File(["c"], "three.png", { type: "image/png" }),
      ],
    });

    // Personnage targeted first; the leftovers fill Départ and Fin in order.
    expect(slot("Personnage").querySelector("img")?.getAttribute("alt")).toBe(
      "Référence Personnage — one.png",
    );
    expect(slot("Départ").querySelector("img")?.getAttribute("alt")).toBe("Référence Départ — two.png");
    expect(slot("Fin").querySelector("img")?.getAttribute("alt")).toBe("Référence Fin — three.png");
    expect(counterText()).toContain("3 / 4 références");
  });
});
