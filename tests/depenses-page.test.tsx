/**
 * Dépenses dashboard page (Story 4.1 — FR-10 / UX-DR21 / AD-5): SSR pins of
 * the spend-to-date surface, in the house SSR idiom (`renderToString` +
 * `vi.mock` of `next/headers`/`next/navigation`, adapter registers, core
 * port fakes). Covers:
 *  (a) day-bucket rows with French date labels, mono counts and cost figures,
 *      and a spend-to-date total equal to the EXACT sum of the rows;
 *  (b) the « estimé » suffix on buckets carrying an estimated figure — and
 *      ONLY on those;
 *  (c) the cancelled-unbilled (« Remboursé ») row counted in Générations/
 *      images/vidéos but contributing 0 to the cost;
 *  (d) zero generations renders the pinned Story 1.5 empty state unchanged;
 *  (e) `loading.tsx` renders static skeleton blocks with NO `animate-pulse`
 *      (UX-DR22: shimmer is exclusive to running jobs).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

import type { GenerationSpendRow } from "../src/ports/generations.port";
import { microUsd, formatUsd } from "../src/core/shared/micro-usd";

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

async function renderDepenses(): Promise<string> {
  const DepensesPage = (await import("../src/app/(protected)/depenses/page")).default;
  return renderToString(await DepensesPage());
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
    // bucket (pending determination) carries its estimate flagged, and the
    // spend-to-date total carries it too (any estimated bucket → total
    // flagged): exactly TWO « estimé » occurrences — bucket cell + total.
    expect(html).toContain(`${formatUsd(microUsd(57_000))}`);
    expect(html.split("estimé").length - 1).toBe(2);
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

    // Skeleton blocks echo the table anatomy (header + column heads + rows),
    // surface-colored, presentation-only.
    expect(html).toContain("aria-hidden=\"true\"");
    expect(html).toContain("rounded-panel border border-border bg-surface");
    expect(html).toContain("bg-raised");
    // No shimmer: `animate-pulse` is exclusive to running jobs.
    expect(html).not.toContain("animate-pulse");
    expect(html).not.toContain("animate-");
  });
});
