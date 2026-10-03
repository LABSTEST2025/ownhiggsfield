/**
 * Session port (Story 1.2, AD-8). Core never touches better-auth or the
 * database directly: server surfaces read (and revoke) the session through
 * this port, implemented by src/adapters/auth/session-reader.ts and
 * registered into src/core/auth/registry.ts.
 */
export interface SessionUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  image: string | null;
}

/**
 * Auth gateway over the better-auth session. Reads are the hot path; sign-out
 * rides the same gateway because revocation is part of the one auth capability
 * core is allowed to request (keep the port surface minimal — v1 has exactly
 * one operator account and no roles/billing).
 */
export interface SessionReader {
  /** Resolves the authenticated user for these request headers, or null. */
  getSessionUser(headers: Headers): Promise<SessionUser | null>;
  /** Revokes the session carried by these request headers (sign-out). */
  revokeSession(headers: Headers): Promise<void>;
}
