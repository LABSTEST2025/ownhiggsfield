/**
 * GET /api/generations/[id]/download (Story 3.3, FR-13/AD-9): the download
 * surface — it MINTS a fresh per-request signed GET URL (short TTL
 * SIGNED_URL_TTL_SECONDS, carrying the recorded contentType and the
 * core-composed `Content-Disposition: attachment` filename as signed
 * response headers) and answers 302 to it. The browser downloads straight
 * from the signed URL: no byte is proxied (no storage read port exists, none
 * is added) and the signed URL is never persisted, never logged (AD-9).
 * 401 with a French message when unauthenticated, 404 when the row is
 * absent/foreign, non-completed, or the output index is out of range
 * (existence never leaked — the house idiom of api/generations/[id]/route.ts),
 * 502 with a French message when the mint fails.
 */
import { NextResponse } from "next/server";

import { getOptionalSession } from "@/core/auth/session";
import {
  downloadGenerationOutput,
  DOWNLOAD_MINT_FAILURE_MESSAGE,
  GenerationDownloadMintError,
} from "@/core/jobs/generation";
// Route handlers never render the root layout, so the port registrations must
// ride here too: side-effect imports of the register modules (scoped
// hexagonal-boundary exceptions, mirrored in eslint.config.mjs and
// tests/architecture.test.ts) — without them a cold process hits the route
// before any page render and the registries are empty. Unlike the [id]
// dossier route, the providers register is NOT needed: the download read
// resolves no parameter schema.
import "@/adapters/auth/register";
import "@/adapters/persistence/register";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const session = await getOptionalSession();
  if (!session) {
    return NextResponse.json({ error: "Authentification requise." }, { status: 401 });
  }
  const { id } = await params;
  // One output per request (the client fires one navigation per output).
  // Absent query defaults to the first output; anything but plain digits is
  // the same 404 as an out-of-range index — never a 500 (numeric prefixes
  // like "1.5" or "9abc" must not silently select an output).
  let rawOutput: string;
  try {
    rawOutput = new URL(request.url).searchParams.get("output") ?? "0";
  } catch {
    // request.url is always parseable in a Next route handler — contained
    // per the house lint rule; a malformed URL is the same 404.
    return NextResponse.json({ error: "Génération introuvable." }, { status: 404 });
  }
  if (!/^\d+$/.test(rawOutput)) {
    return NextResponse.json({ error: "Génération introuvable." }, { status: 404 });
  }
  const outputIndex = Number.parseInt(rawOutput, 10);
  try {
    const download = await downloadGenerationOutput(session.id, id, outputIndex);
    if (download === null) {
      return NextResponse.json({ error: "Génération introuvable." }, { status: 404 });
    }
    // 302 (not 307): a download navigation must not re-POST anything and the
    // signed URL IS the destination — the disposition rides inside it.
    // SAFETY: the minted URL may be RELATIVE (the Postgres storage backend
    // mints app-routed /api/storage URLs) — resolved against this request's
    // origin; NextResponse.redirect requires an absolute URL. The bucket
    // backend mints absolute URLs, which this leaves untouched.
    return NextResponse.redirect(new URL(download.url, request.url), 302);
  } catch (error) {
    if (error instanceof GenerationDownloadMintError) {
      return NextResponse.json({ error: DOWNLOAD_MINT_FAILURE_MESSAGE }, { status: 502 });
    }
    throw error;
  }
}
