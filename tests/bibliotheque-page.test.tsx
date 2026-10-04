/**
 * Bibliothèque gallery page (Story 3.1 — FR-13 / AD-4): SSR pins of the
 * durable read surface over the generation rows, in the house SSR idiom
 * (`renderToString` + `vi.mock` of `next/headers`/`next/navigation`, adapter
 * registers, core port fakes). Covers:
 *  (a) seeded terminal views (completed/failed/cancelled) render as the
 *      five-state cards — money label, billed flag, plain-French cause,
 *      accent Relancer;
 *  (b) queued/running views render their live cards alongside;
 *  (c) zero views renders the pinned « Bibliothèque vide » empty state with
 *      the Créer CTA (Story 1.5 copy, unchanged);
 *  (d) `loading.tsx` renders static skeleton blocks with NO `animate-pulse`
 *      (UX-DR22: shimmer is exclusive to running jobs).
 *
 * The page reads core directly (`requireSession` → `listGenerationViews`) —
 * the read is bounded (newest-50 terminal + all active) and minted signed
 * URLs never persist (AD-9); no pagination, no polling here (Story 3.1 is a
 * read surface only).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

import type { GenerationRow } from "../src/core/jobs/generation";
import { microUsd, formatUsd } from "../src/core/shared/micro-usd";

const OPERATOR = { id: "user-1", email: "operator@example.fr", name: "Opérateur", emailVerified: true, image: null };

const headersMock = vi.fn();
const listForUserMock = vi.fn();
vi.mock("next/headers", () => ({ headers: () => headersMock() }));
vi.mock("next/navigation", () => ({
  redirect: () => {},
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("@/adapters/auth/register", () => ({}));
vi.mock("@/adapters/persistence/register", () => ({}));

const { registerAuthGateway } = await import("../src/core/auth/registry");
const { registerGenerations } = await import("../src/core/jobs/registry");
const { registerStorage } = await import("../src/core/storage/registry");

/** One full row as the port returns it (the tests only vary terminal state). */
function row(overrides: Partial<GenerationRow> = {}): GenerationRow {
  return {
    id: "gen-1",
    userId: OPERATOR.id,
    provider: "openrouter",
    providerModelId: "openrouter/z-image-fixture",
    modelLabel: "Z-Image Fixture",
    kind: "image",
    prompt: "un chat astronaute",
    params: {},
    references: [],
    keyId: "key-1",
    providerTaskId: "task-1",
    status: "completed",
    billed: true,
    stale: false,
    costSource: "provider",
    estimatedCost: microUsd(19_000),
    pricedAt: new Date().toISOString(),
    realCost: microUsd(4_200_000),
    rawCostUsd: 4.2,
    isByok: false,
    outputs: null,
    errorCode: null,
    errorMessage: null,
    createdAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    startedAt: new Date("2026-10-04T10:00:01Z").toISOString(),
    completedAt: new Date("2026-10-04T10:01:01Z").toISOString(),
    updatedAt: new Date("2026-10-04T10:01:01Z").toISOString(),
    ...overrides,
  };
}

function registerPorts() {
  registerGenerations({
    async launch() { throw new Error("not used"); },
    async transition() {},
    async get() { return null; },
    async getForUser() { return null; },
    async listForUser(...args: unknown[]) { return listForUserMock(...args); },
    async touch() { return null; },
    async listStaleRunning() { return []; },
    async listStaleQueued() { return []; },
    async listPendingReconciliation() { return []; },
    async reconcileGenerationCost() { return false; },
  });
  registerStorage({
    async put() { throw new Error("not used"); },
    // The signed URL echoes the key — the assertions can pin the minted URL
    // per row (the object key itself never reaches the client, AD-9).
    async signedGetUrl(key: string) { return `https://signed/${key}`; },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
  registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
  registerPorts();
});

async function renderBibliotheque(): Promise<string> {
  const BibliothequePage = (await import("../src/app/(protected)/bibliotheque/page")).default;
  return renderToString(await BibliothequePage());
}

describe("Bibliothèque gallery (Story 3.1)", () => {
  it("renders the terminal mix — completed, failed AND cancelled cards with money, billed flag, cause and Relancer", async () => {
    listForUserMock.mockResolvedValue([
      row({
        id: "gen-ok",
        outputs: [{ key: "generations/user-1/gen-ok/0.png", contentType: "image/png", bytes: 1024 }],
      }),
      row({
        id: "gen-fail",
        status: "failed",
        billed: false,
        costSource: "estimated",
        realCost: null,
        errorMessage: "Le fournisseur a refusé la génération.",
        errorCode: "provider_error",
      }),
      row({ id: "gen-cancel", status: "cancelled", billed: false, costSource: null, realCost: null }),
    ]);

    const html = await renderBibliotheque();

    // The gallery grid geometry (UX-DR3) — 3 columns at desktop, 14 px gutters.
    expect(html).toContain("grid list-none grid-cols-1 gap-3.5 p-0 sm:grid-cols-2 lg:grid-cols-3");
    expect(html.match(/<li[\s>]/g)).toHaveLength(3);
    // Every terminal state renders together as its card.
    expect(html).toContain("Terminé");
    expect(html).toContain("Échoué");
    expect(html).toContain("Annulé");
    // Completed: the minted signed URL in the media. AD-9 keeps object keys
    // OUT of durable client state — the key travels only inside its short-TTL
    // signed URL (by design of presigned GETs); this pins that the key is
    // never rendered OUTSIDE that URL (no bare-key text node).
    expect(html).toContain('src="https://signed/generations/user-1/gen-ok/0.png"');
    expect(html).not.toContain("gen-ok/0.png</");
    // The failed cause in plain French + the accent Relancer + « non débité ».
    expect(html).toContain("Le fournisseur a refusé la génération.");
    expect(html).toContain("Relancer");
    expect(html).toContain("non débité");
    // The cancelled row displays the reimbursed truth (exactly once — the flag
    // never doubles the money line).
    expect(html.split("Remboursé").length - 1).toBe(1);
    // The completed row's mono real cost (formatUsd, the ONE money mapping).
    expect(html).toContain(formatUsd(microUsd(4_200_000)));
    expect(html).toContain("font-mono");
  });

  it("renders queued and running rows as their live cards alongside the terminal history", async () => {
    listForUserMock.mockResolvedValue([
      row({ id: "gen-live", status: "running", billed: null, costSource: null, realCost: null, outputs: null }),
      row({ id: "gen-queued", status: "queued", billed: false, costSource: null, realCost: null }),
      row({ id: "gen-done", status: "completed", outputs: [{ key: "generations/user-1/gen-done/0.png", contentType: "image/png", bytes: 1024 }] }),
    ]);

    const html = await renderBibliotheque();

    expect(html).toContain("En cours");
    expect(html).toContain("File d&#x27;attente");
    expect(html).toContain("Annuler");
    // Live cards keep the shimmer (running job), the skeleton/shimmer rule
    // holds ONLY for in-flight work — never the gallery chrome.
    expect(html).toContain("animate-pulse");
  });

  it("renders the gallery grid — NOT the empty state — when ONLY in-flight rows exist", async () => {
    listForUserMock.mockResolvedValue([
      row({ id: "gen-live", status: "running", billed: null, costSource: null, realCost: null, outputs: null }),
      row({ id: "gen-queued", status: "queued", billed: false, costSource: null, realCost: null }),
    ]);

    const html = await renderBibliotheque();

    // The `views.length === 0` guard is the empty-state boundary: in-flight
    // rows are generations too — the grid collects them, no empty state.
    expect(html).toContain("grid list-none grid-cols-1 gap-3.5 p-0 sm:grid-cols-2 lg:grid-cols-3");
    expect(html.match(/<li[\s>]/g)).toHaveLength(2);
    expect(html).not.toContain("Bibliothèque vide");
  });

  it("renders the pinned « Bibliothèque vide » empty state when no generation exists", async () => {
    listForUserMock.mockResolvedValue([]);

    const html = await renderBibliotheque();

    // Story 1.5 copy, verbatim, with the outline CTA to Créer.
    expect(html).toContain("Bibliothèque vide");
    expect(html).toContain("coût réel, sa durée et ses paramètres");
    expect(html).toContain("Créer");
    expect(html).toContain('href="/creer"');
    // No gallery noise, no grid.
    expect(html).not.toContain("grid-cols");
  });

  it("renders the gallery through the client host — all four done-card chips are real on an image card (Stories 3.2-3.4)", async () => {
    listForUserMock.mockResolvedValue([
      row({
        id: "gen-ok",
        outputs: [{ key: "generations/user-1/gen-ok/0.png", contentType: "image/png", bytes: 1024 }],
      }),
    ]);

    const html = await renderBibliotheque();

    // The client host forwards onOpenViewer (Story 3.2), onDownload (Story
    // 3.3), onVary AND onUseAsReference (Story 3.4): the completed image
    // card's four chips are ALL real buttons. The dossier itself is NEVER in
    // the page payload (the viewer fetches it on open, AD-9).
    expect(html).toMatch(/<button[^>]*>Voir<\/button>/);
    expect(html).toMatch(/<button[^>]*>Télécharger<\/button>/);
    expect(html).toMatch(/<button[^>]*>Variation<\/button>/);
    expect(html).toMatch(/<button[^>]*>Utiliser comme référence<\/button>/);
    expect(html.match(/aria-disabled="true"/g) ?? []).toHaveLength(0);
  });

  it("a video-only completed card keeps « Utiliser comme référence » aria-disabled (Story 3.4 gate)", async () => {
    listForUserMock.mockResolvedValue([
      row({
        id: "gen-video",
        kind: "video",
        outputs: [{ key: "generations/user-1/gen-video/0.mp4", contentType: "video/mp4", bytes: 1024 }],
      }),
    ]);

    const html = await renderBibliotheque();

    // Variation stays real; the reference chip stays the deferred control.
    expect(html).toMatch(/<button[^>]*>Variation<\/button>/);
    expect(html).toMatch(/aria-disabled="true"[^>]*>Utiliser comme référence</);
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(1);
  });

  it("the loading shell renders static skeleton blocks with NO animation (UX-DR22)", async () => {
    const Loading = (await import("../src/app/(protected)/bibliotheque/loading")).default;
    const html = renderToString(Loading());

    // Skeleton blocks echo the gallery grid shape, surface-colored.
    expect(html).toContain("grid list-none grid-cols-1 gap-3.5 p-0 sm:grid-cols-2 lg:grid-cols-3");
    expect(html).toContain("rounded-panel border border-border bg-surface");
    expect(html).toContain("bg-raised");
    // No shimmer: `animate-pulse` is exclusive to running jobs.
    expect(html).not.toContain("animate-pulse");
    expect(html).not.toContain("animate-");
  });
});
