/**
 * Story 2.5 — generation server actions: unauthenticated denial
 * (SESSION_EXPIRED), LaunchValidationError/LaunchParametersError surfacing
 * their French copy (never the generic line), unexpected failures kept
 * generic, success returning data (+ revalidatePath), and cancel mapping
 * GenerationAccessError (keys-actions idiom).
 *
 * Story 5.5 (AC-2): the MODEL fixture carries a STORED image surface
 * (interacted with through the REAL `schemaFromOpenRouterSurface`) — the
 * launches with a `depart` reference ride the model-slot gate. The
 * surface-less AC-3 change has its own pinned tests (slots suite).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const SESSION_USER = { id: "user-1", email: "operator@example.fr", name: "Opérateur", emailVerified: true, image: null };

const headersMock = vi.fn();
const revalidateMock = vi.fn();

vi.mock("next/headers", () => ({
  headers: () => headersMock(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: revalidateMock,
}));

vi.mock("@/adapters/auth/register", () => ({}));
vi.mock("@/adapters/persistence/register", () => ({}));
vi.mock("@/adapters/providers/register", () => ({}));

const { registerAuthGateway } = await import("../src/core/auth/registry");
const { registerCatalogStore } = await import("../src/core/providers/catalog-registry");
const { registerProvider } = await import("../src/core/providers/registry");
const { registerKeyStore } = await import("../src/core/keys/registry");
const { registerProjects } = await import("../src/core/projects/registry");
const { registerGenerations } = await import("../src/core/jobs/registry");
const { registerStorage } = await import("../src/core/storage/registry");
const { schemaFromOpenRouterSurface } = await import("../src/adapters/openrouter/parameters");
const { microUsd } = await import("../src/core/shared/micro-usd");

const MODEL = {
  provider: "openrouter",
  providerModelId: "openrouter/test-image",
  label: "Test Image",
  modality: "image" as const,
  priceMicroUsd: microUsd(5_000_000),
  // Story 5.5 (AC-2): the fixture carries a STORED surface — the launch path
  // resolves the row schema through the registered adapter's real
  // `schemaFromSurface`, so the depart slot is launchable here (and a
  // surface-less model would expose NO slots — AC-3 has its own suite).
  parameterSurface: {
    supported_parameters: {
      aspect_ratio: { type: "string", enum: ["1:1", "16:9"], default: "1:1" },
      n: { type: "integer", minimum: 1, maximum: 1, default: 1 },
      // Story 5.5: the four slots this suite launches with must exist on the
      // surface — the model capacity field (AC-1's exact-max idiom) restores
      // the reference-carrying launches (upload + reuse) these tests pin.
      input_references: { type: "integer", minimum: 0, maximum: 4, default: 0 },
    },
  },
};

const SCHEMA: import("../src/ports/catalog.port").ParameterSchema = {
  fields: [
    { id: "ratio", label: "Ratio", kind: "select" as const, options: ["1:1"], default: "1:1" },
  ],
};

function registerHappyPorts() {
  registerCatalogStore({
    async replaceProviderCatalog() {},
    async listActiveModels(modality) {
      return modality === "image" ? [MODEL] : [];
    },
    async getActiveModel(_provider, providerModelId) {
      // Story 5.5 (AC-2): the launch path resolves the row schema through
      // this point read — the MODEL row's STORED surface makes the depart
      // slot launchable here (AC-3's surface-less change has its own suite).
      return providerModelId === MODEL.providerModelId ? MODEL : null;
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
    // Story 5.5: the real interpreter — capability derives from the STORED
    // surface, not from a stub (AC-2).
    schemaFromSurface: schemaFromOpenRouterSurface,
  });
  registerKeyStore({
    async findActiveKeyIdByProvider() {
      return "key-1";
    },
  } as never);
  registerStorage({
    async deleteObject() {},
    async get() { return null; },
    async put(key) {
      return { bytes: key.length };
    },
    async signedGetUrl(key) {
      return `https://signed/${key}`;
    },
  });
}

function registerGenerationsPort() {
  const launched: string[] = [];
  registerGenerations({
    async launch(command) {
      launched.push(command.id);
      return { id: command.id };
    },
    async transition() {},
    async get() {
      return null;
    },
    async getForUser() {
      return null;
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
  return launched;
}

afterEach(() => {
  headersMock.mockReset();
  revalidateMock.mockReset();
});

async function importActions() {
  return import("../src/app/actions/generations");
}

describe("generation server actions (Story 2.5)", () => {
  it("denies unauthenticated calls with SESSION_EXPIRED", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });
    const { launchGenerationAction, cancelGenerationAction } = await importActions();

    await expect(
      launchGenerationAction({ prompt: "x", modelId: "m", params: {}, references: [] }),
    ).resolves.toMatchObject({ ok: false, error: "Session expirée. Reconnectez-vous." });
    await expect(cancelGenerationAction("gen-1")).resolves.toMatchObject({ ok: false });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("surfaces the core French validation copy, not the generic failure", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    registerGenerationsPort();
    const { launchGenerationAction } = await importActions();

    const emptyPrompt = await launchGenerationAction({ prompt: "  ", modelId: MODEL.providerModelId, params: {}, references: [] });
    expect(emptyPrompt.ok).toBe(false);
    expect(emptyPrompt.error).toBe("Décrivez votre génération avant de lancer : le prompt est vide.");

    const badParam = await launchGenerationAction({
      prompt: "x",
      modelId: MODEL.providerModelId,
      params: { surprise: 1 },
      references: [],
    });
    expect(badParam.ok).toBe(false);
    expect(badParam.error).toContain("surprise");
    expect(badParam.error).not.toBe("L'opération a échoué. Réessayez dans un instant.");
  });

  it("returns the id and revalidates /creer on success", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    const launched = registerGenerationsPort();
    const { launchGenerationAction } = await importActions();

    const result = await launchGenerationAction({
      prompt: "un chat",
      modelId: MODEL.providerModelId,
      params: {},
      references: [
        {
          kind: "upload",
          slot: "depart",
          fileName: "ref.png",
          contentType: "image/png",
          base64: Buffer.from("png").toString("base64"),
        },
      ],
    });

    expect(result).toMatchObject({ ok: true, data: { id: expect.any(String) } });
    expect(launched).toHaveLength(1);
    expect(revalidateMock).toHaveBeenCalledWith("/creer");
  });

  it("keeps unexpected failures generic (no internals)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    registerGenerationsPort();
    // A storage outage on the reference upload → generic retryable copy.
    registerStorage({
      async deleteObject() {},
      async get() { return null; },
      async put() {
        throw new Error("bucket down");
      },
      async signedGetUrl() {
        return "";
      },
    });
    const { launchGenerationAction } = await importActions();

    const result = await launchGenerationAction({
      prompt: "x",
      modelId: MODEL.providerModelId,
      params: {},
      references: [
        {
          kind: "upload",
          slot: "depart",
          fileName: "ref.png",
          contentType: "image/png",
          base64: Buffer.from("png").toString("base64"),
        },
      ],
    });
    expect(result).toEqual({ ok: false, error: "L'opération a échoué. Réessayez dans un instant." });
  });

  it("cancel maps GenerationAccessError to its French message", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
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
    const { cancelGenerationAction } = await importActions();

    await expect(cancelGenerationAction("gone")).resolves.toEqual({
      ok: false,
      error: "Génération introuvable.",
    });
  });
});

// ---------------------------------------------------------------------------
// Story 2.7 — the relaunch action: auth, French error paths, success revalidate
// ---------------------------------------------------------------------------

describe("relaunchGenerationAction (Story 2.7)", () => {
  it("denies unauthenticated calls with SESSION_EXPIRED", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });
    const { relaunchGenerationAction } = await importActions();

    await expect(relaunchGenerationAction("gen-1")).resolves.toMatchObject({
      ok: false,
      error: "Session expirée. Reconnectez-vous.",
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("surfaces the core French copy for a non-terminal row and the access error, verbatim", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    const { relaunchGenerationAction } = await importActions();
    const { GenerationAccessError } = await import("../src/core/jobs/generation");

    // Non-terminal → LaunchValidationError with the terminal-only copy.
    registerGenerations({
      async launch() {
        throw new Error("not used");
      },
      async transition() {},
      async get() {
        return null;
      },
      async getForUser() {
        return {
          id: "gen-1",
          userId: SESSION_USER.id,
          provider: "openrouter",
          providerModelId: "openrouter/test-image",
          modelLabel: "Test Image",
          kind: "image" as const,
          prompt: "un chat",
          params: {},
          references: [],
          keyId: "key-1",
          providerTaskId: "task-1",
          status: "running" as const,
          billed: null,
          stale: false,
          favorite: false,
          projectId: null,
          costSource: null,
          estimatedCost: microUsd(5_000_000),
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
        };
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
    const nonTerminal = await relaunchGenerationAction("gen-1");
    expect(nonTerminal.ok).toBe(false);
    expect(nonTerminal.error).toBe("Seules les générations échouées ou annulées peuvent être relancées.");

    // A vanished/foreign row → the access copy.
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
    const gone = await relaunchGenerationAction("gone");
    expect(gone.ok).toBe(false);
    expect(gone.error).toBe(new GenerationAccessError("Génération introuvable.").message);
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("returns the NEW id and revalidates /creer on success (core relaunch path ran)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    const launched: string[] = [];
    registerGenerations({
      async launch(command) {
        launched.push(command.id);
        return { id: command.id };
      },
      async transition() {},
      async get() {
        return null;
      },
      async getForUser() {
        return {
          id: "gen-1",
          userId: SESSION_USER.id,
          provider: "openrouter",
          providerModelId: "openrouter/test-image",
          modelLabel: "Test Image",
          kind: "image" as const,
          prompt: "un chat",
          params: {},
          references: [],
          keyId: "key-1",
          providerTaskId: "task-1",
          status: "failed" as const,
          billed: null,
          stale: false,
          favorite: false,
          projectId: null,
          costSource: null,
          estimatedCost: microUsd(5_000_000),
          pricedAt: new Date().toISOString(),
          realCost: null,
          rawCostUsd: null,
          isByok: null,
          outputs: null,
          errorCode: "provider_error",
          errorMessage: "Le fournisseur est momentanément indisponible.",
          createdAt: new Date().toISOString(),
          startedAt: null,
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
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
    const { relaunchGenerationAction } = await importActions();

    const result = await relaunchGenerationAction("gen-1");
    expect(result).toMatchObject({ ok: true, data: { id: expect.any(String) } });
    expect(result.data?.id).not.toBe("gen-1");
    expect(launched).toHaveLength(1);
    expect(revalidateMock).toHaveBeenCalledWith("/creer");
  });
});

// ---------------------------------------------------------------------------
// Story 3.4 — the variation action + the reuse reference payload passthrough
// ---------------------------------------------------------------------------

describe("varyGenerationAction (Story 3.4)", () => {
  it("denies unauthenticated calls with SESSION_EXPIRED", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });
    const { varyGenerationAction } = await importActions();

    await expect(varyGenerationAction("gen-1")).resolves.toMatchObject({
      ok: false,
      error: "Session expirée. Reconnectez-vous.",
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("surfaces the core French copy for a non-completed row, verbatim", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    registerGenerations({
      async launch() {
        throw new Error("not used");
      },
      async transition() {},
      async get() {
        return null;
      },
      async getForUser() {
        return {
          id: "gen-1",
          userId: SESSION_USER.id,
          provider: "openrouter",
          providerModelId: "openrouter/test-image",
          modelLabel: "Test Image",
          kind: "image" as const,
          prompt: "un chat",
          params: {},
          references: [],
          keyId: "key-1",
          providerTaskId: "task-1",
          status: "queued" as const,
          billed: null,
          stale: false,
          favorite: false,
          projectId: null,
          costSource: null,
          estimatedCost: microUsd(5_000_000),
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
        };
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
    const { varyGenerationAction } = await importActions();

    await expect(varyGenerationAction("gen-1")).resolves.toEqual({
      ok: false,
      error: "Seules les générations terminées peuvent être variées.",
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("returns the NEW id and revalidates /creer on success (core variation path ran)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    const launched: string[] = [];
    registerGenerations({
      async launch(command) {
        launched.push(command.id);
        return { id: command.id };
      },
      async transition() {},
      async get() {
        return null;
      },
      async getForUser() {
        return {
          id: "gen-1",
          userId: SESSION_USER.id,
          provider: "openrouter",
          providerModelId: "openrouter/test-image",
          modelLabel: "Test Image",
          kind: "image" as const,
          prompt: "un chat",
          params: {},
          references: [],
          keyId: "key-1",
          providerTaskId: null,
          status: "completed" as const,
          billed: true,
          stale: false,
          favorite: false,
          projectId: null,
          costSource: "provider",
          estimatedCost: microUsd(5_000_000),
          pricedAt: new Date().toISOString(),
          realCost: microUsd(5_000_000),
          rawCostUsd: 5,
          isByok: false,
          outputs: [{ key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 42 }],
          errorCode: null,
          errorMessage: null,
          createdAt: new Date().toISOString(),
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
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
    const { varyGenerationAction } = await importActions();

    const result = await varyGenerationAction("gen-1");
    expect(result).toMatchObject({ ok: true, data: { id: expect.any(String) } });
    expect(result.data?.id).not.toBe("gen-1");
    expect(launched).toHaveLength(1);
    expect(revalidateMock).toHaveBeenCalledWith("/creer");
  });
});

describe("the reuse reference payload (Story 3.4 — decode passthrough)", () => {
  it("decodes a reuse payload into the core reuse input and records the claimed object VERBATIM", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    const commands: { references: readonly unknown[] }[] = [];
    registerGenerations({
      async launch(command) {
        commands.push({ references: command.references });
        return { id: command.id };
      },
      async transition() {},
      async get() {
        return null;
      },
      async getForUser(_id: string, userId: string) {
        if (_id !== "gen-src") return null;
        return {
          id: "gen-src",
          userId,
          provider: "openrouter",
          providerModelId: "openrouter/test-image",
          modelLabel: "Test Image",
          kind: "image" as const,
          prompt: "source",
          params: {},
          references: [
            { slot: "depart", key: "references/user-1/gen-src/depart.png", contentType: "image/png", bytes: 3 },
          ],
          keyId: "key-1",
          providerTaskId: null,
          status: "completed" as const,
          billed: true,
          stale: false,
          favorite: false,
          projectId: null,
          costSource: "provider",
          estimatedCost: microUsd(5_000_000),
          pricedAt: new Date().toISOString(),
          realCost: microUsd(5_000_000),
          rawCostUsd: 5,
          isByok: false,
          outputs: [{ key: "generations/user-1/gen-src/0.png", contentType: "image/png", bytes: 42 }],
          errorCode: null,
          errorMessage: null,
          createdAt: new Date().toISOString(),
          startedAt: null,
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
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
    const { launchGenerationAction } = await importActions();

    const result = await launchGenerationAction({
      prompt: "un chat",
      modelId: MODEL.providerModelId,
      params: {},
      references: [
        {
          kind: "reuse",
          slot: "depart",
          sourceGenerationId: "gen-src",
          sourceKey: "generations/user-1/gen-src/0.png",
          contentType: "image/png",
        },
      ],
    });

    expect(result).toMatchObject({ ok: true, data: { id: expect.any(String) } });
    expect(commands).toHaveLength(1);
    // The claimed OUTPUT object is recorded verbatim — no re-upload, no copy.
    expect(commands[0]!.references).toEqual([
      { slot: "depart", key: "generations/user-1/gen-src/0.png", contentType: "image/png", bytes: 42 },
    ]);
  });

  it("a tampered reuse payload (foreign source) is French-rejected and enqueues nothing", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    const launched = registerGenerationsPort();
    const { launchGenerationAction } = await importActions();

    const result = await launchGenerationAction({
      prompt: "un chat",
      modelId: MODEL.providerModelId,
      params: {},
      references: [
        {
          kind: "reuse",
          slot: "depart",
          sourceGenerationId: "gen-foreign",
          sourceKey: "references/rogue/obj.png",
          contentType: "image/png",
        },
      ],
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(
      "Référence réutilisée introuvable : la génération source n'est plus accessible.",
    );
    expect(launched).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Story 3.5 — toggleGenerationFavoriteAction
// ---------------------------------------------------------------------------

describe("toggleGenerationFavoriteAction (Story 3.5)", () => {
  it("denies unauthenticated calls with SESSION_EXPIRED", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });
    const { toggleGenerationFavoriteAction } = await importActions();

    await expect(toggleGenerationFavoriteAction("gen-1", true)).resolves.toEqual({
      ok: false,
      error: "Session expirée. Reconnectez-vous.",
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("maps an absent or foreign id to the French not-found copy — nothing revalidated", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    registerGenerationsPort(); // getForUser → null (absent/foreign)
    const { toggleGenerationFavoriteAction } = await importActions();

    await expect(toggleGenerationFavoriteAction("gone", true)).resolves.toEqual({
      ok: false,
      error: "Génération introuvable.",
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("persists the flip through the guarded port write and revalidates /bibliotheque", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    const ownedRow = {
      id: "gen-1",
      userId: SESSION_USER.id,
      provider: "openrouter",
      providerModelId: "openrouter/test-image",
      modelLabel: "Test Image",
      kind: "image" as const,
      prompt: "un chat",
      params: {},
      references: [],
      keyId: "key-1",
      providerTaskId: "task-1",
      status: "completed" as const,
      billed: true,
      stale: false,
      favorite: false,
      projectId: null,
      costSource: "provider" as const,
      estimatedCost: microUsd(5_000_000),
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
    };
    const writes: { id: string; userId: string; favorite: boolean }[] = [];
    registerGenerations({
      async launch() {
        throw new Error("not used");
      },
      async transition() {},
      async get() {
        return null;
      },
      async getForUser(id, userId) {
        return id === "gen-1" && userId === SESSION_USER.id ? ownedRow : null;
      },
      async listForUser() {
        return [];
      },
      async touch() {
        return null;
      },
      async setProject() { return null; },
      async remove() { return false; },
      async setFavorite(id, userId, favorite) {
        writes.push({ id, userId, favorite });
        return { ...ownedRow, favorite };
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
      async reconcileGenerationCost() {
        return false;
      },
      async listSpendRowsForUser() { return []; }
    });
    const { toggleGenerationFavoriteAction } = await importActions();

    await expect(toggleGenerationFavoriteAction("gen-1", true)).resolves.toEqual({
      ok: true,
      data: true,
    });
    expect(writes).toEqual([{ id: "gen-1", userId: SESSION_USER.id, favorite: true }]);
    expect(revalidateMock).toHaveBeenCalledWith("/bibliotheque");
  });

  it("keeps unexpected failures generic", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    registerGenerations({
      async launch() {
        throw new Error("not used");
      },
      async transition() {},
      async get() {
        return null;
      },
      async getForUser() {
        return {
          id: "gen-1",
          userId: SESSION_USER.id,
          provider: "openrouter",
          providerModelId: "openrouter/test-image",
          modelLabel: "Test Image",
          kind: "image" as const,
          prompt: "un chat",
          params: {},
          references: [],
          keyId: "key-1",
          providerTaskId: "task-1",
          status: "completed" as const,
          billed: true,
          stale: false,
          favorite: false,
          projectId: null,
          costSource: "provider" as const,
          estimatedCost: microUsd(5_000_000),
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
        };
      },
      async listForUser() {
        return [];
      },
      async touch() {
        return null;
      },
      async setProject() { return null; },
      async remove() { return false; },
      async setFavorite() {
        throw new Error("db down");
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
      async reconcileGenerationCost() {
        return false;
      },
      async listSpendRowsForUser() { return []; }
    });
    const { toggleGenerationFavoriteAction } = await importActions();

    await expect(toggleGenerationFavoriteAction("gen-1", true)).resolves.toEqual({
      ok: false,
      error: "L'opération a échoué. Réessayez dans un instant.",
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Story 3.6 — the four project actions (create/rename/delete/assign)
// ---------------------------------------------------------------------------

describe("Story 3.6 project actions", () => {
  it("createProjectAction: denies unauthenticated calls with SESSION_EXPIRED", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });
    const { createProjectAction } = await importActions();

    await expect(createProjectAction("Série")).resolves.toEqual({
      ok: false,
      error: "Session expirée. Reconnectez-vous.",
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("createProjectAction: surfaces the French validation copy verbatim — nothing revalidated", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerProjects({
      async create() { throw new Error("must not be reached"); },
      async list() { return []; },
      async get() { return null; },
      async rename() { return null; },
      async remove() { return false; },
    });
    const { createProjectAction } = await importActions();
    const { PROJECT_EMPTY_NAME_MESSAGE } = await import("../src/core/projects");

    await expect(createProjectAction("   ")).resolves.toEqual({
      ok: false,
      error: PROJECT_EMPTY_NAME_MESSAGE,
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("createProjectAction: creates through core and revalidates /bibliotheque on success", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    const created: { userId: string; name: string }[] = [];
    registerProjects({
      async create(userId, name) {
        created.push({ userId, name });
        return { id: "proj-1", userId, name, createdAt: new Date().toISOString() };
      },
      async list() { return []; },
      async get() { return null; },
      async rename() { return null; },
      async remove() { return false; },
    });
    const { createProjectAction } = await importActions();

    await expect(createProjectAction("  Série TikTok printemps  ")).resolves.toEqual({
      ok: true,
      data: { id: "proj-1" },
    });
    // The core service trims BEFORE the write.
    expect(created).toEqual([{ userId: SESSION_USER.id, name: "Série TikTok printemps" }]);
    expect(revalidateMock).toHaveBeenCalledWith("/bibliotheque");
  });

  it("renameProjectAction: maps ProjectAccessError to « Projet introuvable. » and the validation copy verbatim", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerProjects({
      async create() { throw new Error("not used"); },
      async list() { return []; },
      async get() { return null; },
      async rename() { return null; },
      async remove() { return false; },
    });
    const { renameProjectAction } = await importActions();

    await expect(renameProjectAction("gone", "Nouveau")).resolves.toEqual({
      ok: false,
      error: "Projet introuvable.",
    });
    await expect(renameProjectAction("gone", "   ")).resolves.toMatchObject({ ok: false });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("renameProjectAction: renames through core and revalidates /bibliotheque on success", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    const renames: { id: string; userId: string; name: string }[] = [];
    registerProjects({
      async create() { throw new Error("not used"); },
      async list() { return []; },
      async get() { return null; },
      async rename(id, userId, name) {
        renames.push({ id, userId, name });
        return { id, userId, name, createdAt: new Date().toISOString() };
      },
      async remove() { return false; },
    });
    const { renameProjectAction } = await importActions();

    await expect(renameProjectAction("proj-1", "  Nouveau  ")).resolves.toMatchObject({
      ok: true,
      data: { id: "proj-1" },
    });
    expect(renames).toEqual([{ id: "proj-1", userId: SESSION_USER.id, name: "Nouveau" }]);
    expect(revalidateMock).toHaveBeenCalledWith("/bibliotheque");
  });

  it("deleteProjectAction: maps an absent/foreign id to « Projet introuvable. » and deletes on success", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    const removed: { id: string; userId: string }[] = [];
    registerProjects({
      async create() { throw new Error("not used"); },
      async list() { return []; },
      async get() { return null; },
      async rename() { return null; },
      async remove(id, userId) {
        if (id !== "proj-1") return false;
        removed.push({ id, userId });
        return true;
      },
    });
    const { deleteProjectAction } = await importActions();

    await expect(deleteProjectAction("gone")).resolves.toEqual({
      ok: false,
      error: "Projet introuvable.",
    });
    await expect(deleteProjectAction("proj-1")).resolves.toEqual({ ok: true, data: true });
    expect(removed).toEqual([{ id: "proj-1", userId: SESSION_USER.id }]);
    expect(revalidateMock).toHaveBeenCalledWith("/bibliotheque");
  });

  it("assignGenerationProjectAction: maps the two guard arms to their distinct French copies", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerProjects({
      async create() { throw new Error("not used"); },
      async list() { return []; },
      async get() { return null; },
      async rename() { return null; },
      async remove() { return false; },
    });
    registerGenerationsPort(); // getForUser → null
    const { assignGenerationProjectAction } = await importActions();

    await expect(assignGenerationProjectAction("gone", "proj-1")).resolves.toEqual({
      ok: false,
      error: "Génération introuvable.",
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("assignGenerationProjectAction: an unknown/foreign project maps to « Projet introuvable. »", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerProjects({
      async create() { throw new Error("not used"); },
      async list() { return []; },
      async get() { return null; },
      async rename() { return null; },
      async remove() { return false; },
    });
    const ownedRow = {
      id: "gen-1",
      userId: SESSION_USER.id,
      provider: "openrouter",
      providerModelId: "openrouter/test-image",
      modelLabel: "Test Image",
      kind: "image" as const,
      prompt: "un chat",
      params: {},
      references: [],
      keyId: "key-1",
      providerTaskId: "task-1",
      status: "completed" as const,
      billed: true,
      stale: false,
      favorite: false,
      projectId: null,
      costSource: "provider" as const,
      estimatedCost: microUsd(5_000_000),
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
    };
    registerGenerations({
      async launch() { throw new Error("not used"); },
      async transition() {},
      async get() { return null; },
      async getForUser(id, userId) {
        return id === "gen-1" && userId === SESSION_USER.id ? ownedRow : null;
      },
      async listForUser() { return []; },
      async touch() { return null; },
      async setFavorite() { return null; },
      async setProject() { throw new Error("the project guard must run first"); },
      async remove() { return false; },
      async listStaleRunning() { return []; },
      async listStaleQueued() { return []; },
      async listPendingReconciliation() { return []; },
      async reconcileGenerationCost() { return false; },
      async listSpendRowsForUser() { return []; }
    });
    const { assignGenerationProjectAction } = await importActions();

    await expect(assignGenerationProjectAction("gen-1", "ghost")).resolves.toEqual({
      ok: false,
      error: "Projet introuvable.",
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("assignGenerationProjectAction: persists the assignment through the guarded write and revalidates — null detaches", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerProjects({
      async create() { throw new Error("not used"); },
      async list() { return []; },
      async get(id, userId) {
        return id === "proj-1" && userId === SESSION_USER.id
          ? { id, userId, name: "Projet", createdAt: new Date().toISOString() }
          : null;
      },
      async rename() { return null; },
      async remove() { return false; },
    });
    const ownedRow = {
      id: "gen-1",
      userId: SESSION_USER.id,
      provider: "openrouter",
      providerModelId: "openrouter/test-image",
      modelLabel: "Test Image",
      kind: "image" as const,
      prompt: "un chat",
      params: {},
      references: [],
      keyId: "key-1",
      providerTaskId: "task-1",
      status: "completed" as const,
      billed: true,
      stale: false,
      favorite: false,
      projectId: "proj-old",
      costSource: "provider" as const,
      estimatedCost: microUsd(5_000_000),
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
    };
    const writes: { id: string; userId: string; projectId: string | null }[] = [];
    registerGenerations({
      async launch() { throw new Error("not used"); },
      async transition() {},
      async get() { return null; },
      async getForUser(id, userId) {
        return id === "gen-1" && userId === SESSION_USER.id ? ownedRow : null;
      },
      async listForUser() { return []; },
      async touch() { return null; },
      async setFavorite() { return null; },
      async setProject(id, userId, projectId) {
        writes.push({ id, userId, projectId });
        return { ...ownedRow, projectId };
      },
      async remove() { return false; },
      async listStaleRunning() { return []; },
      async listStaleQueued() { return []; },
      async listPendingReconciliation() { return []; },
      async reconcileGenerationCost() { return false; },
      async listSpendRowsForUser() { return []; }
    });
    const { assignGenerationProjectAction } = await importActions();

    await expect(assignGenerationProjectAction("gen-1", "proj-1")).resolves.toEqual({
      ok: true,
      data: true,
    });
    expect(writes).toEqual([{ id: "gen-1", userId: SESSION_USER.id, projectId: "proj-1" }]);
    expect(revalidateMock).toHaveBeenCalledWith("/bibliotheque");

    writes.length = 0;
    await expect(assignGenerationProjectAction("gen-1", null)).resolves.toEqual({
      ok: true,
      data: true,
    });
    expect(writes).toEqual([{ id: "gen-1", userId: SESSION_USER.id, projectId: null }]);
  });

  it("Story 3.6 actions deny unauthenticated calls with SESSION_EXPIRED (rename/delete/assign)", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });
    const { renameProjectAction, deleteProjectAction, assignGenerationProjectAction } =
      await importActions();

    await expect(renameProjectAction("proj-1", "Nouveau")).resolves.toMatchObject({ ok: false });
    await expect(deleteProjectAction("proj-1")).resolves.toMatchObject({ ok: false });
    await expect(assignGenerationProjectAction("gen-1", null)).resolves.toMatchObject({ ok: false });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("Story 3.6 actions keep unexpected failures generic", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerProjects({
      async create() { throw new Error("db down"); },
      async list() { return []; },
      async get() { return null; },
      async rename() { return null; },
      async remove() { return false; },
    });
    const { createProjectAction, deleteProjectAction } = await importActions();

    await expect(createProjectAction("Série")).resolves.toEqual({
      ok: false,
      error: "L'opération a échoué. Réessayez dans un instant.",
    });
    // deleteProjectAction with a THROWING port → generic (not the access copy).
    registerProjects({
      async create() { throw new Error("not used"); },
      async list() { return []; },
      async get() { return null; },
      async rename() { return null; },
      async remove() { throw new Error("db down"); },
    });
    await expect(deleteProjectAction("proj-1")).resolves.toEqual({
      ok: false,
      error: "L'opération a échoué. Réessayez dans un instant.",
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Story 3.7 — the deletion action: auth, union-to-French mapping per arm,
// success calls the core + revalidates /bibliotheque.
// ---------------------------------------------------------------------------

function ownedRow(overrides: Partial<import("../src/core/jobs/generation").GenerationRow> = {}) {
  return {
    id: "gen-1",
    userId: SESSION_USER.id,
    provider: "openrouter",
    providerModelId: "openrouter/test-image",
    modelLabel: "Test Image",
    kind: "image" as const,
    prompt: "un chat",
    params: {},
    references: [],
    keyId: "key-1",
    providerTaskId: "task-1",
    status: "completed" as const,
    billed: true,
    stale: false,
    favorite: false,
    projectId: null,
    costSource: "provider" as const,
    estimatedCost: microUsd(5_000_000),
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
    ...overrides,
  };
}

describe("deleteGenerationAction (Story 3.7)", () => {
  it("denies unauthenticated calls with SESSION_EXPIRED", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });
    const { deleteGenerationAction } = await importActions();

    await expect(deleteGenerationAction("gen-1")).resolves.toMatchObject({
      ok: false,
      error: "Session expirée. Reconnectez-vous.",
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("maps the generation_unknown arm to the core's French copy, verbatim — no revalidate", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    registerGenerationsPort(); // getForUser → null (absent/foreign)
    const { deleteGenerationAction } = await importActions();

    await expect(deleteGenerationAction("gone")).resolves.toEqual({
      ok: false,
      error: "Génération introuvable.",
    });
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("maps the not_deletable arm to the core's French copy, verbatim — no write, no revalidate", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    const removes: string[] = [];
    const owned = ownedRow({ status: "running" });
    registerGenerations({
      async launch() { throw new Error("not used"); },
      async transition() {},
      async get() { return null; },
      async getForUser(id, userId) {
        return id === "gen-1" && userId === SESSION_USER.id ? owned : null;
      },
      async listForUser() { return []; },
      async touch() { return null; },
      async setFavorite() { return null; },
      async setProject() { return null; },
      async remove(id) {
        removes.push(id);
        return false;
      },
      async listStaleRunning() { return []; },
      async listStaleQueued() { return []; },
      async listPendingReconciliation() { return []; },
      async reconcileGenerationCost() { return false; },
      async listSpendRowsForUser() { return []; }
    });
    const { deleteGenerationAction } = await importActions();

    await expect(deleteGenerationAction("gen-1")).resolves.toEqual({
      ok: false,
      error: "Cette génération est encore en cours : attendez son terme avant de la supprimer.",
    });
    // The terminal gate refuses BEFORE the guarded write.
    expect(removes).toHaveLength(0);
    expect(revalidateMock).not.toHaveBeenCalled();
  });

  it("success calls the core (the guarded write rides) and revalidates /bibliotheque", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    const removes: { id: string; userId: string }[] = [];
    registerGenerations({
      async launch() { throw new Error("not used"); },
      async transition() {},
      async get() { return null; },
      async getForUser(id, userId) {
        return id === "gen-1" && userId === SESSION_USER.id ? ownedRow() : null;
      },
      async listForUser() { return []; },
      async touch() { return null; },
      async setFavorite() { return null; },
      async setProject() { return null; },
      async remove(id, userId) {
        removes.push({ id, userId });
        return true;
      },
      async listStaleRunning() { return []; },
      async listStaleQueued() { return []; },
      async listPendingReconciliation() { return []; },
      async reconcileGenerationCost() { return false; },
      async listSpendRowsForUser() { return []; }
    });
    const { deleteGenerationAction } = await importActions();

    await expect(deleteGenerationAction("gen-1")).resolves.toEqual({ ok: true, data: true });
    expect(removes).toEqual([{ id: "gen-1", userId: SESSION_USER.id }]);
    expect(revalidateMock).toHaveBeenCalledTimes(1);
    expect(revalidateMock).toHaveBeenCalledWith("/bibliotheque");
  });

  it("an unexpected core failure degrades to the generic French line", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    registerHappyPorts();
    registerGenerations({
      async launch() { throw new Error("not used"); },
      async transition() {},
      async get() { return null; },
      async getForUser() {
        throw new Error("db down");
      },
      async listForUser() { return []; },
      async touch() { return null; },
      async setFavorite() { return null; },
      async setProject() { return null; },
      async remove() { return false; },
      async listStaleRunning() { return []; },
      async listStaleQueued() { return []; },
      async listPendingReconciliation() { return []; },
      async reconcileGenerationCost() { return false; },
      async listSpendRowsForUser() { return []; }
    });
    const { deleteGenerationAction } = await importActions();

    await expect(deleteGenerationAction("gen-1")).resolves.toEqual({
      ok: false,
      error: "L'opération a échoué. Réessayez dans un instant.",
    });
  });
});
