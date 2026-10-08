import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

import type { SafeKeyRecord } from "../src/ports/key-store.port";
import { EmptyState } from "../src/components/empty-state";

/**
 * First-launch empty states (Story 1.5, UX-DR13): one shared shape on the
 * three protected surfaces. The Créer decision is server-side through core
 * (a key counts as connected only with `status: "active"`); session reads and
 * the key list are mocked here. Note: the `(protected)` layout guard itself is
 * not exercised by session-guard.test.ts (which tests `requireSession`
 * directly), so an explicit layout redirect test is included below.
 */
const OPERATOR = { id: "user-1", email: "operator@example.fr", name: "Opérateur", emailVerified: true, image: null };

const headersMock = vi.fn();
const listKeysMock = vi.fn();
const redirects: string[] = [];

vi.mock("next/headers", () => ({ headers: () => headersMock() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    redirects.push(path);
  },
  // Story 2.5: the chips client component uses useRouter().refresh() after a
  // successful launch.
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("@/adapters/auth/register", () => ({}));
vi.mock("@/adapters/persistence/register", () => ({}));
vi.mock("../src/core/keys", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listKeys: (...args: unknown[]) => listKeysMock(...args),
}));

function makeKey(status: SafeKeyRecord["status"]): SafeKeyRecord {
  return {
    id: "key-1",
    provider: "openrouter",
    label: "OpenRouter principal",
    last4: "a1b2",
    status,
    lastTestCode: null,
    createdAt: new Date("2026-10-03T12:00:00Z").toISOString(),
  };
}

const { registerAuthGateway } = await import("../src/core/auth/registry");
const { registerGenerations } = await import("../src/core/jobs/registry");
const { registerProjects } = await import("../src/core/projects/registry");
const { registerStorage } = await import("../src/core/storage/registry");

// Story 2.5: Créer renders the server-state grid below the composer — the
// ports must be registered with empty fakes for every render (no generations
// → the grid renders nothing).
function registerEmptyGenerationPorts() {
  // Story 3.6: the Bibliothèque reads the operator's projects too (the
  // manager + filter options) — empty here.
  registerProjects({
    async create() {
      throw new Error("not used");
    },
    async list() {
      return [];
    },
    async get() {
      return null;
    },
    async rename() {
      return null;
    },
    async remove() {
      return false;
    },
  });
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
    async remove() { return false; },
    async setFavorite() { return null; },
    async reconcileGenerationCost() { return false; },
    async listSpendRowsForUser() { return []; }
  });
  registerStorage({
    async deleteObject() {},
    async get() { return null; },
    async put() { throw new Error("not used"); },
    async signedGetUrl() { return ""; },
  });
}
const { registerCatalogStore } = await import("../src/core/providers/catalog-registry");
const { registerProvider } = await import("../src/core/providers/registry");
const { microUsd } = await import("../src/core/shared/micro-usd");

beforeEach(() => {
  vi.clearAllMocks();
});

async function renderCreer(): Promise<string> {
  const CreerPage = (await import("../src/app/(protected)/creer/page")).default;
  // Story 3.4: the page takes the Next 16 async searchParams — plain Créer
  // renders with no reuse/reference param present.
  return renderToString(await CreerPage({ searchParams: Promise.resolve({}) }));
}

describe("EmptyState component (Story 1.5 shared shape)", () => {
  it("renders title, line and the outline CTA with the pinned classes", () => {
    const html = renderToString(
      <EmptyState
        title="Titre"
        line="Ligne explicative."
        cta={{ label: "Créer", href: "/creer" }}
      />,
    );
    expect(html).toContain("Titre");
    expect(html).toContain("Ligne explicative.");
    expect(html).toContain('href="/creer"');
    // Outline CTA: Generate-button shape minus the fill (1 px interactive
    // border, radius 8, transparent background), 13 px / 600 text.
    expect(html).toContain("rounded-control");
    expect(html).toContain("border-border-interactive");
    expect(html).toContain("text-sm font-semibold");
    expect(html).not.toContain("bg-accent");
    // Title 16 px weight 600, line 13 px tertiary, ≥ 8 px gap.
    expect(html).toContain("text-lg font-semibold");
    expect(html).toContain("text-sm text-text-tertiary");
    expect(html).toContain("gap-2");
  });

  it("renders no CTA when none is provided (neutral placeholder)", () => {
    const html = renderToString(<EmptyState title="Titre" line="Ligne." />);
    expect(html).toContain("Titre");
    expect(html).not.toContain("<a");
  });
});

describe("Créer first-launch decision (Story 1.5, UX-DR13)", () => {
  it("renders the first-launch empty state when no key exists", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
    registerEmptyGenerationPorts();
    listKeysMock.mockResolvedValue([]);

    const html = await renderCreer();
    expect(html).toContain("Connectez votre première clé");
    expect(html).toContain("aucune génération sans clé connectée");
    expect(html).toContain("Connect / Clés");
    expect(html).toContain('href="/"');
    expect(listKeysMock).toHaveBeenCalledWith("user-1");
  });

  it("treats pending-only keys as not connected (first-launch state still)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
    registerEmptyGenerationPorts();
    listKeysMock.mockResolvedValue([makeKey("pending"), makeKey("failed")]);

    const html = await renderCreer();
    expect(html).toContain("Connectez votre première clé");
    expect(html).toContain("Connect / Clés");
    expect(html).not.toContain("Prêt à créer");
  });

  it("renders the neutral placeholder when an active key is connected but the catalog is empty (Story 2.2)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
    registerEmptyGenerationPorts();
    listKeysMock.mockResolvedValue([makeKey("active")]);
    registerCatalogStore({
      replaceProviderCatalog: vi.fn(),
      listActiveModels: vi.fn(async () => []),
      getActiveModel: vi.fn(async () => null),
      isCatalogStale: vi.fn(async () => true),
    });

    const html = await renderCreer();
    expect(html).toContain("Catalogue en cours de synchronisation…");
    expect(html).not.toContain("Connect / Clés");
    expect(html).not.toContain("<a");
  });

  it("renders the parameter chips when an active key + synced catalog exist (Story 2.2)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
    registerEmptyGenerationPorts();
    listKeysMock.mockResolvedValue([makeKey("active")]);
    registerCatalogStore({
      replaceProviderCatalog: vi.fn(),
      listActiveModels: vi.fn(async () => [
        {
          provider: "openrouter",
          providerModelId: "openrouter/z-image-fixture",
          label: "Z-Image Fixture",
          modality: "image" as const,
          priceMicroUsd: microUsd(10_000),
          parameterSurface: null,
        },
      ]),
      getActiveModel: vi.fn(async () => null),
      isCatalogStale: vi.fn(async () => false),
    });
    registerProvider("openrouter", {
      port: {
        id: "openrouter",
        getBalance: async () => ({ balanceMicroUsd: null, unlimited: false, usage: null }),
        submit: async () => "task",
        poll: async () => ({ status: "completed" as const, outputs: { outputs: [] }, usageCost: null }),
        cancel: async () => {},
        getBillingRecords: async () => [],
      },
      fetchCatalog: async () => {
        throw new Error("web never fetches the catalog");
      },
      getParameterSchema: () => ({
        fields: [
          { id: "ratio", label: "Ratio", kind: "select", options: ["1:1", "16:9"], default: "1:1" },
        ],
      }),
      schemaFromSurface: () => null,
    });

    const html = await renderCreer();
    // The chips row is the surface — no misleading Connect CTA, no placeholder.
    expect(html).toContain("Modèle");
    expect(html).toContain("Z-Image Fixture");
    expect(html).toMatch(/<option[^>]*>1:1<\/option>/);
    expect(html).not.toContain("Connect / Clés");
    expect(html).not.toContain("<a");
  });

  it("renders the info line when models exist but the catalog is stale (Story 2.2)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
    registerEmptyGenerationPorts();
    listKeysMock.mockResolvedValue([makeKey("active")]);
    registerCatalogStore({
      replaceProviderCatalog: vi.fn(),
      listActiveModels: vi.fn(async () => [
        {
          provider: "openrouter",
          providerModelId: "openrouter/z-image-fixture",
          label: "Z-Image Fixture",
          modality: "image" as const,
          priceMicroUsd: microUsd(10_000),
          parameterSurface: null,
        },
      ]),
      getActiveModel: vi.fn(async () => null),
      isCatalogStale: vi.fn(async () => true),
    });

    const html = await renderCreer();
    // Models exist but the catalog is stale — the info line replaces the
    // chips (the || isCatalogStale() half of the branch, never short-circuited).
    expect(html).toContain("Catalogue en cours de synchronisation…");
    expect(html).not.toContain("Z-Image Fixture");
    expect(html).not.toContain("Connect / Clés");
  });

  it("renders the generation grid from server state with rows (Story 2.5, UX-DR19)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
    registerEmptyGenerationPorts();
    // One queued row — the grid restore MUST render it from server state.
    registerGenerations({
      async launch() {
        throw new Error("not used");
      },
      async transition() {},
      async get() {
        return null;
      },
      async getForUser() {
        return null;
      },
      async listForUser() {
        return [
          {
            id: "gen-1",
            userId: OPERATOR.id,
            provider: "openrouter",
            providerModelId: "openrouter/z-image-fixture",
            modelLabel: "Z-Image Fixture",
            kind: "image" as const,
            prompt: "un chat astronaute",
            params: {},
            references: [],
            keyId: "key-1",
            providerTaskId: null,
            status: "queued" as const,
            billed: false,
            stale: false,
            favorite: false,
            projectId: null,
            costSource: null,
            estimatedCost: microUsd(19_000),
            pricedAt: new Date().toISOString(),
            realCost: null,
            rawCostUsd: null,
            isByok: null,
            outputs: null,
            errorCode: null,
            errorMessage: null,
            createdAt: new Date().toISOString(),
            startedAt: null,
            completedAt: null,
            updatedAt: new Date().toISOString(),
          },
        ];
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
    registerCatalogStore({
      replaceProviderCatalog: vi.fn(),
      listActiveModels: vi.fn(async () => [
        {
          provider: "openrouter",
          providerModelId: "openrouter/z-image-fixture",
          label: "Z-Image Fixture",
          modality: "image" as const,
          priceMicroUsd: microUsd(10_000),
          parameterSurface: null,
        },
      ]),
      getActiveModel: vi.fn(async () => null),
      isCatalogStale: vi.fn(async () => false),
    });
    registerProvider("openrouter", {
      port: {
        id: "openrouter",
        getBalance: async () => ({ balanceMicroUsd: null, unlimited: false, usage: null }),
        submit: async () => "task",
        poll: async () => ({ status: "completed" as const, outputs: { outputs: [] }, usageCost: null }),
        cancel: async () => {},
        getBillingRecords: async () => [],
      },
      fetchCatalog: async () => {
        throw new Error("web never fetches the catalog");
      },
      getParameterSchema: () => ({
        fields: [
          { id: "ratio", label: "Ratio", kind: "select", options: ["1:1", "16:9"], default: "1:1" },
        ],
      }),
      schemaFromSurface: () => null,
    });

    const html = await renderCreer();
    // The card renders from the row: state label + excerpt + model + Cancel.
    expect(html).toContain("File d&#x27;attente");
    expect(html).toContain("un chat astronaute");
    expect(html).toContain("Z-Image Fixture");
    expect(html).toContain("Annuler");
    // Story 2.6 composition = the tab-order floor (UX-DR18): the JOB STRIP
    // renders BEFORE the composer markup (chips → slots → prompt → Generate)
    // — a page reverted to render ParameterChips first must fail here.
    const stripAt = html.indexOf("Suivi des générations en cours");
    expect(stripAt).toBeGreaterThan(-1); // the strip IS rendered (queued row)
    expect(stripAt).toBeLessThan(html.indexOf('aria-label="Modèle"'));
    // Static restore: the GRID section carries no announcement (the composer's
    // reference counter keeps its own aria-live — pre-existing, Story 2.4).
    const gridSection = html.slice(html.indexOf("Vos générations"));
    expect(gridSection).not.toContain("aria-live");
  });
});

describe("(protected) layout guard (Story 1.5)", () => {
  it("redirects unauthenticated visitors to /connexion", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });

    const ProtectedLayout = (await import("../src/app/(protected)/layout")).default;
    await ProtectedLayout({ children: Promise.resolve(null) as unknown as React.ReactNode });

    expect(redirects).toEqual(["/connexion"]);
  });
});

describe("Bibliothèque and Dépenses pinned empty states (Story 1.5)", () => {
  it("renders « Bibliothèque vide » with the CTA to Créer (Story 3.1: still the zero-views fallback of the async server page)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
    registerEmptyGenerationPorts();
    const BibliothequePage = (await import("../src/app/(protected)/bibliotheque/page")).default;
    const html = renderToString(await BibliothequePage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("Bibliothèque vide");
    expect(html).toContain("coût réel, sa durée et ses paramètres");
    expect(html).toContain("Créer");
    expect(html).toContain('href="/creer"');
  });

  it("renders « Aucune génération pour l'instant » with the CTA to Créer", async () => {
    const DepensesPage = (await import("../src/app/(protected)/depenses/page")).default;
    const html = renderToString(
      await DepensesPage({ searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain("Aucune génération pour l&#x27;instant");
    expect(html).toContain("dérivées exactement de vos enregistrements de galerie");
    expect(html).toContain("Créer");
    expect(html).toContain('href="/creer"');
  });
});
