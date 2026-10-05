// @vitest-environment happy-dom
/**
 * Story 2.5 — the REAL ParameterChips mounted: the wired launch click (the
 * review-pass-2 gap — dropping `onLaunch` would revert the button to the
 * deliberately inert Story 2.3 state with every suite green). The lifted
 * state is driven through the REAL textarea (native value setter + input
 * event); clicking Générer calls the server action with the collected
 * prompt/modelId/params/references, clears the bar on success and refreshes
 * the server grid; a rejection keeps the prompt and surfaces the French
 * message (role=alert). The actions are mocked — never called live.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import { microUsd } from "../src/core/shared/micro-usd";

vi.mock("@/app/actions/keys", () => ({
  balanceSnapshotAction: vi.fn(async () => ({
    ok: true,
    data: {
      state: "value",
      micros: 1_000_000,
      lowBalance: false,
      provider: "openrouter",
      label: "OpenRouter principal",
    },
  })),
}));

vi.mock("@/app/actions/generations", () => ({
  launchGenerationAction: vi.fn(async () => ({ ok: true, data: { id: "gen-1" } })),
  cancelGenerationAction: vi.fn(async () => ({ ok: true, data: true })),
}));

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn() }),
}));

const { ParameterChips } = await import("../src/components/parameter-chips");
const { launchGenerationAction } = await import("@/app/actions/generations");
import type { CatalogModelRow, ParameterSchema } from "../src/ports/catalog.port";

const MODEL: CatalogModelRow = {
  provider: "openrouter",
  providerModelId: "openrouter/z-image-fixture",
  label: "Z-Image Fixture",
  modality: "image",
  priceMicroUsd: microUsd(10_000),
  parameterSurface: null,
};
const SCHEMA: ParameterSchema = {
  fields: [
    { id: "ratio", label: "Ratio", kind: "select", options: ["1:1", "16:9"], default: "1:1" },
    { id: "output_count", label: "Nombre d'images", kind: "number", min: 1, max: 4, default: 1 },
  ],
};

let host: HTMLElement;
let root: Root | null = null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  host.remove();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

function typePrompt(text: string): void {
  const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Prompt"]')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  act(() => {
    setter.call(textarea, text);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function generateButton(): HTMLButtonElement {
  return Array.from(host.querySelectorAll("button")).find((candidate) =>
    candidate.textContent?.includes("Générer"),
  )!;
}

describe("ParameterChips mounted — the wired launch click (happy-dom)", () => {
  it("Générer collects the lifted state into the action, clears the bar, refreshes the grid", async () => {
    await act(async () => {
      root = createRoot(host);
      root.render(<ParameterChips models={[MODEL]} schemas={{ [MODEL.providerModelId]: SCHEMA }} />);
    });

    typePrompt("Un chat astronaute");
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Prompt"]')!.value).toBe(
      "Un chat astronaute",
    );

    await act(async () => {
      generateButton().click();
      await vi.waitFor(() => expect(vi.mocked(launchGenerationAction)).toHaveBeenCalledTimes(1));
    });

    expect(vi.mocked(launchGenerationAction)).toHaveBeenCalledWith({
      prompt: "Un chat astronaute",
      modelId: MODEL.providerModelId,
      // effectiveParams filled the schema defaults server-side (AD-10).
      params: { ratio: "1:1", output_count: 1 },
      references: [],
    });
    // Success: the bar clears and the server grid refreshes.
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Prompt"]')!.value).toBe("");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("a launch rejection keeps the prompt and surfaces the French message (role=alert)", async () => {
    vi.mocked(launchGenerationAction).mockResolvedValueOnce({
      ok: false,
      error: "Ajoutez une clé OpenRouter pour générer.",
    });
    await act(async () => {
      root = createRoot(host);
      root.render(<ParameterChips models={[MODEL]} schemas={{ [MODEL.providerModelId]: SCHEMA }} />);
    });
    typePrompt("Un chat astronaute");
    await act(async () => {
      generateButton().click();
      await vi.waitFor(() => expect(vi.mocked(launchGenerationAction)).toHaveBeenCalledTimes(1));
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Ajoutez une clé OpenRouter pour générer.",
    );
    // The prompt survives a rejection — the operator retypes nothing.
    expect(host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Prompt"]')!.value).toBe(
      "Un chat astronaute",
    );
    expect(refresh).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Story 3.4 — the launch payload split: a prefilled REUSED slot rides the
// reuse triple (kind: "reuse"), never base64; File entries keep the upload
// payload byte-for-byte.
// ---------------------------------------------------------------------------

describe("ParameterChips mounted — the reuse launch payload (Story 3.4)", () => {
  it("a prefilled reused slot collects into the reuse payload — no base64, no client fetch", async () => {
    await act(async () => {
      root = createRoot(host);
      root.render(
        <ParameterChips
          models={[MODEL]}
          schemas={{ [MODEL.providerModelId]: SCHEMA }}
          initialPrompt="un chat astronaute"
          initialReferences={{
            depart: {
              url: "https://signed/references/user-1/gen-src/depart.png",
              contentType: "image/png",
              sourceGenerationId: "gen-src",
              sourceKey: "references/user-1/gen-src/depart.png",
            },
            fin: null,
            personnage: null,
            style: null,
          }}
        />,
      );
    });

    await act(async () => {
      generateButton().click();
      await vi.waitFor(() => expect(vi.mocked(launchGenerationAction)).toHaveBeenCalledTimes(1));
    });

    expect(vi.mocked(launchGenerationAction)).toHaveBeenCalledWith({
      prompt: "un chat astronaute",
      modelId: MODEL.providerModelId,
      params: { ratio: "1:1", output_count: 1 },
      references: [
        {
          kind: "reuse",
          slot: "depart",
          sourceGenerationId: "gen-src",
          sourceKey: "references/user-1/gen-src/depart.png",
          contentType: "image/png",
        },
      ],
    });
  });
});
