/**
 * The /api/storage serving read (Postgres storage backend): ONE core function
 * the route calls — verification first (core presign, single source with the
 * mint), then the port read (getStorage().get). The route stays a thin
 * renderer: core owns the trust decision and the port access, the route owns
 * the HTTP mapping only (hexagonal — routes call core functions, never
 * adapters or the database).
 *
 * The serving read is distinct from the view-mint reads: it STREAMS bytes
 * (the Postgres backend has no direct URL — the app proxies the object),
 * which is why the port gained the `get` surface for this backend.
 */
import { getStorage } from "./registry";
import { verifyStorageUrl } from "./presign";

export type StorageServeResult =
  | { kind: "invalid" }
  | { kind: "not_found" }
  | { kind: "object"; contentType: string; bytes: Uint8Array; downloadFilename: string };

export async function serveStorageObject(searchParams: URLSearchParams): Promise<StorageServeResult> {
  const verified = verifyStorageUrl(searchParams);
  if (verified === null) return { kind: "invalid" };
  const object = await getStorage().get(verified.key);
  if (object === null) return { kind: "not_found" };
  return {
    kind: "object",
    contentType: verified.contentType,
    bytes: object.bytes,
    downloadFilename: verified.downloadFilename,
  };
}
