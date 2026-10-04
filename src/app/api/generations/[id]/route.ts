/**
 * GET /api/generations/[id] (Story 3.2): the fullscreen dossier viewer's ONLY
 * network surface — one generation row through core `getGenerationDetailView`
 * (AD-4: never a provider read). The signed URLs of the dossier (outputs AND
 * references) are minted PER REQUEST here (AD-9: short TTL, never persisted,
 * never logged) — the gallery page payload never embeds a full dossier. 401
 * with a French message when unauthenticated, 404 when the row is absent or
 * foreign (existence never leaked) — the idiom of api/generations/route.ts.
 * The provider modules register too (beyond the house route): the dossier's
 * schema-labeled parameters are the AD-10 authority, and a cold-process hit
 * on THIS route must not silently degrade the record panel to empty.
 */
import { NextResponse } from "next/server";

import { getOptionalSession } from "@/core/auth/session";
import { getGenerationDetailView } from "@/core/jobs/generation";
// Route handlers never render the root layout, so the port registrations must
// ride here too: side-effect imports of the register modules (scoped
// hexagonal-boundary exceptions, mirrored in eslint.config.mjs and
// tests/architecture.test.ts) — without them a cold process hits the route
// before any page render and the registries are empty. The providers
// register rides with them: the dossier's schema-labeled parameters are the
// AD-10 authority (the house generations route predates this need).
import "@/adapters/auth/register";
import "@/adapters/persistence/register";
import "@/adapters/providers/register";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const session = await getOptionalSession();
  if (!session) {
    return NextResponse.json({ error: "Authentification requise." }, { status: 401 });
  }
  const { id } = await params;
  const detail = await getGenerationDetailView(session.id, id);
  if (detail === null) {
    return NextResponse.json({ error: "Génération introuvable." }, { status: 404 });
  }
  return NextResponse.json(detail);
}
