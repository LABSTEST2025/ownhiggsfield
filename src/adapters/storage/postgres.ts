/**
 * StoragePort implementation over Postgres (Neon) — the dev/small-scale
 * backend: binary puts live in the `storage_objects` table as `bytea` and the
 * presign surface mints SELF-AUTHENTICATING app URLs (`/api/storage?key=…`)
 * served by src/app/api/storage/route.ts through the core presign + serve.
 *
 * Key-compatible with the Scaleway backend: the SAME object-key convention
 * (`generations/{userId}/{id}/{index}.{ext}`, `references/{userId}/{id}/{slot}.…`)
 * flows through the port, so swapping backends never touches core — only
 * register.ts picks the backend and a future migration copies rows verbatim.
 *
 * URL minting delegates to the core presign (src/core/storage/presign.ts) —
 * the mint/verify pair is single-sourced there, the adapter stays a transport.
 *
 * The connection is LAZY (first use): importing/registering this module never
 * opens a connection — the db singleton itself fails loudly when DATABASE_URL
 * is unset, matching the Scaleway adapter's lazy-credential posture.
 */
import { eq } from "drizzle-orm";

import { mintStorageUrl } from "../../core/storage/presign";
import type { StoragePort, StoredObject } from "../../ports/storage.port";

import { db } from "../persistence/db";
import { storageObjects } from "../persistence/schema";

export function createPostgresStorage(): StoragePort {
  return {
    async put(key: string, body: Uint8Array, contentType: string): Promise<{ bytes: number }> {
      await db
        .insert(storageObjects)
        .values({ key, contentType, bytes: Buffer.from(body), sizeBytes: body.byteLength })
        // Idempotent overwrite: a retried upload lands on the same key.
        .onConflictDoUpdate({
          target: storageObjects.key,
          set: { contentType, bytes: Buffer.from(body), sizeBytes: body.byteLength },
        });
      return { bytes: body.byteLength };
    },

    async get(key: string): Promise<StoredObject | null> {
      const rows = await db
        .select({ contentType: storageObjects.contentType, bytes: storageObjects.bytes })
        .from(storageObjects)
        .where(eq(storageObjects.key, key))
        .limit(1);
      const object = rows[0];
      if (object === undefined) return null;
      return { contentType: object.contentType, bytes: new Uint8Array(object.bytes) };
    },

    async deleteObject(key: string): Promise<void> {
      await db.delete(storageObjects).where(eq(storageObjects.key, key));
    },

    async signedGetUrl(
      key: string,
      options: { ttlSeconds: number; responseContentType?: string; downloadFilename?: string },
    ): Promise<string> {
      return mintStorageUrl(key, options);
    },
  };
}
