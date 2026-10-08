// @vitest-environment happy-dom
/**
 * Story 6.1 — the REAL BalancePill mounted: the last-known adoption wiring
 * (`onAdopt` records the value/unlimited view + its client adoption time)
 * only runs in a DOM — renderToString never executes effects, so a reverted
 * `onAdopt` would blank the balance on a failed refresh with every SSR pin
 * green. The staleness AC ("the last known balance stays displayed with its
 * as-of timestamp") is pinned here at the component.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("@/app/actions/keys", () => ({
  balanceSnapshotAction: vi.fn(),
}));

const { BalancePill } = await import("../src/components/balance-pill");
const { balanceSnapshotAction } = await import("@/app/actions/keys");
const { microUsd } = await import("../src/core/shared/micro-usd");

const VALUE_VIEW = {
  state: "value" as const,
  micros: microUsd(12_400_000),
  lowBalance: false,
  provider: "openrouter",
  label: "OpenRouter principal",
};

let host: HTMLElement;
let root: Root | null = null;

beforeEach(() => {
  vi.mocked(balanceSnapshotAction).mockReset();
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

describe("BalancePill mounted (the last-known adoption wiring, happy-dom)", () => {
  it("a failed refresh AFTER a value adoption keeps the amount displayed with its as-of timestamp", async () => {
    vi.mocked(balanceSnapshotAction)
      .mockResolvedValueOnce({ ok: true, data: VALUE_VIEW })
      .mockResolvedValue({ ok: false, error: "Session expirée. Reconnectez-vous." });

    await act(async () => {
      root = createRoot(host);
      root.render(<BalancePill />);
    });
    // First adoption landed: the amount renders live.
    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toContain("12,40"));
    });
    expect(host.textContent).not.toContain("à ");

    // The refresh now fails — trigger it via the visibility wake (the same
    // re-fetch path the driver pins); the interval alone would wait 60 s.
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    // The last known amount must stay, decorated.
    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toContain("à "));
    });
    expect(host.textContent).toContain("12,40");
    expect(host.textContent).toMatch(/à \d{2}:\d{2}/);
    // Never blanked to the plain unavailable dash, and the retry context is
    // kept in the tooltip (stale figure explained, not presented as live).
    expect(host.querySelector('[title*="réessayez"]')).not.toBeNull();
  });

  it("a failed refresh AFTER an « illimité » adoption keeps « illimité » with its timestamp", async () => {
    vi.mocked(balanceSnapshotAction)
      .mockResolvedValueOnce({
        ok: true,
        data: { state: "unlimited", provider: "openrouter", label: "OpenRouter principal" },
      })
      .mockRejectedValue(new Error("network down"));

    await act(async () => {
      root = createRoot(host);
      root.render(<BalancePill />);
    });
    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toContain("illimité"));
    });

    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      await vi.waitFor(() => expect(host.textContent).toMatch(/illimité\s*·\s*à \d{2}:\d{2}/));
    });
    expect(host.textContent).toContain("illimité");
  });
});
