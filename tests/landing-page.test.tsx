import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

import type { SafeKeyRecord } from "../src/ports/key-store.port";

/**
 * Auth-gated landing (Story 1.3): the Connect / Clés placeholder gave way to
 * the Key panel (UX-DR14) — add form + key list. The page reads the session
 * (guarded by the route-group layout, tested in session-guard.test.ts) and the
 * safe-shape key list through core; both are mocked here.
 */
const OPERATOR = { id: "user-1", email: "operator@example.fr", name: "Opérateur", emailVerified: true, image: null };

const headersMock = vi.fn();
const listKeysMock = vi.fn();

vi.mock("next/headers", () => ({ headers: () => headersMock() }));
vi.mock("next/navigation", () => ({ redirect: () => {} }));
vi.mock("@/adapters/auth/register", () => ({}));
vi.mock("@/adapters/persistence/register", () => ({}));
vi.mock("../src/core/keys", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listKeys: (...args: unknown[]) => listKeysMock(...args),
}));

const KEY_ROW: SafeKeyRecord = {
  id: "key-1",
  provider: "openrouter",
  label: "OpenRouter principal",
  last4: "a1b2",
  status: "active",
  lastTestCode: null,
  createdAt: new Date("2026-10-03T12:00:00Z").toISOString(),
};

const { registerAuthGateway } = await import("../src/core/auth/registry");

describe("authenticated landing (Story 1.3 Key panel)", () => {
  it("renders the Key panel with the operator's safe-shape keys", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({
      getSessionUser: vi.fn(async () => OPERATOR),
      revokeSession: vi.fn(),
    });
    listKeysMock.mockResolvedValue([KEY_ROW]);
    const LandingPage = (await import("../src/app/(protected)/page")).default;

    const html = renderToString(await LandingPage());
    expect(html).toContain("Connect / Clés");
    expect(html).toContain("OpenRouter principal");
    expect(html).toContain("••••");
    expect(html).toContain("a1b2");
    expect(html).toContain("type=\"password\"");
    expect(listKeysMock).toHaveBeenCalledWith("user-1");
    expect(html).not.toContain("ciphertext");
  });

  it("renders the empty state before the first key is connected", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({
      getSessionUser: vi.fn(async () => OPERATOR),
      revokeSession: vi.fn(),
    });
    listKeysMock.mockResolvedValue([]);
    const LandingPage = (await import("../src/app/(protected)/page")).default;

    const html = renderToString(await LandingPage());
    expect(html).toContain("Aucune clé connectée");
  });
});
