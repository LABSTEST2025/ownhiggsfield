/**
 * StoragePort (Story 2.5, AD-9): the private-bucket contract — binary puts
 * and short-TTL presigned GETs only. The Scaleway implementation
 * (src/adapters/storage/scaleway.ts) is registered by the persistence register
 * module (the single already-exception module); core consumes it through the
 * core/storage registry.
 *
 * Story 3.7 adds the delete surface (FR-13): `deleteObject` removes ONE stored
 * output object — core deletes recorded OUTPUT keys only (operator-uploaded
 * reference sources are reusable inputs, never deleted). Object-storage
 * failures are the caller's to log-and-continue: the port rejects, and a
 * failed delete leaves an orphan on the private bucket — the documented
 * storage residual (references stay orphan-prone too).
 */
export interface StoredObject {
  contentType: string;
  bytes: Uint8Array;
}

export interface StoragePort {
  /**
   * Stores `body` under `key` with `contentType` in the private bucket and
   * resolves with the stored byte count (the persisted record's `bytes`).
   */
  put(key: string, body: Uint8Array, contentType: string): Promise<{ bytes: number }>;

  /**
   * Reads ONE stored object (Postgres backend only — the bytes must be
   * proxied through the app; the bucket backend never needed a read port
   * because a presigned GET serves them directly, but the Postgres-backed
   * /api/storage route streams through this). Null when the key is unknown.
   */
  get(key: string): Promise<StoredObject | null>;

  /**
   * Removes the object stored under `key` from the private bucket (Story 3.7
   * deletion finalization). Resolves when the delete has landed; rejects on
   * an object-storage failure — the CALLER decides fatality (core's deletion
   * finalization logs and continues: a failed object delete never blocks the
   * row removal and never fails the operation).
   */
  deleteObject(key: string): Promise<void>;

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
