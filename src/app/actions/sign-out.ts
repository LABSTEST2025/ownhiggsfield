/**
 * Sign-out server action (Story 1.2, AD-8): every session mutation is
 * server-only. Revocation goes through the core session module (auth gateway
 * port); the nextCookies plugin on the better-auth instance applies the
 * cookie clearing, then the operator is sent back to /connexion.
 *
 * A revoke failure (DB outage, better-auth error) must never trap the
 * operator on Next's raw error page: it is logged through the wrapper and
 * the redirect happens anyway.
 */
"use server";

import { redirect } from "next/navigation";

import { createLogger } from "@/core/observability/logger";
import { revokeCurrentSession } from "@/core/auth/session";

const logger = createLogger({ service: "nova-web", bindings: { domain: "auth" } });

export async function signOutAction(): Promise<void> {
  try {
    await revokeCurrentSession();
  } catch (error) {
    logger.error("Sign-out revocation failed — redirecting anyway", { error });
  }
  redirect("/connexion");
}
