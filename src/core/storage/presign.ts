/**
 * Storage URL presign (Postgres backend edition, Story: Neon storage) — the
 * CORE-owned mint + verify for the self-authenticating `/api/storage` URLs.
 * Pure crypto over BETTER_AUTH_SECRET (already present in the web process,
 * the only minting surface — the worker only puts/deletes; NOVA_MASTER_KEY
 * stays worker-only per its own design note). A purpose-scoped HMAC key is
 * derived so the auth secret and the storage presign never share a raw
 * secret surface.
 *
 * Trust model = a bucket presigned URL: the signature IS the authorization,
 * verified without a session. The TTL (`exp`) and the forced response
 * headers (`ct` — the RECORDED content type, never the stored metadata;
 * `fn` — the attachment filename) ride INSIDE the signed payload, so any
 * tamper is a rejection. The minted URL is computed, never persisted, never
 * logged (AD-9) — callers log the KEY only.
 */
import { createHmac } from "node:crypto";

const SIGNING_INFO = "nova-storage-url-v1";

function signingKey(): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (typeof secret !== "string" || secret === "") {
    throw new Error(
      'Missing required environment variable "BETTER_AUTH_SECRET" — the storage URL presign derives its key from it.',
    );
  }
  return createHmac("sha256", secret).update(SIGNING_INFO).digest("hex");
}

function sign(payload: string): string {
  return createHmac("sha256", signingKey()).update(payload).digest("base64url");
}

export interface StorageUrlMintOptions {
  ttlSeconds: number;
  responseContentType?: string;
  downloadFilename?: string;
}

/**
 * Mints the presigned app URL: `/api/storage?key=…&exp=…&ct=…&fn=…&sig=…`.
 * Every minted URL carries an EXACT content type (never the stored
 * metadata): the recorded one, else the bucket backend's octet-stream
 * default. `fn` rides inside the signature and is omitted when empty.
 *
 * MINT STABILITY (the flicker fix): the expiry is BUCKETED to half-TTL
 * steps instead of `now + ttl` — two consecutive mints inside the same
 * window produce BYTE-IDENTICAL URLs. The generation surfaces re-mint on
 * every 3 s poll (listGenerationViews → toGenerationView) and the grid keys
 * media by URL: a stable URL keeps the <img> mounted (no remount flash) and
 * lets the browser reuse its cache. Effective remaining TTL ranges
 * [ttl/2, ttl] — still a short-lived presign, same trust model.
 */
export function mintStorageUrl(key: string, options: StorageUrlMintOptions): string {
  const step = Math.max(1, Math.floor(options.ttlSeconds / 2));
  const bucket = Math.ceil(Date.now() / (step * 1000));
  // exp stays in MILLISECONDS (the verifier compares against Date.now()) —
  // bucket*step is a SECONDS-aligned base, shifted by ttl then scaled up.
  const exp = ((bucket * step + options.ttlSeconds) * 1000).toString();
  const ct = options.responseContentType ?? "application/octet-stream";
  const fn = options.downloadFilename ?? "";
  const signature = sign(`${key}\n${exp}\n${ct}\n${fn}`);
  const params = new URLSearchParams({ key, exp, ct, sig: signature });
  if (fn !== "") params.set("fn", fn);
  return `/api/storage?${params.toString()}`;
}

export interface StorageUrlVerification {
  key: string;
  contentType: string;
  downloadFilename: string;
}

/**
 * THE one verification of a minted storage URL — single source with `mint`
 * above (the serving route resolves nothing else). The TTL check rides here
 * (expiry is part of the signed payload, enforced before the row read);
 * every rejected case returns null — the caller renders the 403.
 */
export function verifyStorageUrl(searchParams: URLSearchParams): StorageUrlVerification | null {
  const key = searchParams.get("key");
  const exp = searchParams.get("exp");
  const ct = searchParams.get("ct");
  const fn = searchParams.get("fn") ?? "";
  const sig = searchParams.get("sig");
  if (key === null || exp === null || ct === null || sig === null) return null;
  if (!/^\d+$/.test(exp) || Number.parseInt(exp, 10) <= Date.now()) return null;
  if (sign(`${key}\n${exp}\n${ct}\n${fn}`) !== sig) return null;
  return { key, contentType: ct, downloadFilename: fn };
}
