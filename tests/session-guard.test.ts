import { afterEach, describe, expect, it, vi } from "vitest";

import type { SessionReader, SessionUser } from "../src/ports/session-reader";
import { registerAuthGateway, getAuthGateway } from "../src/core/auth/registry";

/**
 * Story 1.2 session guard: requireSession is the authoritative gate (the
 * proxy cookie check is optimistic only) — unauthenticated access redirects
 * to /connexion, authenticated access returns the session user, and sign-out
 * goes through the same gateway port.
 */

const OPERATOR: SessionUser = {
  id: "user-1",
  email: "operator@example.fr",
  name: "Opérateur",
  emailVerified: true,
  image: null,
};

const redirects: string[] = [];

vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    redirects.push(path);
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: "better-auth.session_token=abc" }),
}));

// Imported after the mocks so the mocked modules apply.
const { requireSession, getOptionalSession, revokeCurrentSession } = await import(
  "../src/core/auth/session"
);

const gateways: { reader: SessionReader } = { reader: makeReader(null) };

function makeReader(user: SessionUser | null): SessionReader {
  return {
    getSessionUser: vi.fn(async () => user),
    revokeSession: vi.fn(async () => {}),
  };
}

afterEach(() => {
  redirects.length = 0;
  gateways.reader = makeReader(null);
});

describe("session guard (authoritative)", () => {
  it("redirects unauthenticated requests to /connexion", async () => {
    registerAuthGateway(makeReader(null));
    await expect(requireSession()).rejects.toThrow("NEXT_REDIRECT:/connexion");
    expect(redirects).toEqual(["/connexion"]);
  });

  it("returns the session user when authenticated", async () => {
    gateways.reader = makeReader(OPERATOR);
    registerAuthGateway(gateways.reader);
    await expect(requireSession()).resolves.toEqual(OPERATOR);
    expect(redirects).toEqual([]);
  });

  it("getOptionalSession returns null without throwing when unauthenticated", async () => {
    registerAuthGateway(makeReader(null));
    await expect(getOptionalSession()).resolves.toBeNull();
  });

  it("passes the request headers to the gateway (cookie check is not trusted)", async () => {
    gateways.reader = makeReader(OPERATOR);
    registerAuthGateway(gateways.reader);
    await getOptionalSession();
    const mock = gateways.reader.getSessionUser as ReturnType<typeof vi.fn>;
    expect(mock.mock.calls[0]?.[0].get("cookie")).toBe("better-auth.session_token=abc");
  });

  it("revokeCurrentSession goes through the gateway port (sign-out server action)", async () => {
    registerAuthGateway(gateways.reader);
    await revokeCurrentSession();
    expect(gateways.reader.revokeSession).toHaveBeenCalledWith(expect.any(Headers));
  });

  it("fails loudly when the auth gateway was never registered", async () => {
    // Simulate a process where the root layout never ran its side-effect
    // import of '@/adapters/auth/register': the registry key is absent.
    const globalScope = globalThis as { __nova_authGateway__?: SessionReader };
    const registered = globalScope.__nova_authGateway__;
    delete globalScope.__nova_authGateway__;
    try {
      await expect(getOptionalSession()).rejects.toThrow(/not registered/);
    } finally {
      if (registered) globalScope.__nova_authGateway__ = registered;
    }
  });
});

describe("auth gateway registry", () => {
  it("getAuthGateway exposes the registered reader", () => {
    registerAuthGateway(gateways.reader);
    expect(getAuthGateway()).toBe(gateways.reader);
  });
});
