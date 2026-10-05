/**
 * GET /api/storage (Postgres storage backend): the serving surface for the
 * HMAC-presigned URLs minted by the core presign (src/core/storage/presign.ts,
 * delegated from the postgres StoragePort) — the Postgres edition of a bucket
 * presigned GET. Bearer-token trust model, like the bucket: the signature IS
 * the authorization (no session check) and the TTL (`exp`) is enforced inside
 * the verification, so the minted URL works from any context the browser
 * navigates to (img src, download navigation).
 *
 * Core owns the trust decision and the read (serveStorageObject); the route
 * maps results to HTTP only: 403 invalid/tampered/expired, 404 unknown key
 * (existence not leaked past the signature gate — an unguessable key alone
 * never serves bytes), 200 with the RECORDED content type and the forced
 * attachment disposition when `fn` is present. The key is NEVER logged, the
 * object bytes never leak past the signed surface (AD-9).
 */
import { NextResponse } from "next/server";

import { serveStorageObject } from "@/core/storage/serve";

// Route handlers never render the root layout, so the port registrations
// must ride here too (scoped hexagonal-boundary exception, mirrored in
// eslint.config.mjs and tests/architecture.test.ts) — same cold-process
// guarantee as the download route.
import "@/adapters/persistence/register";

export async function GET(request: Request): Promise<NextResponse> {
  // request.url is always parseable in a Next route handler, but the house
  // lint rule demands the throw be contained — a malformed URL is the same
  // 403 as a missing parameter.
  let searchParams: URLSearchParams;
  try {
    searchParams = new URL(request.url).searchParams;
  } catch {
    return NextResponse.json({ error: "URL de stockage invalide." }, { status: 403 });
  }
  const result = await serveStorageObject(searchParams);
  if (result.kind === "invalid") {
    return NextResponse.json(
      { error: "URL de stockage invalide ou expirée. Rechargez la page." },
      { status: 403 },
    );
  }
  if (result.kind === "not_found") {
    return NextResponse.json({ error: "Objet introuvable." }, { status: 404 });
  }
  const headers = new Headers({
    "Content-Type": result.contentType,
    "Content-Length": String(result.bytes.byteLength),
    // Private SHORT cache (half the presign TTL): consecutive mints inside a
    // bucket window produce identical URLs (mint stability), and the browser
    // reuses the bytes across those — the Neon round-trip runs once, not on
    // every 3 s poll. private: never a shared/CDN cache (signed surface).
    "Cache-Control": "private, max-age=150",
  });
  if (result.downloadFilename !== "") {
    headers.set("Content-Disposition", `attachment; filename="${result.downloadFilename}"`);
  }
  return new NextResponse(
    // SAFETY: Uint8Array (our adapter contract) is a runtime-valid BodyInit;
    // the DOM lib types the union narrower — layout-compatible, no copy.
    result.bytes as unknown as BodyInit,
    { status: 200, headers },
  );
}
