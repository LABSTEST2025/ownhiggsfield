/**
 * Story 2.3 — Generate button: the label/gating/warning matrix per the I/O
 * table, pinned through the extracted pure `generateButtonModel` and SSR
 * renders of the view-injected `GenerateButtonDisplay` (house idiom: pure
 * helper units + renderToString markup pins). The balance refresh loop is
 * the shared `startBalanceRefreshLoop` from the balance pill — its behaviors
 * are pinned once in tests/balance-pill.test.tsx and are NOT duplicated here
 * (the button reuses, never re-derives). The real action is never called in
 * tests; the module import is mocked like the balance-pill test does.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

vi.mock("@/app/actions/keys", () => ({
  balanceSnapshotAction: vi.fn(async () => ({ ok: true, data: null })),
}));

const {
  generateButtonModel,
  GenerateButtonDisplay,
  GenerateButton,
} = await import("../src/components/generate-button");
const { microUsd } = await import("../src/core/shared/micro-usd");
const { LOW_BALANCE_THRESHOLD_MICRO_USD } = await import("../src/core/keys");

const PRICED_019 = { kind: "priced" as const, micros: microUsd(19_000) }; // 0,019 $
const PRICED_5 = { kind: "priced" as const, micros: microUsd(5_000_000) }; // 5,00 $
const UNPRICED = { kind: "unpriced" as const } as const;

const BALANCE_12_40 = {
  state: "value" as const,
  micros: microUsd(12_400_000),
  lowBalance: false,
  provider: "openrouter",
  label: "OpenRouter principal",
};
const BALANCE_0_95 = { ...BALANCE_12_40, micros: microUsd(950_000), lowBalance: true };
const BALANCE_1_00 = { ...BALANCE_12_40, micros: microUsd(LOW_BALANCE_THRESHOLD_MICRO_USD) };
const NOT_EXPOSED = { state: "not-exposed" as const } as const;
const UNAVAILABLE = { state: "unavailable" as const } as const;
const NO_KEY = { state: "no-key" as const } as const;
const UNLIMITED = {
  state: "unlimited" as const,
  provider: "openrouter",
  label: "OpenRouter principal",
} as const;

describe("generateButtonModel (the I/O matrix, pure)", () => {
  it("priced model, balance covers the job: enabled « Générer · 0,019 $ », no warning", () => {
    expect(generateButtonModel(PRICED_019, BALANCE_12_40)).toEqual({
      disabled: false,
      label: "Générer",
      mono: expect.stringMatching(/^0,019\s\$$/),
      warning: false,
    });
  });

  it("estimate exceeds the balance: disabled with the shortfall « il manque 4 $ » (spec golden)", () => {
    // 5,00 $ estimate against a 1,00 $ balance — the shortfall is « 4 $ ».
    expect(generateButtonModel(PRICED_5, BALANCE_1_00)).toEqual({
      disabled: true,
      label: "Générer",
      mono: expect.stringMatching(/^il manque 4\s\$$/),
      warning: false,
    });
  });

  it("low balance below the core threshold but covering the job: enabled + warning", () => {
    const model = generateButtonModel(PRICED_019, BALANCE_0_95);
    expect(model.disabled).toBe(false);
    expect(model.warning).toBe(true);
    // Exactly at the threshold is NOT low (the core constant is the floor).
    expect(generateButtonModel(PRICED_019, BALANCE_1_00).warning).toBe(false);
  });

  it("balance not comparable (no-key/unlimited/not-exposed/unavailable/null): enabled with the estimate only", () => {
    // Story 6.1: unlimited joins the not-comparable branch — an unlimited
    // balance cannot prove an estimate is covered, so it never gates or disables.
    for (const view of [NO_KEY, UNLIMITED, NOT_EXPOSED, UNAVAILABLE, null]) {
      expect(generateButtonModel(PRICED_019, view)).toEqual({
        disabled: false,
        label: "Générer",
        mono: expect.stringMatching(/^0,019\s\$$/),
        warning: false,
      });
    }
  });

  it("unpriced model: disabled « Prix indisponible », no cost segment, no warning", () => {
    expect(generateButtonModel(UNPRICED, BALANCE_12_40)).toEqual({
      disabled: true,
      label: "Prix indisponible",
      mono: null,
      warning: false,
    });
  });

  it("priced VIDEO row (Story 5.4): enabled with the mono cost — the video estimate rides the same matrix", () => {
    // A 0,10 USD/s × 5 s video estimate (S2FR-3 matcher output) against a
    // covering balance: enabled « Générer · 0,50 $ ».
    const VIDEO_0_50 = { kind: "priced" as const, micros: microUsd(500_000) };
    expect(generateButtonModel(VIDEO_0_50, BALANCE_12_40)).toEqual({
      disabled: false,
      label: "Générer",
      mono: expect.stringMatching(/^0,50\s\$$/),
      warning: false,
    });
  });
});

describe("GenerateButtonDisplay (SSR pins of the rendered matrix)", () => {
  function render(
    estimate: typeof PRICED_019 | typeof UNPRICED,
    view: Parameters<typeof generateButtonModel>[1],
  ) {
    return renderToString(<GenerateButtonDisplay estimate={estimate} view={view} />);
  }

  it("renders the accent button with the mono cost inside, per DESIGN.md §4.2", () => {
    const html = render(PRICED_019, BALANCE_12_40);
    expect(html).toContain('type="button"');
    expect(html).not.toContain('disabled=""');
    expect(html).toContain("bg-accent");
    expect(html).toContain("text-accent-text");
    expect(html).toContain("rounded-control");
    expect(html).toContain("px-[14px] py-[8px]");
    expect(html).toContain("text-[13px]");
    expect(html).toContain("font-semibold");
    // Live cost inside in mono at lower opacity, same color.
    expect(html).toContain("font-mono opacity-75");
    expect(html).toMatch(/Générer/);
    expect(html).toMatch(/0,019\s\$/);
    // Never « ≈ », never a credits unit, currency always $.
    expect(html).not.toContain("≈");
    expect(html).not.toContain("crédit");
  });

  it("renders the shortfall state disabled: « il manque 4 $ »", () => {
    const html = render(PRICED_5, BALANCE_1_00);
    expect(html).toContain('disabled=""');
    expect(html).toMatch(/il manque 4\s\$/);
  });

  it("renders the low-balance warning near the enabled button: ⚠ + « Solde bas » in status-warning", () => {
    const html = render(PRICED_019, BALANCE_0_95);
    expect(html).not.toContain('disabled=""');
    expect(html).toContain("text-status-warning");
    expect(html).toContain("⚠");
    expect(html).toContain("Solde bas");
  });

  it("renders the unpriced state disabled: « Prix indisponible », no cost segment", () => {
    const html = render(UNPRICED, BALANCE_12_40);
    expect(html).toContain('disabled=""');
    expect(html).toContain("Prix indisponible");
    expect(html).not.toMatch(/0,019\s\$/);
  });

  it("renders the balance-unavailable state enabled with the estimate only (no gating possible)", () => {
    const html = render(PRICED_019, UNAVAILABLE);
    expect(html).not.toContain('disabled=""');
    expect(html).toMatch(/0,019\s\$/);
    expect(html).not.toContain("Solde bas");
  });

  it("renders the unlimited state enabled with the estimate only (Story 6.1 — never gates, never disables)", () => {
    const html = render(PRICED_019, UNLIMITED);
    expect(html).not.toContain('disabled=""');
    expect(html).toMatch(/0,019\s\$/);
    expect(html).not.toContain("Solde bas");
    expect(html).not.toContain("il manque");
  });

  it("renders the priced VIDEO row (Story 5.4) enabled with the mono cost", () => {
    const VIDEO_0_50 = { kind: "priced" as const, micros: microUsd(500_000) };
    const html = render(VIDEO_0_50, BALANCE_12_40);
    expect(html).not.toContain('disabled=""');
    expect(html).toMatch(/0,50\s\$/);
    expect(html).toContain("font-mono opacity-75");
  });
});

describe("GenerateButton (the client component, pre-first-fetch SSR)", () => {
  it("renders enabled with the estimate before any balance fetch (not-comparable branch)", () => {
    const html = renderToString(<GenerateButton estimate={PRICED_019} />);
    expect(html).toContain('type="button"');
    expect(html).not.toContain('disabled=""');
    expect(html).toMatch(/0,019\s\$/);
  });

  it("renders disabled « Prix indisponible » for an unpriced estimate", () => {
    const html = renderToString(<GenerateButton estimate={UNPRICED} />);
    expect(html).toContain('disabled=""');
    expect(html).toContain("Prix indisponible");
  });
});