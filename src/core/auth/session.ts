/**
 * The only session API server surfaces may use (Story 1.2). Reads and
 * revocation go through the registered auth gateway port — never better-auth,
 * the database, or cookies directly.
 *
 * `requireSession()` is the authoritative guard: the proxy cookie-presence
 * check (src/proxy.ts) is optimistic only and can never grant access on its
 * own — a forged or expired cookie still lands here and gets redirected.
 */
import { cache } from "react";
import { redirect } from "next/navigation";
import { headers } from "next/headers";

import type { SessionUser } from "@/ports/session-reader";

import { getAuthGateway } from "./registry";

// React cache(): one session resolution per server request even when both the
// root layout and a protected layout/page read the session (Review pass 1);
// outside a React render (tests, plain node) it degrades to a plain call.
const resolveOptionalSession = cache(async (): Promise<SessionUser | null> => {
  const requestHeaders = await headers();
  return getAuthGateway().getSessionUser(requestHeaders);
});

/** Session for the current request, or null when unauthenticated. */
export async function getOptionalSession(): Promise<SessionUser | null> {
  return resolveOptionalSession();
}

/** Authoritative guard: redirects unauthenticated visitors to /connexion. */
export async function requireSession(): Promise<SessionUser> {
  const user = await getOptionalSession();
  if (!user) {
    redirect("/connexion");
  }
  return user;
}

/** Revokes the current session server-side (sign-out server action). */
export async function revokeCurrentSession(): Promise<void> {
  const requestHeaders = await headers();
  await getAuthGateway().revokeSession(requestHeaders);
}
