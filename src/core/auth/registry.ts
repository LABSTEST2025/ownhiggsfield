/**
 * Port registry for the auth gateway (Story 1.2). The implementation is
 * registered once by a side-effect import (src/adapters/auth/register.ts,
 * pulled in by src/app/layout.tsx — one of the two scoped hexagonal-boundary
 * exceptions, mirrored in eslint.config.mjs and tests/architecture.test.ts).
 *
 * Stored on `globalThis` so the registration survives Next.js bundle/module
 * boundaries (route handlers, server actions, layouts may live in separate
 * chunks of the same process).
 */
import type { SessionReader } from "@/ports/session-reader";

const AUTH_GATEWAY_KEY = "__nova_authGateway__";

interface AuthGatewayGlobal {
  __nova_authGateway__?: SessionReader;
}

export function registerAuthGateway(gateway: SessionReader): void {
  (globalThis as AuthGatewayGlobal)[AUTH_GATEWAY_KEY] = gateway;
}

export function getAuthGateway(): SessionReader {
  const gateway = (globalThis as AuthGatewayGlobal)[AUTH_GATEWAY_KEY];
  if (!gateway) {
    throw new Error(
      "Auth gateway not registered. The root layout must keep its side-effect " +
        "import of '@/adapters/auth/register' (scoped boundary exception #2, " +
        "Story 1.2).",
    );
  }
  return gateway;
}
