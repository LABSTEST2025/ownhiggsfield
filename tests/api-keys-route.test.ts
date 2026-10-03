/**
 * Story 1.3 — GET /api/keys: 401 unauthenticated; safe-shape array when
 * authenticated (FR-2: no ciphertext, no wrapped key, no userId ever).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SafeKeyRecord } from "../src/ports/key-store.port";

const SESSION_USER = { id: "user-1", email: "operator@example.fr", name: "Opérateur", emailVerified: true, image: null };

const KEY_ROW: SafeKeyRecord = {
  id: "key-1",
  provider: "openrouter",
  label: "OpenRouter principal",
  last4: "a1b2",
  status: "active",
  lastTestCode: null,
  createdAt: new Date("2026-10-03T12:00:00Z").toISOString(),
};

const headersMock = vi.fn();
const listKeysMock = vi.fn();

vi.mock("next/headers", () => ({
  headers: () => headersMock(),
}));

// The route registers its ports via side-effect imports — stub them so the
// test controls the registries directly.
vi.mock("@/adapters/auth/register", () => ({}));
vi.mock("@/adapters/persistence/register", () => ({}));

vi.mock("../src/adapters/persistence/db", () => ({
  db: {},
  getPool: () => ({}),
}));

const { registerAuthGateway } = await import("../src/core/auth/registry");
const { registerKeyStore } = await import("../src/core/keys/registry");

afterEach(() => {
  headersMock.mockReset();
  listKeysMock.mockReset();
});

function registerGateway(user: typeof SESSION_USER | null) {
  registerAuthGateway({
    getSessionUser: vi.fn(async () => user),
    revokeSession: vi.fn(async () => {}),
  });
}

async function importRoute(store: Partial<import("../src/ports/key-store.port").KeyStore>) {
  registerKeyStore(store as import("../src/ports/key-store.port").KeyStore);
  const { GET } = await import("../src/app/api/keys/route");
  return GET;
}

describe("GET /api/keys (Story 1.3)", () => {
  it("returns 401 with a French message when unauthenticated", async () => {
    headersMock.mockResolvedValue(new Headers());
    registerGateway(null);
    const GET = await importRoute({ listForUser: listKeysMock });
    const response = await GET();
    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body.error).toBe("Authentification requise.");
    expect(listKeysMock).not.toHaveBeenCalled();
  });

  it("returns the safe-shape array — no ciphertext, no wrapped key, no userId", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerGateway(SESSION_USER);
    listKeysMock.mockResolvedValue([KEY_ROW]);
    const GET = await importRoute({ listForUser: listKeysMock });

    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual([KEY_ROW]);
    const serialized = JSON.stringify(body);
    for (const forbidden of ["ciphertext", "wrappedDataKey", "wrapped_data_key", "userId", "user_id"]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it("returns an empty array for an operator with no keys", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerGateway(SESSION_USER);
    listKeysMock.mockResolvedValue([]);
    const GET = await importRoute({ listForUser: listKeysMock });
    const response = await GET();
    expect(await response.json()).toEqual([]);
  });
});
