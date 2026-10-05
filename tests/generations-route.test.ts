/**
 * Story 2.5 — GET /api/generations: 401 unauthenticated (api-keys idiom);
 * the closed GenerationView array through core listGenerationViews — the UI's
 * ONLY status source (AD-4). No key material, no userId, no signed URL ever
 * persisted on the row (the URLs are minted per request).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { microUsd } from "../src/core/shared/micro-usd";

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

const VIEW_ROW = {
  id: "gen-1",
  userId: "user-1",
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
  pricedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
  realCost: microUsd(4_000_000),
  rawCostUsd: 4,
  isByok: true,
  outputs: [{ key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 9 }],
  errorCode: null,
  errorMessage: null,
  createdAt: new Date("2026-10-04T10:00:00Z").toISOString(),
  startedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
  completedAt: new Date("2026-10-04T10:01:00Z").toISOString(),
  updatedAt: new Date("2026-10-04T10:01:00Z").toISOString(),
};

afterEach(() => {
  headersMock.mockReset();
});

describe("GET /api/generations (Story 2.5)", () => {
  it("returns 401 with a French message when unauthenticated", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });
    const { GET } = await import("../src/app/api/generations/route");

    const response = await GET();
    expect(response.status).toBe(401);
    expect((await response.json()).error).toBe("Authentification requise.");
  });

  it("returns the closed view shape — signed URL minted per request, no key material", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });
    const signedGetUrl = vi.fn(async (key: string) => `https://signed/${key}`);
    registerStorage({
      async deleteObject() {},
      async get() { return null; },
      async put() {
        throw new Error("not used");
      },
      signedGetUrl,
    });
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
        return [VIEW_ROW];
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
    const { GET } = await import("../src/app/api/generations/route");

    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({
      id: "gen-1",
      status: "completed",
      promptExcerpt: "un chat",
      modelLabel: "Test Image",
      moneyLabel: expect.stringMatching(/^4\s\$$/),
      moneyEstimated: false,
      canCancel: false,
      outputs: [{ url: "https://signed/generations/user-1/gen-1/0.png", contentType: "image/png" }],
    });
    expect(signedGetUrl).toHaveBeenCalledWith("generations/user-1/gen-1/0.png", { ttlSeconds: 300 });
    const serialized = JSON.stringify(body);
    // Never key material, never the row's internal user/key ids.
    for (const forbidden of ["keyId", "providerTaskId", "userId", "key-1"]) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});
