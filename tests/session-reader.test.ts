import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Story 1.2 adapter-level test (Review pass 1, verification-gap): the real
 * SessionReader adapter is executed here — response mapping incl. the
 * `image ?? null` normalization and the null case — with the better-auth
 * instance mocked (the instance itself is exercised in
 * tests/better-auth-instance.test.ts).
 */
const getSession = vi.fn();
const signOut = vi.fn();

vi.mock("../src/adapters/auth/better-auth", () => ({
  auth: { api: { getSession, signOut } },
}));

const { createSessionReader } = await import("../src/adapters/auth/session-reader");

afterEach(() => {
  getSession.mockReset();
  signOut.mockReset();
});

describe("SessionReader adapter (response mapping)", () => {
  it("maps a better-auth session to the port shape, normalizing a missing image to null", async () => {
    getSession.mockResolvedValue({
      user: {
        id: "user-1",
        email: "operator@example.fr",
        name: "Opérateur",
        emailVerified: true,
        image: undefined,
      },
    });
    const reader = createSessionReader();
    const headers = new Headers({ cookie: "better-auth.session_token=abc" });
    await expect(reader.getSessionUser(headers)).resolves.toEqual({
      id: "user-1",
      email: "operator@example.fr",
      name: "Opérateur",
      emailVerified: true,
      image: null,
    });
    expect(getSession).toHaveBeenCalledWith({ headers });
  });

  it("keeps an existing image URL untouched", async () => {
    getSession.mockResolvedValue({
      user: {
        id: "user-1",
        email: "operator@example.fr",
        name: "Opérateur",
        emailVerified: false,
        image: "https://example.fr/avatar.png",
      },
    });
    const reader = createSessionReader();
    await expect(reader.getSessionUser(new Headers())).resolves.toEqual({
      id: "user-1",
      email: "operator@example.fr",
      name: "Opérateur",
      emailVerified: false,
      image: "https://example.fr/avatar.png",
    });
  });

  it("returns null when there is no session (no user, null result)", async () => {
    const reader = createSessionReader();
    getSession.mockResolvedValue({ user: null });
    await expect(reader.getSessionUser(new Headers())).resolves.toBeNull();
    getSession.mockResolvedValue(null);
    await expect(reader.getSessionUser(new Headers())).resolves.toBeNull();
  });

  it("revokeSession delegates to the better-auth sign-out API with the request headers", async () => {
    const reader = createSessionReader();
    const headers = new Headers({ cookie: "better-auth.session_token=abc" });
    await reader.revokeSession(headers);
    expect(signOut).toHaveBeenCalledWith({ headers });
  });
});
