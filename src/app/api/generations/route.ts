/**
 * GET /api/generations (Story 2.5): the UI's ONLY status source — the
 * `generations` rows through core `listGenerationViews` (AD-4: never a
 * provider API read). Bounded (50 newest), completed media carries per-request
 * short-TTL signed URLs (AD-9) — never persisted, never logged. 401 with a
 * French message when unauthenticated (idiom of api/keys/route.ts).
 */
import { NextResponse } from "next/server";

import { getOptionalSession } from "@/core/auth/session";
import { listGenerationViews } from "@/core/jobs/generation";
// Route handlers never render the root layout, so the port registrations must
// ride here too: side-effect imports of the two register modules (scoped
// hexagonal-boundary exceptions, mirrored in eslint.config.mjs and
// tests/architecture.test.ts) — without them a cold process hits the route
// before any page render and the registries are empty.
import "@/adapters/auth/register";
import "@/adapters/persistence/register";

export async function GET(): Promise<NextResponse> {
  const session = await getOptionalSession();
  if (!session) {
    return NextResponse.json({ error: "Authentification requise." }, { status: 401 });
  }
  const views = await listGenerationViews(session.id);
  return NextResponse.json(views);
}
