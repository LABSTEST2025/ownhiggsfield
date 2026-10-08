/**
 * Story 1.4 — balance pill UI: the four states rendered per the I/O matrix
 * (tooltips, 7 px success dot, warning icon+label, mono 12 px on surface with
 * a 1 px border), the whole pill as a Link to `/`, the accessible name (the
 * amount and « Solde bas » are announced, never hidden behind the tooltip),
 * the fixed refresh interval constant, and the extracted refresh driver
 * (mount fetch adoption, interval re-fetch, visibility gating, keep-last-state
 * on error, single-flight) — the driver runs headless, no DOM needed.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

vi.mock("@/app/actions/keys", () => ({
  balanceSnapshotAction: vi.fn(async () => ({ ok: true, data: null })),
}));

const { BalancePill, PILL_REFRESH_INTERVAL_MS, startBalanceRefreshLoop, pillRenderState, formatAsOf } = await import(
  "../src/components/balance-pill"
);
const { microUsd } = await import("../src/core/shared/micro-usd");

const NO_KEY_VIEW = null;

const VALUE_VIEW = {
  state: "value" as const,
  micros: microUsd(12_400_000),
  lowBalance: false,
  provider: "openrouter",
  label: "OpenRouter principal",
};

const LOW_VIEW = { ...VALUE_VIEW, micros: microUsd(950_000), lowBalance: true };

const WHOLE_VIEW = { ...VALUE_VIEW, micros: microUsd(12_000_000) };

const NOT_EXPOSED_VIEW = { state: "not-exposed" as const };

const UNAVAILABLE_VIEW = { state: "unavailable" as const };

const UNLIMITED_VIEW = {
  state: "unlimited" as const,
  provider: "openrouter",
  label: "OpenRouter principal",
};

function render(
  view:
    | typeof VALUE_VIEW
    | typeof NOT_EXPOSED_VIEW
    | typeof UNAVAILABLE_VIEW
    | typeof UNLIMITED_VIEW
    | null,
) {
  return renderToString(<BalancePill initialView={view} />);
}

describe("BalancePill (Story 1.4)", () => {
  it("exports the fixed refresh cadence (60 s)", () => {
    expect(PILL_REFRESH_INTERVAL_MS).toBe(60_000);
  });

  it("renders the no-key state before/without a fetch: dash + French tooltip", () => {
    const html = render(NO_KEY_VIEW);
    expect(html).toContain('href="/"');
    expect(html).toContain("Connectez une clé pour consulter votre solde.");
    expect(html).not.toContain("Solde ·");
  });

  it("renders the live balance: mono 12 px French dollars, 7 px success dot, value tooltip", () => {
    const html = render(VALUE_VIEW);
    expect(html).toMatch(/12,40\s\$/);
    expect(html).toContain("font-mono text-xs");
    expect(html).toContain("bg-surface");
    expect(html).toContain("border-border");
    expect(html).toContain("bg-status-success");
    expect(html).toContain("size-[7px]");
    expect(html).toContain("Solde · openrouter · OpenRouter principal");
    expect(html).not.toContain("Solde bas");
  });

  it("pins the whole-dollar balance display (shared formatUsd change): exact strings, no « ,00 » tail", () => {
    const html = render(WHOLE_VIEW);
    // Accessible name and display string both show « 12 $ » — the integral
    // branch of formatUsd (Story 2.3 golden « il manque 4 $ ») must not
    // regress the pill into « 12,00 $ ».
    expect(html).toMatch(/Solde · openrouter · OpenRouter principal · 12\s\$/);
    expect(html).toMatch(/12\s\$/);
    expect(html).not.toMatch(/12,00/);
  });

  it("renders the low-balance state with warning color + ⚠ icon + label (never color-only)", () => {
    const html = render(LOW_VIEW);
    // 0,95 $ — below the 1,00 $ threshold the real core mapping produces.
    expect(html).toMatch(/0,95\s\$/);
    expect(html).toContain("text-status-warning");
    expect(html).toContain("bg-status-warning");
    expect(html).toContain("⚠");
    expect(html).toContain("Solde bas");
    // The pill keeps its link role — still navigation to the Key panel.
    expect(html).toContain('href="/"');
  });

  it("renders the unlimited state (Story 6.1): « illimité » with the success dot + its tooltip — never empty, never « 0 »", () => {
    const html = render(UNLIMITED_VIEW);
    expect(html).toContain("illimité");
    expect(html).toContain("bg-status-success");
    expect(html).toContain("size-[7px]");
    expect(html).toContain("Solde illimité · openrouter · OpenRouter principal");
    // Unlimited is a money state, NOT a dash and NOT a zero.
    expect(html).not.toContain("Solde non exposé");
    expect(html).not.toContain("0,00");
  });

  it("renders the not-exposed state: dash + the provider tooltip", () => {
    const html = render(NOT_EXPOSED_VIEW);
    expect(html).toContain("Solde non exposé par ce fournisseur");
  });

  it("renders the unavailable state: dash + the retryable tooltip", () => {
    const html = render(UNAVAILABLE_VIEW);
    expect(html).toContain("Solde temporairement indisponible — réessayez dans un instant");
  });

  it("never renders usage counters on the pill (Story 6.1 — counters live in the key panel only)", () => {
    expect(render(VALUE_VIEW)).not.toContain("Usage :");
    expect(render(UNLIMITED_VIEW)).not.toContain("Usage :");
  });

  it("announces the amount in the accessible name (never hidden behind the tooltip)", () => {
    const value = render(VALUE_VIEW);
    expect(value).toMatch(/Solde · openrouter · OpenRouter principal · 12,40\s\$/);

    const low = render(LOW_VIEW);
    expect(low).toMatch(/Solde · openrouter · OpenRouter principal · 0,95\s\$ — Solde bas/);
  });
});

describe("staleness (Story 6.1 — last-known balance never blanked)", () => {
  it("pillRenderState: an unavailable refresh keeps the last known value displayed with its as-of timestamp", () => {
    const lastKnown = { view: VALUE_VIEW, at: 1_760_000_000_000 };
    const state = pillRenderState(UNAVAILABLE_VIEW, lastKnown);
    expect(state).toEqual({ view: VALUE_VIEW, stale: true, asOfMs: 1_760_000_000_000 });
  });

  it("pillRenderState: an unavailable refresh keeps the last known « illimité » too", () => {
    const state = pillRenderState(UNAVAILABLE_VIEW, { view: UNLIMITED_VIEW, at: 42 });
    expect(state).toEqual({ view: UNLIMITED_VIEW, stale: true, asOfMs: 42 });
  });

  it("pillRenderState: unavailable without a prior known value stays plain unavailable", () => {
    expect(pillRenderState(UNAVAILABLE_VIEW, null)).toEqual({
      view: UNAVAILABLE_VIEW,
      stale: false,
      asOfMs: null,
    });
  });

  it("pillRenderState: a live value/unlimited adoption is never marked stale", () => {
    const lastKnown = { view: VALUE_VIEW, at: 42 };
    expect(pillRenderState(VALUE_VIEW, lastKnown)).toEqual({
      view: VALUE_VIEW,
      stale: false,
      asOfMs: null,
    });
    expect(pillRenderState(UNLIMITED_VIEW, lastKnown)).toEqual({
      view: UNLIMITED_VIEW,
      stale: false,
      asOfMs: null,
    });
  });

  it("formatAsOf pins the French 24h clock shape (« HH:MM », client-only)", () => {
    expect(formatAsOf(new Date("2026-10-08T14:05:00Z").getTime())).toMatch(/^\d{2}:\d{2}$/);
  });
});

describe("startBalanceRefreshLoop (Story 1.4 — the pill's refresh driver)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function makeHarness(overrides: Partial<Parameters<typeof startBalanceRefreshLoop>[0]> = {}) {
    const fetchView = vi.fn(
      overrides.fetchView ?? (async () => ({ ok: true, data: VALUE_VIEW })),
    );
    const onAdopt = vi.fn();
    const loop = startBalanceRefreshLoop({
      fetchView: fetchView as Parameters<typeof startBalanceRefreshLoop>[0]["fetchView"],
      onAdopt,
      isVisible: overrides.isVisible ?? (() => true),
      intervalMs: overrides.intervalMs ?? 50,
    });
    return { fetchView, onAdopt, loop };
  }

  it("fetches on start and adopts the returned view", async () => {
    const { fetchView, onAdopt, loop } = makeHarness();
    await vi.waitFor(() => expect(fetchView).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(onAdopt).toHaveBeenCalledWith(VALUE_VIEW));
    loop.stop();
  });

  it("re-fetches on the interval while visible", async () => {
    vi.useFakeTimers();
    const { fetchView, loop } = makeHarness({ intervalMs: 50 });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchView).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(50);
    expect(fetchView).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(50);
    expect(fetchView).toHaveBeenCalledTimes(3);
    loop.stop();
  });

  it("does not fetch while the tab is hidden", async () => {
    vi.useFakeTimers();
    const { fetchView, loop } = makeHarness({ isVisible: () => false });
    await vi.advanceTimersByTimeAsync(100);
    expect(fetchView).not.toHaveBeenCalled();
    loop.stop();
  });

  it("keeps the last view when the fetch fails or throws, then retries on the interval", async () => {
    vi.useFakeTimers();
    let failing = true;
    const { fetchView, onAdopt, loop } = makeHarness({
      fetchView: async () => {
        if (failing) throw new Error("queue down");
        return { ok: true, data: NOT_EXPOSED_VIEW };
      },
      intervalMs: 50,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(onAdopt).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(50);
    expect(onAdopt).not.toHaveBeenCalled();
    failing = false;
    await vi.advanceTimersByTimeAsync(50);
    expect(onAdopt).toHaveBeenCalledWith(NOT_EXPOSED_VIEW);
    expect(fetchView).toHaveBeenCalledTimes(3);
    loop.stop();
  });

  it("keeps the last view when the fetch reports an action error", async () => {
    vi.useFakeTimers();
    const { onAdopt, loop } = makeHarness({
      fetchView: async () => ({ ok: false, error: "Session expirée. Reconnectez-vous." }),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(onAdopt).not.toHaveBeenCalled();
    loop.stop();
  });

  it("is single-flight: an overlapping trigger (visibility + interval) does not double-fetch", async () => {
    vi.useFakeTimers();
    let release: () => void = () => {};
    const gated = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { fetchView, loop } = makeHarness({
      fetchView: async () => {
        await gated;
        return { ok: true, data: VALUE_VIEW };
      },
      intervalMs: 50,
    });
    // The mount fetch is in flight; interval + visibility triggers must not
    // start a second fetch until it settles.
    await vi.advanceTimersByTimeAsync(100);
    expect(fetchView).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchView).toHaveBeenCalledTimes(1); // no duplicate while in flight
    await vi.advanceTimersByTimeAsync(50);
    expect(fetchView).toHaveBeenCalledTimes(2); // next interval tick fetches again
    loop.stop();
  });
});