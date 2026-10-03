/**
 * Mount point for better-auth (Story 1.2, AD-8): every auth endpoint
 * (sign-in, sign-out, OAuth callback, …) lives under /api/auth/*.
 *
 * Hexagonal-boundary exception #1 — this file is the single composition root,
 * the one place a route handler may import the auth adapter. Scoped override
 * in eslint.config.mjs, mirrored by ALLOWED_AUTH_ADAPTER_IMPORTS in
 * tests/architecture.test.ts.
 */
import { toNextJsHandler } from "better-auth/next-js";

import { auth } from "@/adapters/auth/better-auth";

export const { GET, POST } = toNextJsHandler(auth);
