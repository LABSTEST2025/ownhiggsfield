// @vitest-environment happy-dom
/**
 * Story 6.1 — the REAL KeyPanel mounted: the effect wiring (shared
 * `startBalanceRefreshLoop` → `keyMoneySnapshotAction` → per-row money +
 * usage counters) only runs in a DOM, never under renderToString. The loop
 * is the shared balance-pill driver (reuse, not duplication) fed the (mocked)
 * real action; the per-row staleness/copy idiom is pinned in
 * tests/key-panel.test.tsx over the pure helpers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

import type { SafeKeyRecord } from "../src/ports/key-store.port";

const ACTIVE_KEY: SafeKeyRecord = {
  id: "key-1",
  provider: "openrouter",
  label: "OpenRouter principal",
  last4: "a1b2",
  status: "active",
  lastTestCode: null,
  createdAt: new Date("2026-10-03T12:00:00Z").toISOString(),
};

vi.mock("../src/app/actions/keys", () => ({
  addKeyAction: vi.fn(),
  renameKeyAction: vi.fn(),
  deleteKeyAction: vi.fn(),
  keysSnapshotAction: vi.fn(async () => ({ keys: [ACTIVE_KEY] })),
  keyMoneySnapshotAction: vi.fn(async () => ({
    ok: true,
    data: [
      {
        keyId: "key-1",
        money: {
          state: "unlimited",
          usage: { allTime: 2_500_000, daily: 800_000, weekly: 1_900_000, monthly: 2_500_000 },
        },
      },
    ],
  })),
}));

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));

vi.mock("../src/components/balance-pill", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/components/balance-pill")>();
  return { ...actual, startBalanceRefreshLoop: vi.fn(actual.startBalanceRefreshLoop) };
});

const { KeyPanel } = await import("../src/components/key-panel");
const { startBalanceRefreshLoop } = await import("../src/components/balance-pill");
const { microUsd } = await import("../src/core/shared/micro-usd");
const { keyMoneySnapshotAction } = await import("../src/app/actions/keys");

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

describe("KeyPanel mounted (the money wiring, happy-dom)", () => {
  it("mount-fetch adopts the per-key money: « illimité » row + the counters line (key panel only)", async () => {
    await act(async () => {
      root = createRoot(host);
      root.render(<KeyPanel initialKeys={[ACTIVE_KEY]} />);
    });

    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toContain("illimité"));
    });
    expect(host.textContent).toContain("Usage : 2,50\u00A0$ · jour 0,80\u00A0$ / semaine 1,90\u00A0$ / mois 2,50\u00A0$");

    // The wiring is the shared loop fed a fetch that drives the (mocked)
    // real action — no duplicated refresh logic in the panel. The fetch
    // itself is exercised behaviorally by the adoption below.
    expect(startBalanceRefreshLoop).toHaveBeenCalledTimes(1);
    expect(startBalanceRefreshLoop).toHaveBeenCalledWith(
      expect.objectContaining({
        fetchView: expect.any(Function),
        onAdopt: expect.any(Function),
      }),
    );
  });

  it("a failed refresh AFTER a successful adoption keeps the row's money with its timestamp (AC 4)", async () => {
    const mocked = vi.mocked(keyMoneySnapshotAction);
    mocked
      .mockResolvedValueOnce({
        ok: true,
        data: [
          {
            keyId: "key-1",
            money: {
              state: "unlimited",
              usage: { allTime: microUsd(2_500_000), daily: microUsd(800_000), weekly: microUsd(1_900_000), monthly: microUsd(2_500_000) },
            },
          },
        ],
      })
      .mockRejectedValue(new Error("network down"));

    await act(async () => {
      root = createRoot(host);
      root.render(<KeyPanel initialKeys={[ACTIVE_KEY]} />);
    });
    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toContain("illimité"));
    });

    // The refresh now fails — trigger it via the visibility wake.
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toMatch(/illimité\s*·\s*à \d{2}:\d{2}/));
    });
    expect(host.textContent).toContain("Usage : 2,50\u00A0$");
  });
});
