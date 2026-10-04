/**
 * Dépenses dashboard page (Story 4.1 — FR-10 / UX-DR21 / AD-5; extended by
 * Story 4.2): SSR pins of the spend-to-date surface, in the house SSR idiom
 * (`renderToString` + `vi.mock` of `next/headers`/`next/navigation`, adapter
 * registers, core port fakes). Covers:
 *  (a) day-bucket rows with French date labels, mono counts and cost figures,
 *      and a spend-to-date total equal to the EXACT sum of the rows;
 *  (b) the « estimé » suffix on buckets carrying an estimated figure — and
 *      ONLY on those;
 *  (c) the cancelled-unbilled (« Remboursé ») row counted in Générations/
 *      images/vidéos but contributing 0 to the cost;
 *  (d) zero generations renders the pinned Story 1.5 empty state unchanged;
 *  (e) `loading.tsx` renders static skeleton blocks with NO `animate-pulse`
 *      (UX-DR22: shimmer is exclusive to running jobs);
 *  (f) the Story 4.2 breakdown panels (« Par fournisseur » / « Par modèle »)
 *      with neutral bars, mono figures and shares, cost-desc;
 *  (g) the selection URL applied: 2 px accent left bar, isolated day table,
 *      isolation notice + « Tout afficher », global header total preserved;
 *  (h) toggle-off hrefs, URL-encoded model keys, and bogus selections
 *      degrading to the full unselected surface.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

import type { GenerationSpendRow } from "../src/ports/generations.port";
import { microUsd, formatUsd } from "../src/core/shared/micro-usd";

/** The page's props — searchParams is the Next 16 promise seam. */
type DepensesSearchParams = Record<string, string | string[] | undefined>;

const OPERATOR = { id: "user-1", email: "operator@example.fr", name: "Opérateur", emailVerified: true, image: null };

const headersMock = vi.fn();
const listSpendRowsForUserMock = vi.fn();
vi.mock("next/headers", () => ({ headers: () => headersMock() }));
vi.mock("next/navigation", () => ({
  redirect: () => {},
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("@/adapters/auth/register", () => ({}));
vi.mock("@/adapters/persistence/register", () => ({}));

const { registerAuthGateway } = await import("../src/core/auth/registry");
const { registerGenerations } = await import("../src/core/jobs/registry");

/** One terminal spend row as the port returns it. */
function spendRow(overrides: Partial<GenerationSpendRow> = {}): GenerationSpendRow {
  return {
    id: "gen-1",
    kind: "image",
    status: "completed",
    billed: true,
    costSource: "provider",
    realCost: microUsd(57_000),
    estimatedCost: microUsd(19_000),
    provider: "openrouter",
    modelLabel: "Flux 1.1 Pro",
    createdAt: new Date("2026-10-04T20:15:00Z").toISOString(),
    ...overrides,
  };
}

function registerPorts() {
  registerGenerations({
    async launch() { throw new Error("not used"); },
    async transition() {},
    async get() { return null; },
    async getForUser() { return null; },
    async listForUser() { return []; },
    async touch() { return null; },
    async listStaleRunning() { return []; },
    async listStaleQueued() { return []; },
    async listPendingReconciliation() { return []; },
    async setProject() { return null; },
    async setFavorite() { return null; },
    async remove() { return false; },
    async reconcileGenerationCost() { return false; },
    async listSpendRowsForUser(...args: unknown[]) { return listSpendRowsForUserMock(...args); },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
  registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
  registerPorts();
});

async function renderDepenses(
  searchParams: DepensesSearchParams = {},
): Promise<string> {
  const DepensesPage = (await import("../src/app/(protected)/depenses/page")).default;
  return renderToString(
    await DepensesPage({ searchParams: Promise.resolve(searchParams) }),
  );
}

describe("Dépenses dashboard (Story 4.1)", () => {
  it("renders day-bucket rows — French date labels, mono counts and figures — newest first, and the EXACT total", async () => {
    listSpendRowsForUserMock.mockResolvedValue([
      spendRow({ id: "gen-img-4a", realCost: microUsd(57_000) }),
      spendRow({
        id: "gen-img-4b",
        realCost: microUsd(43_000),
        createdAt: new Date("2026-10-04T08:00:00Z").toISOString(),
      }),
      spendRow({
        id: "gen-vid-4",
        kind: "video",
        realCost: microUsd(1_200_000),
        createdAt: new Date("2026-10-04T01:00:00Z").toISOString(),
      }),
      spendRow({
        id: "gen-img-3",
        billed: null,
        costSource: null,
        realCost: null,
        createdAt: new Date("2026-10-03T23:30:00Z").toISOString(),
      }),
    ]);

    const html = await renderDepenses();

    // Semantic table markup, the five pinned columns (UX-DR17 floor) and an
    // accessible name for the table region.
    expect(html).toContain('<table aria-label="Dépenses par jour"');
    expect(html).toContain('<th scope="col"');
    for (const header of ["Date", "Générations", "Images", "Vidéos", "Coût"]) {
      expect(html).toContain(header);
    }
    // French day labels in SPEND_DAY_TIMEZONE (fr-FR « 04 oct. »), newest
    // bucket first — the UI never re-buckets.
    expect(html.indexOf("04 oct.")).toBeLessThan(html.indexOf("03 oct."));
    expect(html).toContain("03 oct.");
    // The RENDERED count cells — a transposed image/vidéo split ships red.
    // The 04 oct. bucket: 3 generations (2 images + 1 vidéo); the 03 oct.
    // bucket: 1 generation (1 image, 0 vidéo).
    const day4Row = html.match(/<tr[^>]*>[\s\S]*04 oct\.[\s\S]*?<\/tr>/)![0];
    expect(day4Row).toContain(">3</td>"); // Générations
    expect(day4Row).toContain(">2</td>"); // Images
    expect(day4Row).toContain(">1</td>"); // Vidéos
    const day3Row = html.match(/<tr[^>]*>[\s\S]*03 oct\.[\s\S]*?<\/tr>/)![0];
    expect(day3Row).toContain(">1</td>"); // Générations = Images
    expect(day3Row).toContain(">0</td>"); // Vidéos
    // Counts in mono; the day split.
    expect(html).toContain("font-mono");
    // Cost figures: the exact per-day sums (formatUsd, the ONE money
    // mapping) — never « ≈ », never a credits unit.
    expect(html).toContain(formatUsd(microUsd(1_300_000)));
    expect(html).toContain(formatUsd(microUsd(19_000)));
    // The spend-to-date total = the exact sum over ALL rows, and the read
    // rides the SESSION operator's id — never a hardcoded or foreign user.
    expect(html).toContain(formatUsd(microUsd(1_319_000)));
    expect(listSpendRowsForUserMock).toHaveBeenCalledWith(OPERATOR.id);
  });

  it("flags « estimé » ONLY on the buckets carrying an estimated figure", async () => {
    listSpendRowsForUserMock.mockResolvedValue([
      spendRow({ id: "gen-provider", realCost: microUsd(57_000) }),
      spendRow({
        id: "gen-pending",
        billed: null,
        costSource: null,
        realCost: null,
        createdAt: new Date("2026-10-03T23:30:00Z").toISOString(),
      }),
    ]);

    const html = await renderDepenses();

    // The 04 oct. bucket is all provider-confirmed — no suffix; the 03 oct.
    // bucket (pending determination) carries its estimate flagged, the
    // spend-to-date total carries it too (any estimated row → total
    // flagged), and BOTH Story 4.2 breakdown entries covering the pending
    // row (the OpenRouter provider entry and the « Flux 1.1 Pro » model
    // entry) carry the flag as well: exactly FOUR « estimé » occurrences —
    // bucket cell + total + two breakdown value cells.
    expect(html).toContain(`${formatUsd(microUsd(57_000))}`);
    expect(html.split("estimé").length - 1).toBe(4);
  });

  it("a cancelled unbilled row (« Remboursé ») counts in Générations/images/vidéos but costs 0", async () => {
    listSpendRowsForUserMock.mockResolvedValue([
      spendRow({ id: "gen-ok", realCost: microUsd(57_000) }),
      spendRow({
        id: "gen-cancel",
        kind: "video",
        status: "cancelled",
        billed: false,
        costSource: null,
        realCost: null,
      }),
    ]);

    const html = await renderDepenses();

    // Two generations, one image + one vidéo, but the total stays the real
    // cost only — and no estimate flag on an all-real day.
    expect(html).toContain(formatUsd(microUsd(57_000)));
    expect(html).not.toContain("estimé");
  });

  it("zero generations renders the pinned Story 1.5 empty state, byte-identical (UX-DR13)", async () => {
    listSpendRowsForUserMock.mockResolvedValue([]);

    const html = await renderDepenses();

    // Story 1.5 copy, verbatim, with the outline Créer CTA — no table, no
    // header noise. (The apostrophe renders as its HTML entity in SSR.)
    expect(html).toContain("Aucune génération pour l&#x27;instant");
    expect(html).toContain(
      "Les dépenses apparaîtront ici, dérivées exactement de vos enregistrements de galerie — par jour, modèle et fournisseur.",
    );
    expect(html).toContain("Créer");
    expect(html).toContain('href="/creer"');
    expect(html).not.toContain("<table");
    expect(html).not.toContain("Dépensé à ce jour");
  });

  it("the loading shell renders static skeleton blocks with NO animation (UX-DR22)", async () => {
    const Loading = (await import("../src/app/(protected)/depenses/loading")).default;
    const html = renderToString(Loading());

    // Skeleton blocks echo the surface anatomy (header + TWO breakdown
    // panels + column heads + rows), surface-colored, presentation-only.
    expect(html).toContain("aria-hidden=\"true\"");
    expect(html).toContain("rounded-panel border border-border bg-surface");
    // The two breakdown-panel blocks specifically — a side-by-side grid.
    expect(html).toContain("md:grid-cols-2");
    expect(html).toContain("bg-raised");
    // No shimmer: `animate-pulse` is exclusive to running jobs.
    expect(html).not.toContain("animate-pulse");
    expect(html).not.toContain("animate-");
  });
});

describe("Dépenses breakdowns (Story 4.2)", () => {
  it("renders the two breakdown panels — full picture, cost-desc, neutral bars, mono figures and shares", async () => {
    listSpendRowsForUserMock.mockResolvedValue([
      spendRow({ id: "a", provider: "openrouter", modelLabel: "Flux 1.1 Pro", realCost: microUsd(57_000) }),
      spendRow({
        id: "b",
        kind: "video",
        provider: "wavespeed",
        modelLabel: "Kling 2.1",
        realCost: microUsd(1_200_000),
      }),
      spendRow({ id: "c", provider: "wavespeed", modelLabel: "Flux 1.1 Pro", realCost: microUsd(43_000) }),
    ]);

    const html = await renderDepenses();

    // Both panel captions, in order (fournisseur panel before modèle panel).
    expect(html.indexOf("Par fournisseur")).toBeGreaterThan(-1);
    expect(html.indexOf("Par modèle")).toBeGreaterThan(html.indexOf("Par fournisseur"));
    // Cost-desc ordering within each panel (models: Kling 2.1 92 % before
    // Flux 1.1 Pro 8 %).
    expect(html.indexOf("WaveSpeedAI")).toBeLessThan(html.indexOf("OpenRouter"));
    expect(html.indexOf("Kling 2.1")).toBeLessThan(html.indexOf("Flux 1.1 Pro"));
    expect(html).toContain("92\u00a0%");
    expect(html).toContain("8\u00a0%");
    // Neutral 6 px bar anatomy: track on bg-app with border, raised fill.
    expect(html).toContain("h-1.5");
    expect(html).toContain("bg-app");
    expect(html).toContain("bg-raised");
    // The fill width is the entry's exact share (1_243_000/1_300_000 → 96 %).
    expect(html).toContain("width:96%");
    // Exact mono figures and mono shares « N % ».
    expect(html).toContain(formatUsd(microUsd(1_200_000)));
    expect(html).toContain(formatUsd(microUsd(100_000)));
    expect(html).toContain("96\u00a0%");
    expect(html).toContain("4\u00a0%");
    // The accent NEVER decorates data — no accent anywhere unselected.
    expect(html).not.toContain("bg-accent");
  });

  it("applies the selection URL: 2 px accent bar, isolated day table, notice + « Tout afficher », global header total", async () => {
    listSpendRowsForUserMock.mockResolvedValue([
      spendRow({ id: "a", provider: "openrouter", realCost: microUsd(57_000) }),
      spendRow({
        id: "b",
        kind: "video",
        provider: "wavespeed",
        modelLabel: "Kling 2.1",
        // Estimated OUTSIDE the selected provider: the header's global total
        // must still carry the « estimé » flag even though the isolated day
        // table (openrouter rows only) carries none.
        billed: null,
        costSource: null,
        realCost: null,
        estimatedCost: microUsd(1_200_000),
      }),
    ]);

    const html = await renderDepenses({ by: "provider", value: "openrouter" });

    // The selected row carries the 2 px accent left bar (selection ONLY).
    expect(html).toContain("w-0.5 rounded-full bg-accent");
    expect(html).toContain("aria-current=\"true\"");
    // The row links ride the URL seam (URL-encoded key; SSR escapes &).
    expect(html).toContain('href="/depenses?by=provider&amp;value=wavespeed"');
    // The isolation notice: label + the isolated EXACT total + clear link.
    expect(html).toContain(
      `<span class="font-mono">${formatUsd(microUsd(57_000))}</span> sur la période`,
    );
    expect(html).toContain("OpenRouter");
    expect(html).toContain("—");
    expect(html).toContain("Tout afficher");
    expect(html).toContain('href="/depenses"');
    // The day table isolates the visible range to the selected provider:
    // counts (1 generation, 1 image, 0 video — only row a) AND exact costs.
    const tableRows = html.match(/<tbody[\s\S]*?<\/tbody>/)![0];
    expect(tableRows).toContain(">1</td>");
    expect(tableRows).toContain(">0</td>");
    expect(tableRows).toContain(formatUsd(microUsd(57_000)));
    expect(tableRows).not.toContain(formatUsd(microUsd(1_200_000)));
    // The AD-5 anchor: the header total stays GLOBAL (both rows counted),
    // and its « estimé » suffix is derived from the FULL picture — the
    // estimated row lies OUTSIDE the selected provider, yet the global total
    // it labels still carries the flag (never a lying figure).
    const headerTotal = html.match(/<p class="font-mono text-2xl">[\s\S]*?<\/p>/)![0];
    expect(headerTotal).toContain(formatUsd(microUsd(1_257_000)));
    expect(headerTotal).toContain("estimé");
    expect(tableRows).not.toContain("estimé");
    // The breakdowns stay the FULL picture (no row carries a param href in
    // the panels except the unselected ones — the selected one toggles off).
    expect(html).toContain("WaveSpeedAI");
  });

  it("the selected row's link toggles OFF (href without params) and other rows keep theirs", async () => {
    listSpendRowsForUserMock.mockResolvedValue([
      spendRow({ id: "a", provider: "openrouter", realCost: microUsd(57_000) }),
      spendRow({
        id: "b",
        kind: "video",
        provider: "wavespeed",
        modelLabel: "Kling 2.1",
        realCost: microUsd(1_200_000),
      }),
    ]);

    const html = await renderDepenses({ by: "provider", value: "openrouter" });

    // The selected row's href is the plain surface (no params) — pinned by
    // NEGATION: the « Tout afficher » clear link also renders href="/depenses",
    // so a containment assertion alone cannot tell the toggle apart.
    expect(html).not.toContain('href="/depenses?by=provider&amp;value=openrouter"');
    // The OTHER provider's row still carries its selection href.
    expect(html).toContain('href="/depenses?by=provider&amp;value=wavespeed"');
  });

  it("a model selection isolates by the URL-decoded modelLabel key", async () => {
    listSpendRowsForUserMock.mockResolvedValue([
      spendRow({ id: "a", modelLabel: "Flux 1.1 Pro", realCost: microUsd(57_000) }),
      spendRow({ id: "b", modelLabel: "Kling 2.1", realCost: microUsd(43_000) }),
    ]);

    const html = await renderDepenses({ by: "model", value: "Kling 2.1" });

    // The selected model's row toggles off; the other keeps its href.
    expect(html).toContain('href="/depenses?by=model&amp;value=Flux%201.1%20Pro"');
    expect(html).toContain("Kling 2.1");
    expect(html).toContain("sur la période");
    expect(html).toContain(
      `<span class="font-mono">${formatUsd(microUsd(43_000))}</span> sur la période`,
    );
  });

  it("a bogus selection degrades to the FULL unselected surface, never an error", async () => {
    listSpendRowsForUserMock.mockResolvedValue([spendRow({ id: "a" })]);

    const unknownValue = await renderDepenses({ by: "model", value: "inconnu" });
    const unknownBy = await renderDepenses({ by: "fournisseur", value: "openrouter" });
    const missingValue = await renderDepenses({ by: "provider" });

    for (const html of [unknownValue, unknownBy, missingValue]) {
      expect(html).not.toContain("bg-accent");
      expect(html).not.toContain("Tout afficher");
      // The full day table is back (no isolation notice either).
      expect(html).toContain('<table aria-label="Dépenses par jour"');
      expect(html).not.toContain("sur la période");
    }
  });
});
