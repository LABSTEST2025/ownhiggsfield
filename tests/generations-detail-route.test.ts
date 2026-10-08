/**
 * Story 3.2 — GET /api/generations/[id]: the fullscreen dossier viewer's
 * ONLY network surface. 401 with a French message when unauthenticated, 404
 * when the row is absent or foreign (existence never leaked), and the closed
 * GenerationDetailView shape — per-request signed URLs for outputs AND
 * references (AD-9: keys never in the payload outside their signed URL).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { microUsd, formatUsd } from "../src/core/shared/micro-usd";
import type { ParameterSchema } from "../src/ports/catalog.port";

const SESSION_USER = { id: "user-1", email: "operator@example.fr", name: "Opérateur", emailVerified: true, image: null };

const headersMock = vi.fn();

vi.mock("next/headers", () => ({
  headers: () => headersMock(),
}));

vi.mock("@/adapters/auth/register", () => ({}));
vi.mock("@/adapters/persistence/register", () => ({}));

const { registerAuthGateway } = await import("../src/core/auth/registry");
const { registerGenerations } = await import("../src/core/jobs/registry");
const { registerStorage } = await import("../src/core/storage/registry");
const { registerProvider } = await import("../src/core/providers/registry");

const SCHEMA: ParameterSchema = {
  fields: [
    { id: "ratio", label: "Ratio", kind: "select", options: ["1:1", "16:9"], default: "1:1" },
    { id: "output_count", label: "Nombre d'images", kind: "number", min: 1, max: 4, default: 1 },
  ],
};

const DETAIL_ROW = {
  id: "gen-1",
  userId: "user-1",
  provider: "openrouter",
  providerModelId: "openrouter/test-image",
  modelLabel: "Test Image",
  kind: "image" as const,
  prompt: "un chat astronaute, très détaillé",
  params: { ratio: "16:9", output_count: 2 },
  references: [
    { slot: "depart" as const, key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 9 },
  ],
  keyId: "key-1",
  providerTaskId: "task-1",
  status: "completed" as const,
  billed: true,
  stale: false,
  favorite: false,
  projectId: null,
  costSource: "provider" as const,
  estimatedCost: microUsd(5_000_000),
  pricedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
  realCost: microUsd(4_200_000),
  rawCostUsd: 4.2,
  isByok: false,
  outputs: [{ key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 9 }],
  errorCode: null,
  errorMessage: null,
  createdAt: new Date("2026-10-04T10:00:00Z").toISOString(),
  startedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
  completedAt: new Date("2026-10-04T10:01:00Z").toISOString(),
  updatedAt: new Date("2026-10-04T10:01:00Z").toISOString(),
};

const getForUserMock = vi.fn();
const signedGetUrl = vi.fn(async (key: string) => `https://signed/${key}`);

function registerPorts() {
  getForUserMock.mockImplementation(async (id: string, userId: string) =>
    id === "gen-1" && userId === "user-1" ? DETAIL_ROW : null,
  );
  registerGenerations({
    async launch() {
      throw new Error("not used");
    },
    async transition() {},
    async get() {
      return null;
    },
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
    signedGetUrl,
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
    schemaFromSurface: () => null,
  });
}

async function callRoute(id: string) {
  const { GET } = await import("../src/app/api/generations/[id]/route");
  return GET(new Request(`http://localhost/api/generations/${id}`), {
    params: Promise.resolve({ id }),
  });
}

afterEach(() => {
  headersMock.mockReset();
});

describe("GET /api/generations/[id] (Story 3.2)", () => {
  it("returns 401 with a French message when unauthenticated", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerPorts();
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });

    const response = await callRoute("gen-1");
    expect(response.status).toBe(401);
    expect((await response.json()).error).toBe("Authentification requise.");
  });

  it("returns 404 when the row is absent — existence never leaked", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts();
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });

    const response = await callRoute("gen-absent");
    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe("Génération introuvable.");
  });

  it("returns 404 when the row belongs to another operator (foreign id)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts();
    registerAuthGateway({
      getSessionUser: vi.fn(async () => ({ ...SESSION_USER, id: "user-2" })),
      revokeSession: vi.fn(),
    });

    const response = await callRoute("gen-1");
    expect(response.status).toBe(404);
  });

  it("returns the closed dossier shape — signed URLs minted per request, no key material", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts();
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });

    const response = await callRoute("gen-1");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      id: "gen-1",
      status: "completed",
      projectId: null,
      kind: "image",
      prompt: "un chat astronaute, très détaillé",
      modelLabel: "Test Image",
      seed: null,
      parameters: [
        { label: "Ratio", value: "16:9" },
        { label: "Nombre d'images", value: "2" },
      ],
      references: [
        {
          url: "https://signed/references/user-1/gen-1/depart.png",
          contentType: "image/png",
          slotLabel: "Départ",
        },
      ],
      outputs: [{ url: "https://signed/generations/user-1/gen-1/0.png", contentType: "image/png" }],
      moneyLabel: formatUsd(microUsd(4_200_000)),
      moneyEstimated: false,
      durationLabel: "1 min 0 s",
    });
    // AD-9: the output AND reference URLs are minted per request, short TTL.
    expect(signedGetUrl).toHaveBeenCalledWith("generations/user-1/gen-1/0.png", {
      ttlSeconds: 300,
    });
    expect(signedGetUrl).toHaveBeenCalledWith("references/user-1/gen-1/depart.png", {
      ttlSeconds: 300,
    });
    const serialized = JSON.stringify(body);
    // Never key material, never the row's internal user/key ids.
    for (const forbidden of ["keyId", "providerTaskId", "userId", "key-1"]) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});
