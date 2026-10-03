import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Story 1.2 adapter-level tests (Review pass 1, verification-gap): the wired
 * better-auth instance is executed — the `user.create.before` hook enforcing
 * the single-account policy (returning `false` on existing user / email
 * mismatch, verified in better-auth 1.6 with-hooks.mjs) — with a mocked db and
 * env stubs. The UUIDv7 id generator (locked "UUID v7 as text" convention,
 * replacing better-auth's random 32-char default) is asserted here too.
 */

process.env.BETTER_AUTH_SECRET = "test-secret-for-vitest-0123456789";
process.env.BETTER_AUTH_URL = "http://localhost:3000";
process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";

const selectMock = vi.hoisted(() => vi.fn());

vi.mock("@/adapters/persistence/db", () => ({
  db: {
    select: selectMock,
  },
}));

beforeAll(() => {
  // Default: an empty users table (no existing operator).
  selectMock.mockImplementation(() => ({
    from: () => ({ limit: async () => [] as unknown[] }),
  }));
});

afterEach(() => {
  selectMock.mockReset();
  selectMock.mockImplementation(() => ({
    from: () => ({ limit: async () => [] as unknown[] }),
  }));
  delete process.env.NOVA_OPERATOR_EMAIL;
});

const { auth } = await import("../src/adapters/auth/better-auth");
const { uuidv7 } = await import("../src/adapters/auth/uuid-v7");

/** Full better-auth user shape (the hook receives the pending user record). */
function pendingUser(email: string) {
  return {
    id: "user-pending",
    email,
    name: "Opérateur",
    emailVerified: false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    image: null,
  };
}

function stubExistingUsers(rows: { id: string }[]): void {
  selectMock.mockImplementation(() => ({
    from: () => ({ limit: async () => rows }),
  }));
}

describe("wired user.create.before hook (single-account policy)", () => {
  it("allows the first bootstrap creation when no user exists and no email is pinned", async () => {
    const result = await auth.options.databaseHooks.user.create.before?.(pendingUser("dev@example.fr"));
    expect(result).not.toBe(false);
  });

  it("rejects creation (returns false) once a user already exists", async () => {
    stubExistingUsers([{ id: "user-1" }]);
    const result = await auth.options.databaseHooks.user.create.before?.(pendingUser("dev@example.fr"));
    expect(result).toBe(false);
  });

  it("rejects creation when NOVA_OPERATOR_EMAIL is set and the email does not match", async () => {
    process.env.NOVA_OPERATOR_EMAIL = "operator@example.fr";
    const result = await auth.options.databaseHooks.user.create.before?.(pendingUser("intruder@example.fr"));
    expect(result).toBe(false);
  });

  it("allows creation when NOVA_OPERATOR_EMAIL is set and the email matches (case-insensitive)", async () => {
    process.env.NOVA_OPERATOR_EMAIL = " Operator@Example.FR ";
    const result = await auth.options.databaseHooks.user.create.before?.(pendingUser("operator@example.fr"));
    expect(result).not.toBe(false);
  });
});

describe("uuidv7 id generator (advanced.database.generateId)", () => {
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it("emits RFC 9562 UUIDv7-shaped strings (version 7, RFC-4122 variant)", () => {
    for (let i = 0; i < 50; i++) {
      expect(uuidv7()).toMatch(UUID_RE);
    }
  });

  it("encodes the Unix-millisecond timestamp in the first 48 bits and stays time-sortable", async () => {
    const fixed = 1_700_000_000_000;
    const first = uuidv7(() => fixed);
    // The first 48 bits of the canonical (dash-stripped) form are the
    // big-endian Unix-millisecond timestamp.
    expect(first.replace(/-/g, "").slice(0, 12)).toEqual(fixed.toString(16).padStart(12, "0"));
    const later = uuidv7(() => fixed + 5);
    expect(later > first).toBe(true);
  });

  it("never repeats an id across calls within the same millisecond", () => {
    const fixed = 1_700_000_000_000;
    const ids = new Set(Array.from({ length: 200 }, () => uuidv7(() => fixed)));
    expect(ids.size).toBe(200);
  });

  it("is wired into the better-auth instance as the id generator", () => {
    const generateId = auth.options.advanced?.database?.generateId as
      | ((options: { model: string; size?: number }) => string | false)
      | undefined;
    expect(typeof generateId).toBe("function");
    const id = generateId?.({ model: "user" });
    expect(typeof id).toBe("string");
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
