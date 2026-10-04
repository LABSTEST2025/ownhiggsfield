/**
 * StoragePort (Story 2.5, AD-9): the private-bucket contract — binary puts
 * and short-TTL presigned GETs only. The Scaleway implementation
 * (src/adapters/storage/scaleway.ts) is registered by the persistence register
 * module (the single already-exception module); core consumes it through the
 * core/storage registry. No delete surface (the Design Notes' accepted
 * residual: a rolled-back launch can orphan reference objects on the private
 * bucket — no operator surface exists for them).
 */
export interface StoragePort {
  /**
   * Stores `body` under `key` with `contentType` in the private bucket and
   * resolves with the stored byte count (the persisted record's `bytes`).
   */
  put(key: string, body: Uint8Array, contentType: string): Promise<{ bytes: number }>;

  /**
   * Mints a presigned GET URL valid `ttlSeconds` (core pins SIGNED_URL_TTL_SECONDS
   * = 300). Per-request only: never persisted, never logged (AD-9).
   *
   * Story 3.3: the optional signed response headers ride INSIDE the presigned
   * URL — `responseContentType` forces the served content type to the
   * recorded one (the bucket metadata is never the authority) and
   * `downloadFilename` forces `Content-Disposition: attachment;
   * filename="..."` so the browser downloads instead of navigating. GET-only
   * presign, unchanged (AD-9).
   */
  signedGetUrl(
    key: string,
    options: {
      ttlSeconds: number;
      responseContentType?: string;
      downloadFilename?: string;
    },
  ): Promise<string>;
}
