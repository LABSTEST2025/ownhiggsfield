/**
 * GET /api/keys (Story 1.3, FR-2): pins the safe-shape contract once for later
 * surfaces — only provider, label, last4, status, lastTestCode and createdAt
 * ever appear; ciphertext and wrapped data keys are structurally absent
 * (SafeKeyRecord). 401 with a French message when unauthenticated.
 */
import { NextResponse } from "next/server";

import { getOptionalSession } from "@/core/auth/session";
import { listKeys } from "@/core/keys";
// Route handlers never render the root layout, so the port registrations must
// ride here too: side-effect imports of the two register modules (scoped
// hexagonal-boundary exceptions, mirrored in eslint.config.mjs and
// tests/architecture.test.ts) — without them a cold process hits /api/keys
// before any page render and the gateway/store registries are empty.
import "@/adapters/auth/register";
import "@/adapters/persistence/register";

export async function GET(): Promise<NextResponse> {
  const session = await getOptionalSession();
  if (!session) {
    return NextResponse.json({ error: "Authentification requise." }, { status: 401 });
  }
  const keys = await listKeys(session.id);
  return NextResponse.json(keys);
}
