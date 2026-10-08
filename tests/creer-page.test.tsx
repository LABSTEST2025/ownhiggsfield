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
const { schemaFromOpenRouterSurface } = await import("../src/adapters/openrouter/parameters");

// Story 5.5 fixture update: the Story 3.4 prefill paths need slots to exercise,
// so the fixture model carries a STORED surface exposing `input_references`
// (max 4) — the surface-built schema (aspect_ratio + n + capacity) drives both
// chips and slots. AC-3's deliberate surface-less-0-slot change is pinned in
// the Story 5.5 block below (and the static fallback stays asserted there).
const MODEL: CatalogModelRow = {
  provider: "openrouter",
  providerModelId: "openrouter/z-image-fixture",
  label: "Z-Image Fixture",
  modality: "image",
  priceMicroUsd: microUsd(10_000),
  parameterSurface: {
    supported_parameters: {
      aspect_ratio: { type: "string", enum: ["1:1"], default: "1:1" },
      n: { type: "integer", minimum: 1, maximum: 4, default: 1 },
      input_references: { type: "integer", minimum: 0, maximum: 4, default: 4 },
    },
  },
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
    // Story 5.5 update: the restored params ride the surface-built schema ids
    // (`n`, not the WaveSpeed-style `output_count`) — the estimate recomputes
    // identically (2 × microUsd(10 000)).
    params: { n: 2 },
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
    async getActiveModel() {
      return null;
    },
    async isCatalogStale() {
      return false;
    },
  });
  registerProvider("openrouter", {
    port: {
      id: "openrouter",
      getBalance: async () => ({ balanceMicroUsd: null, unlimited: false, usage: null }),
      submit: async () => "task-1",
      poll: async () => ({ status: "queued", outputs: { outputs: [] }, usageCost: null }),
      cancel: async () => {},
      getBillingRecords: async () => [],
    },
    fetchCatalog: async () => ({ provider: "openrouter", models: [], modalities: [], fetchedAt: new Date() }),
    getParameterSchema: () => SCHEMA,
    // The fixture surface (Story 5.5 update) is interpreted by the REAL
    // surface builder — the prefill slots resolve like production.
    schemaFromSurface: schemaFromOpenRouterSurface,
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

// ---------------------------------------------------------------------------
// Story 5.2 — the Créer chips resolve from the STORED surface
// (resolveParameterSchema: surface-built schema first, static fallback).
// ---------------------------------------------------------------------------

describe("Créer parameter chips (Story 5.2 — surface-driven schemas)", () => {
  const SURFACE = {
    supported_parameters: {
      aspect_ratio: { type: "string", enum: ["1:1", "16:9", "9:16"], default: "16:9" },
      resolution: { type: "string", enum: ["1K", "2K"], default: "2K" },
      n: { type: "integer", minimum: 1, maximum: 10, default: 1 },
    },
  };

  function registerSurfaceCatalog(
    surfaceModel: CatalogModelRow,
    schemaFromSurface: (surface: unknown) => ParameterSchema | null,
  ) {
    registerCatalogStore({
      async replaceProviderCatalog() {},
      async listActiveModels(modality) {
        return modality === "image" ? [surfaceModel] : [];
      },
      async getActiveModel() {
        return surfaceModel;
      },
      async isCatalogStale() {
        return false;
      },
    });
    registerProvider("openrouter", {
      port: {
        id: "openrouter",
        getBalance: async () => ({ balanceMicroUsd: null, unlimited: false, usage: null }),
        submit: async () => "task-1",
        poll: async () => ({ status: "queued", outputs: { outputs: [] }, usageCost: null }),
        cancel: async () => {},
        getBillingRecords: async () => [],
      },
      fetchCatalog: async () => ({ provider: "openrouter", models: [], modalities: [], fetchedAt: new Date() }),
      getParameterSchema: () => SCHEMA,
      schemaFromSurface,
    });
  }

  it("renders the chips from the STORED surface — the static schema is no longer the source", async () => {
    const { schemaFromOpenRouterSurface } = await import("../src/adapters/openrouter/parameters");
    registerSurfaceCatalog({ ...MODEL, parameterSurface: SURFACE }, schemaFromOpenRouterSurface);

    const html = await renderCreer();

    // Surface-driven options the static schema cannot produce (five-ratio
    // static world): the 18-ratio-style enum, the resolution tiers, and the
    // TRUE n bounds (10 as an option — the static output_count caps at 4).
    expect(html).toMatch(/<option[^>]*>9:16<\/option>/);
    expect(html).toMatch(/<option[^>]*>2K<\/option>/);
    expect(html).toMatch(/<option[^>]*>10<\/option>/);
    // The surface default is the SELECTED option of its select (2K, not 1K).
    expect(html).toContain('<option value="2K" selected="">2K</option>');
    expect(html).toContain('<option value="16:9" selected="">16:9</option>');
  });

  it("a model WITHOUT a stored surface keeps the static conservative chips (fallback, no regression)", async () => {
    registerSurfaceCatalog({ ...MODEL, parameterSurface: null }, () => null);

    const html = await renderCreer();

    // The static SCHEMA (ratio 1:1/16:9? no — options ["1:1"], output_count 1..4):
    // no surface-only option appears, the static one does.
    expect(html).toMatch(/<option[^>]*>1:1<\/option>/);
    expect(html).toMatch(/<option[^>]*>4<\/option>/);
    expect(html).not.toMatch(/<option[^>]*>9:16<\/option>/);
    expect(html).not.toMatch(/<option[^>]*>2K<\/option>/);
    expect(html).not.toMatch(/<option[^>]*>10<\/option>/);
  });
});

// ---------------------------------------------------------------------------
// Story 5.4 — video models are proposable on Créer: BOTH modalities merge
// into the composer, video chips come from the stored video surface, and a
// zero-field video surface NEVER falls back to the image static schema
// (S2FR-1 — no schema authority → no chips, never launchable).
// ---------------------------------------------------------------------------

describe("Créer video models (Story 5.4 — merged modalities)", () => {
  const VIDEO_SURFACE = {
    supported_aspect_ratios: ["16:9", "9:16"],
    supported_durations: [5, 8],
    supported_resolutions: ["720p", "1080p"],
    supported_frame_images: ["first_frame", "last_frame"],
    generate_audio: true,
  };
  const VIDEO_MODEL: CatalogModelRow = {
    provider: "openrouter",
    providerModelId: "openrouter/veo-video-fixture",
    label: "Veo Video Fixture",
    modality: "video",
    priceMicroUsd: null,
    parameterSurface: VIDEO_SURFACE,
  };

  function registerMergedCatalog(imageModels: CatalogModelRow[], videoModels: CatalogModelRow[]) {
    registerCatalogStore({
      async replaceProviderCatalog() {},
      async listActiveModels(modality) {
        return modality === "image" ? imageModels : videoModels;
      },
      async getActiveModel() {
        return null;
      },
      async isCatalogStale() {
        return false;
      },
    });
  }

  it("both rows merge into the model select (image first, video after) — the gate sees the MERGED list", async () => {
    const { schemaFromOpenRouterSurface } = await import("../src/adapters/openrouter/parameters");
    registerMergedCatalog([MODEL], [VIDEO_MODEL]);
    registerProvider("openrouter", {
      port: {
        id: "openrouter",
        getBalance: async () => ({ balanceMicroUsd: null, unlimited: false, usage: null }),
        submit: async () => "task-1",
        poll: async () => ({ status: "queued", outputs: { outputs: [] }, usageCost: null }),
        cancel: async () => {},
        getBillingRecords: async () => [],
      },
      fetchCatalog: async () => ({ provider: "openrouter", models: [], modalities: [], fetchedAt: new Date() }),
      getParameterSchema: () => SCHEMA,
      schemaFromSurface: schemaFromOpenRouterSurface,
    });

    const html = await renderCreer();

    expect(html).not.toContain("Catalogue en cours de synchronisation");
    // Both rows feed the merged model select (image first, video after).
    expect(html).toContain(`value="${VIDEO_MODEL.providerModelId}"`);
    expect(html).toContain(`value="${MODEL.providerModelId}"`);
    // The image row (first) is the default selection.
    expect(html).toMatch(/<option[^>]*selected[^>]*>[^<]*Z-Image Fixture/);
  });

  it("video rows carry duration/ratio/resolution chips from the STORED video surface (S2FR/FR-6a)", async () => {
    const { schemaFromOpenRouterSurface } = await import("../src/adapters/openrouter/parameters");
    // Video-ONLY catalog: also proves the stale/empty gate sees the merged
    // list (a video-only catalog is a renderable catalog).
    registerMergedCatalog([], [VIDEO_MODEL]);
    registerProvider("openrouter", {
      port: {
        id: "openrouter",
        getBalance: async () => ({ balanceMicroUsd: null, unlimited: false, usage: null }),
        submit: async () => "task-1",
        poll: async () => ({ status: "queued", outputs: { outputs: [] }, usageCost: null }),
        cancel: async () => {},
        getBillingRecords: async () => [],
      },
      fetchCatalog: async () => ({ provider: "openrouter", models: [], modalities: [], fetchedAt: new Date() }),
      getParameterSchema: () => SCHEMA,
      schemaFromSurface: schemaFromOpenRouterSurface,
    });

    const html = await renderCreer();

    expect(html).not.toContain("Catalogue en cours de synchronisation");
    expect(html).toContain(`value="${VIDEO_MODEL.providerModelId}"`);
    // Video chips from the stored surface: durations (stringified selects),
    // ratios, resolutions — the image static schema never renders them.
    expect(html).toMatch(/<option[^>]*>5<\/option>/);
    expect(html).toMatch(/<option[^>]*>8<\/option>/);
    expect(html).toMatch(/<option[^>]*>16:9<\/option>/);
    expect(html).toMatch(/<option[^>]*>720p<\/option>/);
    expect(html).toMatch(/<option[^>]*>1080p<\/option>/);
    // Story 5.5: the frame slots render from the SAME surface (the surface
    // values, surface order) — the Prompt bar's typed slots.
    expect(html).toContain("Référence Départ");
    expect(html).toContain("Référence Fin");
    expect(html).not.toContain("Référence Personnage");
    expect(html).not.toContain("Référence Style");
  });

  it("a zero-field video surface gets NO static image schema — no schema authority, never the image chips (S2FR-1)", async () => {
    const { schemaFromOpenRouterSurface } = await import("../src/adapters/openrouter/parameters");
    // Video-ONLY catalog with a flux-video-edit-style row: the surface maps
    // to ZERO fields.
    registerMergedCatalog([], [{ ...VIDEO_MODEL, parameterSurface: { seed: true, pricing_skus: { duration_seconds: "0.12" } } }]);
    registerProvider("openrouter", {
      port: {
        id: "openrouter",
        getBalance: async () => ({ balanceMicroUsd: null, unlimited: false, usage: null }),
        submit: async () => "task-1",
        poll: async () => ({ status: "queued", outputs: { outputs: [] }, usageCost: null }),
        cancel: async () => {},
        getBillingRecords: async () => [],
      },
      fetchCatalog: async () => ({ provider: "openrouter", models: [], modalities: [], fetchedAt: new Date() }),
      // The static schema is image-shaped — a video row must never receive it.
      getParameterSchema: () => SCHEMA,
      schemaFromSurface: schemaFromOpenRouterSurface,
    });

    const html = await renderCreer();

    // The row stays listed (existing stance) but carries NO schema authority:
    // the image static chips never render for it, and the launch paths would
    // refuse (LAUNCH_MODEL_UNKNOWN_MESSAGE).
    expect(html).toContain(`value="${VIDEO_MODEL.providerModelId}"`);
    expect(html).not.toContain("Nombre d&#x27;images");
    expect(html).not.toMatch(/<option[^>]*>4<\/option>/);
    // No schema → no effective params → the closed unpriced tolerance.
    expect(html).toContain("Prix indisponible");
  });
});

// ---------------------------------------------------------------------------
// Story 5.2 review patch — the resolve seam's drift tolerance at the page:
// a row whose provider id is valid but whose module is UNREGISTERED is
// skipped by the page loop (the resolver degrades internally) — the page
// still renders the remaining models, never a 500.
// ---------------------------------------------------------------------------

describe("Créer page — deployment-drift tolerance (Story 5.2)", () => {
  it("a valid provider id with no registered module is skipped — the page renders, never a 500", async () => {
    // Re-register the store with a DRIFTED row (openrouter rows stay active
    // while the openrouter module is unregistered in this process).
    registerCatalogStore({
      async replaceProviderCatalog() {},
      async listActiveModels(modality) {
        return modality === "image"
          ? [{ ...MODEL, providerModelId: "openrouter/drifted-row" }]
          : [];
      },
      async getActiveModel() {
        return null;
      },
      async isCatalogStale() {
        return false;
      },
    });
    // NOTE: the openrouter module registered in beforeEach stays in the
    // globalThis registry — CLEAR the registry so the module is genuinely
    // unregistered in this process (restored afterwards for later tests).
    const registryKey = "__nova_providerRegistry__";
    const savedRegistry = (globalThis as Record<string, unknown>)[registryKey];
    delete (globalThis as Record<string, unknown>)[registryKey];
    try {
      const html = await renderCreer();
      // The page still renders (never a 500): the drifted row keeps its model
      // chip (the resolver degraded to null — no param chips render for it).
      expect(html).toContain('value="openrouter/drifted-row"');
      expect(html).not.toContain("Paramètre invalide");
    } finally {
      (globalThis as Record<string, unknown>)[registryKey] = savedRegistry;
    }
  });
});
