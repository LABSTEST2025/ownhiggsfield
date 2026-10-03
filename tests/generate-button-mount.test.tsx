// @vitest-environment happy-dom
/**
 * Story 2.3 — the REAL GenerateButton mounted: the effect wiring (shared
 * `startBalanceRefreshLoop` → `balanceSnapshotAction` → onAdopt → gating)
 * only runs in a DOM, never under renderToString. The loop is the shared
 * balance-pill idiom, wrapped (not reimplemented) so the wiring call is
 * assertable; the real action module is mocked, never called live.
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
      lowBalance: true,
      provider: "openrouter",
      label: "OpenRouter principal",
    },
  })),
}));

vi.mock("@/components/balance-pill", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/components/balance-pill")>();
  return { ...actual, startBalanceRefreshLoop: vi.fn(actual.startBalanceRefreshLoop) };
});

const { GenerateButton } = await import("../src/components/generate-button");
const { startBalanceRefreshLoop } = await import("../src/components/balance-pill");
const { balanceSnapshotAction } = await import("../src/app/actions/keys");

const PRICED_5 = { kind: "priced" as const, micros: microUsd(5_000_000) }; // 5,00 $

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
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

describe("GenerateButton mounted (the effect wiring, happy-dom)", () => {
  it("mount-fetch adopts the balance through the shared loop: 5,00 $ estimate vs 1,00 $ balance disables with « il manque 4 $ »", async () => {
    await act(async () => {
      root = createRoot(host);
      root.render(<GenerateButton estimate={PRICED_5} />);
    });

    // The loop's mount fetch adopts the value view (1,00 $) → gating applies
    // (already flushed by the mount act when the mocked fetch is immediate).
    await act(async () => {
      await vi.waitFor(() =>
        expect(host.querySelector("button")!.hasAttribute("disabled")).toBe(true),
      );
    });
    expect(host.querySelector("button")!.textContent).toMatch(/il manque 4\s\$/);

    // The wiring is the shared idiom fed the (mocked) real action import —
    // no duplicated loop logic in the button.
    expect(startBalanceRefreshLoop).toHaveBeenCalledTimes(1);
    expect(startBalanceRefreshLoop).toHaveBeenCalledWith({
      fetchView: balanceSnapshotAction,
      onAdopt: expect.any(Function),
    });
  });
});