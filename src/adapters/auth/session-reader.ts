/**
 * SessionReader port implementation over the better-auth instance (Story 1.2).
 * The only file — besides the route-handler composition root — allowed to
 * import the auth adapter (scoped hexagonal-boundary exception, mirrored in
 * eslint.config.mjs and tests/architecture.test.ts).
 */
import type { SessionReader, SessionUser } from "../../ports/session-reader";

import { auth } from "./better-auth";

export function createSessionReader(): SessionReader {
  return {
    async getSessionUser(headers: Headers): Promise<SessionUser | null> {
      const result = await auth.api.getSession({ headers });
      if (!result?.user) return null;
      return {
        id: result.user.id,
        email: result.user.email,
        name: result.user.name,
        emailVerified: result.user.emailVerified,
        image: result.user.image ?? null,
      };
    },
    async revokeSession(headers: Headers): Promise<void> {
      // Revokes the session server-side and clears the session cookie via the
      // response headers better-auth sets through the nextCookies plugin path.
      await auth.api.signOut({ headers });
    },
  };
}
