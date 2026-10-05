/**
 * Story 3.3 — GET /api/generations/[id]/download: the download surface mints
 * a FRESH per-request signed GET URL and answers 302 to it. 401 with a French
 * message when unauthenticated, 404 when the row is absent/foreign or the
 * output index is out of range (existence never leaked), 502 with a French
 * message when the mint fails — and the signed URL is never logged (AD-9).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { GenerationRow } from "../src/core/jobs/generation";
import { microUsd } from "../src/core/shared/micro-usd";

const SESSION_USER = { id: "user-1", email: "operator@example.fr", name: "Opérateur", emailVerified: true, image: null };

const headersMock = vi.fn();
const warnMock = vi.hoisted(() => vi.fn());

vi.mock("next/headers", () => ({
  headers: () => headersMock(),
}));

vi.mock("../src/core/observability/logger", () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: warnMock, error: vi.fn() }),
}));

vi.mock("@/adapters/auth/register", () => ({}));
vi.mock("@/adapters/persistence/register", () => ({}));

const { registerAuthGateway } = await import("../src/core/auth/registry");
const { registerGenerations } = await import("../src/core/jobs/registry");
const { registerStorage } = await import("../src/core/storage/registry");

const DOWNLOAD_ROW: GenerationRow = {
  id: "gen-1",
  userId: "user-1",
  provider: "wavespeed",
  providerModelId: "wavespeed/wan-2-2",
  modelLabel: "Wan 2.2",
  kind: "video",
  prompt: "Nuit Tokyo 9x16",
  params: { seed: "4821" },
  references: [],
  keyId: "key-1",
  providerTaskId: "task-1",
  status: "completed",
  billed: true,
  stale: false,
  favorite: false,
  projectId: null,
  costSource: "provider",
  estimatedCost: microUsd(19_000),
  pricedAt: new Date("2026-10-05T08:30:00Z").toISOString(),
  realCost: null,
  rawCostUsd: null,
  isByok: false,
  outputs: [{ key: "generations/user-1/gen-1/0.mp4", contentType: "video/mp4", bytes: 9 }],
  errorCode: null,
  errorMessage: null,
  createdAt: new Date("2026-10-05T08:30:00Z").toISOString(),
  startedAt: new Date("2026-10-05T08:30:00Z").toISOString(),
  completedAt: new Date("2026-10-05T08:31:00Z").toISOString(),
  updatedAt: new Date("2026-10-05T08:31:00Z").toISOString(),
};

const getForUserMock = vi.fn();
const signedGetUrl = vi.fn(async () => "https://signed/fresh-url");

function registerPorts(row: GenerationRow | null, mint: typeof signedGetUrl = signedGetUrl) {
  // Ownership-aware: the port itself returns null for a foreign row.
  getForUserMock.mockImplementation(async (id: string, userId: string) =>
    row !== null && row.id === id && row.userId === userId ? row : null,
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
    signedGetUrl: mint as unknown as (key: string, options: unknown) => Promise<string>,
  });
}

async function callRoute(id: string, query = "") {
  const { GET } = await import("../src/app/api/generations/[id]/download/route");
  return GET(new Request(`http://localhost/api/generations/${id}/download${query}`), {
    params: Promise.resolve({ id }),
  });
}

afterEach(() => {
  headersMock.mockReset();
  warnMock.mockReset();
});

describe("GET /api/generations/[id]/download (Story 3.3)", () => {
  it("returns 401 with a French message when unauthenticated", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerPorts(DOWNLOAD_ROW);
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });

    const response = await callRoute("gen-1");
    expect(response.status).toBe(401);
    expect((await response.json()).error).toBe("Authentification requise.");
  });

  it("returns 404 when the row is absent — existence never leaked", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts(null);
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });

    const response = await callRoute("gen-absent");
    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe("Génération introuvable.");
  });

  it("returns 404 when the row belongs to another operator (foreign id)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts({ ...DOWNLOAD_ROW, userId: "user-2" });
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });

    const response = await callRoute("gen-1");
    expect(response.status).toBe(404);
    expect((await response.json()).error).toBe("Génération introuvable.");
  });

  it("returns 404 when the row is not completed", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts({ ...DOWNLOAD_ROW, status: "running", outputs: null });
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });

    const response = await callRoute("gen-1");
    expect(response.status).toBe(404);
  });

  it("returns 404 on an out-of-range or unparsable output index", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts(DOWNLOAD_ROW);
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });

    // Numeric prefixes must not silently select an output (parseInt would
    // take "1.5" → 1 and "9abc" → 9) — digits-only or 404.
    for (const query of [
      "?output=9",
      "?output=abc",
      "?output=-1",
      "?output=1.5",
      "?output=9abc",
      "?output=%2B2",
    ]) {
      const response = await callRoute("gen-1", query);
      expect(response.status).toBe(404);
      expect((await response.json()).error).toBe("Génération introuvable.");
    }
    expect(signedGetUrl).not.toHaveBeenCalled();
  });

  it("threads the output index through core: a 3-output row downloads each output with -N suffixes", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts({
      ...DOWNLOAD_ROW,
      outputs: [
        { key: "generations/user-1/gen-1/0.mp4", contentType: "video/mp4", bytes: 9 },
        { key: "generations/user-1/gen-1/1.mp4", contentType: "video/mp4", bytes: 9 },
        { key: "generations/user-1/gen-1/2.mp4", contentType: "video/mp4", bytes: 9 },
      ],
    });
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });

    const second = await callRoute("gen-1", "?output=1");
    expect(second.status).toBe(302);
    expect(signedGetUrl).toHaveBeenLastCalledWith("generations/user-1/gen-1/1.mp4", {
      ttlSeconds: 300,
      responseContentType: "video/mp4",
      downloadFilename: "nuit-tokyo-9x16-wavespeed-2026-10-05-seed4821-2.mp4",
    });

    const third = await callRoute("gen-1", "?output=2");
    expect(third.status).toBe(302);
    expect(signedGetUrl).toHaveBeenLastCalledWith("generations/user-1/gen-1/2.mp4", {
      ttlSeconds: 300,
      responseContentType: "video/mp4",
      downloadFilename: "nuit-tokyo-9x16-wavespeed-2026-10-05-seed4821-3.mp4",
    });
  });

  it("answers 302 to the freshly minted per-request signed URL", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts(DOWNLOAD_ROW);
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });

    const response = await callRoute("gen-1", "?output=0");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://signed/fresh-url");
    // The mint carries the disposition + recorded content type through the
    // presign (never the bucket metadata as authority).
    expect(signedGetUrl).toHaveBeenCalledWith("generations/user-1/gen-1/0.mp4", {
      ttlSeconds: 300,
      responseContentType: "video/mp4",
      downloadFilename: "nuit-tokyo-9x16-wavespeed-2026-10-05-seed4821.mp4",
    });
  });

  it("a RELATIVE minted URL (Postgres storage backend) resolves against the request origin in the 302", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts(DOWNLOAD_ROW, vi.fn(async () => "/api/storage?key=g&exp=1&ct=image/png&sig=s"));
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });

    const response = await callRoute("gen-1", "?output=0");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "http://localhost/api/storage?key=g&exp=1&ct=image/png&sig=s",
    );
  });

  it("absent output query defaults to the first output", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts(DOWNLOAD_ROW);
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });

    const response = await callRoute("gen-1");
    expect(response.status).toBe(302);
    expect(signedGetUrl).toHaveBeenCalledTimes(1);
  });

  it("every click re-mints a FRESH signed URL (per-request, AD-9) — never reused", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts(DOWNLOAD_ROW);
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });

    const first = await callRoute("gen-1", "?output=0");
    const second = await callRoute("gen-1", "?output=0");
    expect(first.headers.get("location")).toBe("https://signed/fresh-url");
    expect(second.headers.get("location")).toBe("https://signed/fresh-url");
    expect(signedGetUrl).toHaveBeenCalledTimes(2);
  });

  it("returns 502 French when the mint fails — the URL is never logged (AD-9)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerPorts(
      DOWNLOAD_ROW,
      vi.fn(async () => {
        throw new Error("storage down");
      }),
    );
    registerAuthGateway({ getSessionUser: vi.fn(async () => SESSION_USER), revokeSession: vi.fn() });

    const response = await callRoute("gen-1", "?output=0");
    expect(response.status).toBe(502);
    expect((await response.json()).error).toBe(
      "Le téléchargement n'a pas pu être préparé. Réessayez.",
    );
    // The warn (key-only) happened, but no signed URL ever reached a log line.
    expect(warnMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warnMock.mock.calls)).not.toContain("https://");
    expect(JSON.stringify(warnMock.mock.calls)).not.toContain("fresh-url");
  });
});
