/**
 * Story 1.3 — Key panel UI (UX-DR14): add form with guided provider link,
 * capped-key recommendation, masked paste field, list rows (status icon+label,
 * mono last-4), inline rename, delete confirmation, toasts (roles + distinct
 * key-error vs job-error styling). renderToString + vi.mock("next/navigation")
 * per house idiom; the actions are mocked (server-only surface).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

import type { SafeKeyRecord } from "../src/ports/key-store.port";

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));

vi.mock("../src/app/actions/keys", () => ({
  addKeyAction: vi.fn(),
  renameKeyAction: vi.fn(),
  deleteKeyAction: vi.fn(),
  keysSnapshotAction: vi.fn(),
  keyMoneySnapshotAction: vi.fn(async () => ({ ok: true, data: [] })),
}));

const { KeyPanel, usageCountersText, keyMoneyRowDisplay } = await import("../src/components/key-panel");
const { ToastViewport } = await import("../src/components/toast");
const { microUsd } = await import("../src/core/shared/micro-usd");
const { NOT_EXPOSED_TOOLTIP, UNAVAILABLE_TOOLTIP } = await import("../src/components/balance-pill");

const ACTIVE_KEY: SafeKeyRecord = {
  id: "key-1",
  provider: "openrouter",
  label: "OpenRouter principal",
  last4: "a1b2",
  status: "active",
  lastTestCode: null,
  createdAt: new Date("2026-10-03T12:00:00Z").toISOString(),
};

const PENDING_KEY: SafeKeyRecord = { ...ACTIVE_KEY, id: "key-2", label: "WaveSpeed test", provider: "wavespeed", status: "pending" };

afterEach(() => {
  vi.clearAllMocks();
});

describe("KeyPanel (Story 1.3)", () => {
  it("renders the add form with both providers and the masked paste field", () => {
    const html = renderToString(<KeyPanel initialKeys={[]} />);
    expect(html).toContain("Connect / Clés");
    expect(html).toContain("OpenRouter");
    expect(html).toContain("WaveSpeedAI");
    expect(html).toContain('type="password"');
    expect(html).toContain("Tester et connecter");
  });

  it("shows the guided link and the capped-key recommendation once a provider is selected", () => {
    // defaultProvider keeps the guided link reachable in a static render.
    const html = renderToString(<KeyPanel initialKeys={[]} defaultProvider="openrouter" />);
    expect(html).toContain("https://openrouter.ai/settings/keys");
    expect(html).toContain("plafond de crédit limité");
  });

  it("lists rows with provider, label, mono last-4 and status icon+label — never the key", () => {
    const html = renderToString(<KeyPanel initialKeys={[ACTIVE_KEY, PENDING_KEY]} />);
    expect(html).toContain("OpenRouter principal");
    // React SSR splits static and dynamic text with a comment node.
    expect(html).toContain("••••");
    expect(html).toContain("a1b2");
    expect(html).toContain("font-mono");
    expect(html).toContain("Connectée");
    expect(html).toContain("Test en cours");
    expect(html).not.toContain("sk-");
  });

  it("exposes inline rename and a delete confirmation (no direct destructive action)", () => {
    const html = renderToString(<KeyPanel initialKeys={[ACTIVE_KEY]} />);
    expect(html).toContain("Renommer");
    expect(html).toContain("Supprimer");
    // Confirmation replaces the row action before any deletion call.
    expect(html).not.toContain("Confirmer");
  });

  it("shows the French empty state when no key is connected", () => {
    const html = renderToString(<KeyPanel initialKeys={[]} />);
    expect(html).toContain("Aucune clé connectée");
  });

  it("renders the money placeholder segment on active rows only (Story 6.1 — the client refines it)", () => {
    const html = renderToString(<KeyPanel initialKeys={[ACTIVE_KEY, PENDING_KEY]} />);
    // The active row carries the money segment with the quiet « — "
    // placeholder (no read has landed at SSR time); the pending row gets
    // none (no valid key material).
    const activeRow = html.slice(html.indexOf(ACTIVE_KEY.label));
    expect(activeRow).toContain(">—</span>");
    const pendingRow = html.slice(html.indexOf(PENDING_KEY.label), html.indexOf(ACTIVE_KEY.label));
    expect(pendingRow).not.toContain(">—</span>");
  });
});

describe("usageCountersText (Story 6.1 — key panel ONLY)", () => {
  it("formats the full counters line in mono French (« Usage : 2,50 $ · jour 0,80 $ / semaine 1,90 $ / mois 2,50 $ »)", () => {
    expect(
      usageCountersText({
        allTime: microUsd(2_500_000),
        daily: microUsd(800_000),
        weekly: microUsd(1_900_000),
        monthly: microUsd(2_500_000),
      }),
    ).toBe("Usage : 2,50\u00A0$ · jour 0,80\u00A0$ / semaine 1,90\u00A0$ / mois 2,50\u00A0$");
  });

  it("renders « — » for absent fields (never a fabricated 0)", () => {
    expect(usageCountersText({ allTime: null, daily: microUsd(800_000), weekly: null, monthly: null })).toBe(
      "Usage : — · jour 0,80\u00A0$ / semaine — / mois —",
    );
  });

  it("returns null when the provider reports no counters at all (no line rendered)", () => {
    expect(usageCountersText(null)).toBeNull();
  });
});

describe("keyMoneyRowDisplay (Story 6.1 — per-row money mapping)", () => {
  const FIXED_TIME = (ms: number): string => `T+${ms}`;
  const VALUE_MONEY = {
    state: "value" as const,
    micros: microUsd(12_400_000),
    lowBalance: false,
    usage: null,
  };
  const USAGE = {
    allTime: microUsd(2_500_000),
    daily: microUsd(800_000),
    weekly: microUsd(1_900_000),
    monthly: microUsd(2_500_000),
  };

  it("maps a value view: exact French balance, counters line, no staleness", () => {
    expect(keyMoneyRowDisplay({ ...VALUE_MONEY, usage: USAGE }, null)).toEqual({
      balanceText: "12,40\u00A0$",
      lowBalance: false,
      stale: false,
      asOfMs: null,
      usageText: "Usage : 2,50\u00A0$ · jour 0,80\u00A0$ / semaine 1,90\u00A0$ / mois 2,50\u00A0$",
      tooltip: null,
    });
  });

  it("flags the low-balance treatment below the threshold (never color-only)", () => {
    expect(keyMoneyRowDisplay({ ...VALUE_MONEY, micros: microUsd(950_000), lowBalance: true }, null)).toMatchObject({
      balanceText: "0,95\u00A0$",
      lowBalance: true,
    });
  });

  it("maps unlimited: « illimité » + its counters (Story 6.1 — never empty, never « 0 »)", () => {
    expect(keyMoneyRowDisplay({ state: "unlimited", usage: USAGE }, null)).toEqual({
      balanceText: "illimité",
      lowBalance: false,
      stale: false,
      asOfMs: null,
      usageText: "Usage : 2,50\u00A0$ · jour 0,80\u00A0$ / semaine 1,90\u00A0$ / mois 2,50\u00A0$",
      tooltip: null,
    });
  });

  it("maps not-exposed to the distinct « — » state with its own tooltip", () => {
    expect(keyMoneyRowDisplay({ state: "not-exposed" }, null)).toEqual({
      balanceText: "—",
      lowBalance: false,
      stale: false,
      asOfMs: null,
      usageText: null,
      tooltip: NOT_EXPOSED_TOOLTIP,
    });
  });

  it("maps unavailable without a prior known value to the plain unavailable state", () => {
    expect(keyMoneyRowDisplay({ state: "unavailable" }, null)).toEqual({
      balanceText: "—",
      lowBalance: false,
      stale: false,
      asOfMs: null,
      usageText: null,
      tooltip: UNAVAILABLE_TOOLTIP,
    });
  });

  it("an unavailable read keeps the LAST KNOWN value displayed with its as-of timestamp (never blanked)", () => {
    const state = keyMoneyRowDisplay({ state: "unavailable" }, { view: VALUE_MONEY, at: 1_760_000_000_000 }, FIXED_TIME);
    expect(state).toEqual({
      balanceText: "12,40\u00A0$",
      lowBalance: false,
      stale: true,
      asOfMs: 1_760_000_000_000,
      usageText: null,
      tooltip: `Dernier relevé · à ${FIXED_TIME(1_760_000_000_000)} — ${UNAVAILABLE_TOOLTIP}`,
    });
  });

  it("an unavailable read keeps the LAST KNOWN « illimité » too", () => {
    const state = keyMoneyRowDisplay({ state: "unavailable" }, { view: { state: "unlimited", usage: null }, at: 42 }, FIXED_TIME);
    expect(state).toMatchObject({ balanceText: "illimité", stale: true, asOfMs: 42 });
  });

  it("a not-yet-landed read is a quiet placeholder (no tooltip, no staleness)", () => {
    expect(keyMoneyRowDisplay(undefined, null)).toEqual({
      balanceText: "—",
      lowBalance: false,
      stale: false,
      asOfMs: null,
      usageText: null,
      tooltip: null,
    });
  });
});

describe("ToastViewport (Story 1.3 + Story 2.6 job-success)", () => {
  it("uses role=status for pending/success/job-success and role=alert for failures", () => {
    const html = renderToString(
      <ToastViewport
        toasts={[
          { id: "1", kind: "pending", title: "Test en cours…" },
          { id: "2", kind: "success", title: "Clé connectée." },
          { id: "3", kind: "key-error", title: "La clé a été révoquée." },
          { id: "4", kind: "job-error", title: "Une erreur est survenue pendant le test de la clé." },
          // Story 2.6 completions: the distinct « Tâche » label word with the
          // SUCCESS treatment — never the key-error treatment.
          { id: "5", kind: "job-success", title: "Génération terminée" },
        ]}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('role="status"');
    expect(html).toContain("aria-live");
    // Distinct treatments: key icon vs job icon + label word, never colour alone.
    expect(html).toContain("Clé");
    expect(html).toContain("Tâche");
  });

  it("the job-success kind carries the « Tâche » label + SUCCESS treatment, never the key treatment", () => {
    const html = renderToString(
      <ToastViewport toasts={[{ id: "1", kind: "job-success", title: "Génération terminée" }]} />,
    );
    expect(html).toContain('role="status"');
    // The sr-only « Tâche : » label word — distinct from key-test « Connecté ».
    expect(html).toContain("Tâche");
    expect(html).toContain("text-status-success");
    // NEVER the key-error treatment (the key icon's own path) nor its colour.
    expect(html).not.toContain("M10.8 12.2");
    expect(html).not.toContain("text-status-error");
  });

  it("the download kind (Story 3.3) carries the \u00ab T\u00e9l\u00e9chargement \u00bb label + role=status, never the key-test \u00ab Connect\u00e9 \u00bb", () => {
    const html = renderToString(
      <ToastViewport
        toasts={[{ id: "1", kind: "download", title: "T\u00e9l\u00e9chargement lanc\u00e9" }]}
      />,
    );
    expect(html).toContain('role="status"');
    // The sr-only \u00ab T\u00e9l\u00e9chargement : \u00bb label word \u2014 distinct from the key-test \u00ab Connect\u00e9 \u00bb.
    expect(html).toContain("T\u00e9l\u00e9chargement");
    expect(html).not.toContain("Connect\u00e9");
    // The success treatment (CheckIcon path), never the error colour.
    expect(html).toContain("text-status-success");
    expect(html).not.toContain("text-status-error");
  });

  it("the variation kind (Story 3.4) carries the « Variation » label + role=status, never the key-test « Connecté »", () => {
    const html = renderToString(
      <ToastViewport toasts={[{ id: "1", kind: "variation", title: "Variation lancée" }]} />,
    );
    expect(html).toContain('role="status"');
    // The sr-only « Variation : » label word — distinct from the key-test
    // « Connecté » (the same regression lesson as the download kind).
    expect(html).toContain("Variation");
    expect(html).not.toContain("Connecté");
    // The success treatment (CheckIcon path), never the error colour.
    expect(html).toContain("text-status-success");
    expect(html).not.toContain("text-status-error");
  });
});
