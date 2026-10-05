// @vitest-environment happy-dom
/**
 * Story 3.4 — the Créer searchParams prefill (the reproduction seam): the
 * Bibliothèque navigations land as `?reuse=<id>` (Réutiliser les paramètres)
 * and `?reference=<id>` (Utiliser comme référence). House SSR page idiom
 * (bibliotheque-page.test.tsx): `renderToString` + `vi.mock` of
 * `next/headers`/`next/navigation`, adapter registers, core port fakes.
 * Covers: the reuse prefill restores prompt/model/params/reference thumbnails
 * and the mono estimate reflects the restored parameters (FR-8); the
 * reference prefill fills the « Départ » slot only; an absent/foreign id
 * degrades to plain Créer (no prefill, no error surface); `reuse` wins over
 * `reference`; a video-only row's reference prefill degrades to plain Créer.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

import type { GenerationRow } from "../src/core/jobs/generation";
import type { CatalogModelRow, ParameterSchema } from "../src/ports/catalog.port";
import { microUsd } from "../src/core/shared/micro-usd";

const OPERATOR = { id: "user-1", email: "operator@example.fr", name: "Opérateur", emailVerified: true, image: null };

const headersMock = vi.fn();
const getForUserMock = vi.fn();
vi.mock("next/headers", () => ({ headers: () => headersMock() }));
vi.mock("next/navigation", () => ({
  redirect: () => {},
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("@/adapters/auth/register", () => ({}));
vi.mock("@/adapters/persistence/register", () => ({}));
vi.mock("@/adapters/providers/register", () => ({}));

const { registerAuthGateway } = await import("../src/core/auth/registry");
const { registerCatalogStore } = await import("../src/core/providers/catalog-registry");
const { registerProvider } = await import("../src/core/providers/registry");
const { registerKeyStore } = await import("../src/core/keys/registry");
const { registerGenerations } = await import("../src/core/jobs/registry");
const { registerStorage } = await import("../src/core/storage/registry");

const MODEL: CatalogModelRow = {
  provider: "openrouter",
  providerModelId: "openrouter/z-image-fixture",
  label: "Z-Image Fixture",
  modality: "image",
  priceMicroUsd: microUsd(10_000),
};

const SCHEMA: ParameterSchema = {
  fields: [
    { id: "ratio", label: "Ratio", kind: "select", options: ["1:1"], default: "1:1" },
    { id: "output_count", label: "Nombre d'images", kind: "number", min: 1, max: 4, default: 1 },
  ],
};

function row(overrides: Partial<GenerationRow> = {}): GenerationRow {
  return {
    id: "gen-1",
    userId: OPERATOR.id,
    provider: "openrouter",
    providerModelId: MODEL.providerModelId,
    modelLabel: MODEL.label,
    kind: "image",
    prompt: "un chat astronaute",
    params: { output_count: 2 },
    references: [
      { slot: "depart", key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 3 },
    ],
    keyId: "key-1",
    providerTaskId: null,
    status: "completed",
    billed: true,
    stale: false,
    favorite: false,
    projectId: null,
    costSource: "provider",
    estimatedCost: microUsd(20_000),
    pricedAt: new Date().toISOString(),
    realCost: microUsd(20_000),
    rawCostUsd: 0.02,
    isByok: false,
    outputs: [{ key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 42 }],
    errorCode: null,
    errorMessage: null,
    createdAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    startedAt: new Date("2026-10-04T10:00:01Z").toISOString(),
    completedAt: new Date("2026-10-04T10:01:01Z").toISOString(),
    updatedAt: new Date("2026-10-04T10:01:01Z").toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
  registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
  registerKeyStore({
    async listForUser() {
      return [
        {
          id: "key-1",
          provider: "openrouter",
          label: "OpenRouter principal",
          last4: "a1b2",
          status: "active" as const,
          lastTestCode: null,
          createdAt: new Date("2026-10-03T12:00:00Z").toISOString(),
        },
      ];
    },
  } as never);
  registerCatalogStore({
    async replaceProviderCatalog() {},
    async listActiveModels(modality) {
      return modality === "image" ? [MODEL] : [];
    },
    async isCatalogStale() {
      return false;
    },
  });
  registerProvider("openrouter", {
    port: {
      id: "openrouter",
      getBalance: async () => ({ balanceMicroUsd: null }),
      submit: async () => "task-1",
      poll: async () => ({ status: "queued", outputs: { outputs: [] }, usageCost: null }),
      cancel: async () => {},
      getBillingRecords: async () => [],
    },
    fetchCatalog: async () => ({ provider: "openrouter", models: [], modalities: [], fetchedAt: new Date() }),
    getParameterSchema: () => SCHEMA,
  });
  registerGenerations({
    async launch() {
      throw new Error("not used");
    },
    async transition() {},
    async get() {
      return null;
    },
    // The prefill reads ride the ownership-checked getForUser.
    async getForUser(...args: unknown[]) {
      return getForUserMock(...args);
    },
    async listForUser() {
      return [];
    },
    async touch() {
      return null;
    },
    async listStaleRunning() {
      return [];
    },
    async listStaleQueued() {
      return [];
    },
    async listPendingReconciliation() {
      return [];
    },
    async setProject() { return null; },
    async remove() { return false; },
    async setFavorite() { return null; },
    async reconcileGenerationCost() {
      return false;
    },
    async listSpendRowsForUser() { return []; }
  });
  registerStorage({
    async deleteObject() {},
    async get() { return null; },
    async put() {
      throw new Error("not used");
    },
    // The signed URL echoes the key — the minted URL is pinned per entry.
    async signedGetUrl(key: string) {
      return `https://signed/${key}`;
    },
  });
});

async function renderCreer(searchParams: Record<string, string> = {}): Promise<string> {
  const CreerPage = (await import("../src/app/(protected)/creer/page")).default;
  return renderToString(
    await CreerPage({ searchParams: Promise.resolve(searchParams) }),
  );
}

describe("Créer searchParams prefill (Story 3.4)", () => {
  it("without params the page renders plain Créer (no prefill)", async () => {
    const html = await renderCreer();
    expect(html).not.toContain("un chat astronaute");
    // The default estimate: one output at 10 000 micros.
    expect(html).toMatch(/0,01\s\$/);
  });

  it("`?reuse=` restores prompt, model, params, reference thumbnails and the recomputed estimate (FR-8)", async () => {
    getForUserMock.mockImplementation((id: string) => (id === "gen-1" ? row() : null));

    const html = await renderCreer({ reuse: "gen-1" });

    // The full prompt reaches the textarea.
    expect(html).toContain("un chat astronaute");
    // The restored model is selected.
    expect(html).toMatch(
      new RegExp(`<option[^>]*selected[^>]*>[^<]*${MODEL.label.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")}`),
    );
    // The mono estimate recomputes from the RESTORED params (output_count 2).
    expect(html).toMatch(/0,02\s\$/);
    // The reference thumbnails ride per-request signed URLs (AD-9).
    expect(html).toContain('src="https://signed/references/user-1/gen-1/depart.png"');
    expect(html).toContain("réutilisée");
  });

  it("an absent/foreign `?reuse=` id degrades to plain Créer (no prefill, no error surface)", async () => {
    getForUserMock.mockResolvedValue(null);

    const html = await renderCreer({ reuse: "gen-foreign" });

    expect(html).not.toContain("un chat astronaute");
    expect(html).toMatch(/0,01\s\$/);
  });

  it("`?reference=` prefills the « Départ » slot with the first image output", async () => {
    getForUserMock.mockImplementation((id: string) => (id === "gen-1" ? row() : null));

    const html = await renderCreer({ reference: "gen-1" });

    // ONLY the slot is prefilled — never the prompt.
    expect(html).not.toContain("un chat astronaute");
    expect(html).toContain('src="https://signed/generations/user-1/gen-1/0.png"');
    expect(html).toContain("réutilisée");
    expect(html).toContain("1 / 4 références");
  });

  it("`reuse` wins over `reference` when both are present", async () => {
    getForUserMock.mockImplementation((id: string) => (id === "gen-1" ? row() : null));

    const html = await renderCreer({ reuse: "gen-1", reference: "gen-1" });

    // The reuse prefill (prompt + reference thumbnails) applied.
    expect(html).toContain("un chat astronaute");
    expect(html).toContain('src="https://signed/references/user-1/gen-1/depart.png"');
    // The reference prefill's OUTPUT thumbnail did not additionally fill a slot.
    expect(html).not.toContain('src="https://signed/generations/user-1/gen-1/0.png"');
  });

  it("a video-only row degrades `?reference=` to plain Créer (slots accept images only)", async () => {
    getForUserMock.mockImplementation((id: string) =>
      id === "gen-video"
        ? row({
            id: "gen-video",
            outputs: [{ key: "generations/user-1/gen-video/0.mp4", contentType: "video/mp4", bytes: 42 }],
          })
        : null,
    );

    const html = await renderCreer({ reference: "gen-video" });

    expect(html).not.toContain("réutilisée");
    expect(html).toContain("0 / 4 références");
  });
});
