/**
 * The better-auth 1.6 instance (Story 1.2, AD-8) — the only file that may
 * instantiate the auth library. It is imported by exactly two scoped
 * boundary exceptions (mirrored in eslint.config.mjs and
 * tests/architecture.test.ts):
 *   1. src/app/api/auth/[...all]/route.ts — the route-handler composition root;
 *   2. src/adapters/auth/session-reader.ts — implements the session port.
 *
 * Environment: BETTER_AUTH_SECRET / BETTER_AUTH_URL / GOOGLE_CLIENT_ID /
 * GOOGLE_CLIENT_SECRET are required (loud fail via requireEnv);
 * NOVA_OPERATOR_EMAIL is the optional single-account hard gate.
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";

import { canCreateUser } from "@/core/auth/single-account";
import { createLogger } from "@/core/observability/logger";
import { optionalEnv, requireEnv } from "@/core/shared/env";

import { db } from "@/adapters/persistence/db";
import { accounts, sessions, users, verifications } from "@/adapters/persistence/schema";

import { uuidv7 } from "./uuid-v7";

const logger = createLogger({ service: "nova-web", bindings: { domain: "auth" } });

export const auth = betterAuth({
  secret: requireEnv("BETTER_AUTH_SECRET"),
  baseURL: requireEnv("BETTER_AUTH_URL"),
  // Drizzle persistence over the existing client; house table naming is
  // snake_case plural (users/sessions/accounts/verifications).
  database: drizzleAdapter(db, {
    provider: "pg",
    // With usePlural (house snake_case-plural table naming), the adapter and
    // the better-auth core resolve models under their plural keys.
    schema: { users, sessions, accounts, verifications },
    usePlural: true,
  }),
  // Locked convention: UUID v7 stored as text (schema header, drizzle/README).
  // The installed default generateId emits a random 32-char string — verified
  // in @better-auth/core/dist/utils/id.mjs — so the function form is set here.
  advanced: {
    database: {
      generateId: () => uuidv7(),
    },
  },
  // Email + password enabled; no email verification flow in v1 (no SMTP —
  // requireEmailVerification stays off). Google OAuth is the other way in.
  emailAndPassword: {
    enabled: true,
  },
  socialProviders: {
    google: {
      clientId: requireEnv("GOOGLE_CLIENT_ID"),
      clientSecret: requireEnv("GOOGLE_CLIENT_SECRET"),
    },
  },
  // Applies Set-Cookie from auth.api calls made inside Server Actions/Route
  // Handlers (sign-out via the core port clears the browser cookie).
  plugins: [nextCookies()],
  databaseHooks: {
    user: {
      create: {
        // Single-account policy (core rule in src/core/auth/single-account.ts):
        // returning false makes better-auth abort the creation — exactly one
        // operator account exists in v1, and the hook rejects rather than
        // silently rewriting data. With NOVA_OPERATOR_EMAIL set, the first
        // sign-in must match that identity.
        before: async (user) => {
          const operatorEmail = optionalEnv("NOVA_OPERATOR_EMAIL");
          const existing = await db.select({ id: users.id }).from(users).limit(1);
          const allowed = canCreateUser(existing.length, user.email, operatorEmail);
          if (!allowed) {
            // The requested email is attacker-supplied on a public endpoint:
            // only a truncated shape is logged — no PII, no unbounded log lever.
            logger.warn("User creation rejected by the single-account policy", {
              requestedEmail: redactEmail(user.email),
              operatorEmail: operatorEmail !== undefined,
            });
            return false;
          }
        },
      },
    },
  },
  // Public first-come-wins sign-up + password sign-in need throttling: enable
  // better-auth's built-in limiter (it is production-off by default).
  rateLimit: {
    enabled: true,
    window: 60,
    max: 20,
  },
  // Route better-auth's internal logs through the single logger wrapper
  // (lint forbids raw console.* under src/); redaction contract applies.
  logger: {
    log: (level, message, ...args) => {
      const meta = args.length > 0 ? { args } : undefined;
      logger[level](message, meta);
    },
  },
});

/** Truncates an email to a non-reversible-ish log shape (no full PII). */
function redactEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return "***";
  return `${email.slice(0, 2)}***@${email.slice(at + 1)}`;
}
