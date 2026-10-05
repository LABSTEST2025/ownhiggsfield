/**
 * StoragePort implementation over Scaleway Object Storage (Story 2.5, AD-9):
 * binary puts and GET-only presigned URLs against the PRIVATE bucket. No
 * public ACL is ever set (the bucket is created private; this adapter only
 * uploads and presigns), and signed URLs are minted per request — never
 * persisted, never logged.
 *
 * Environment is read LAZY (first use, memoized): importing this module — and
 * registering the port at layout load — never requires credentials. The env
 * names match .env.example (SCALEWAY_S3_ENDPOINT/REGION/BUCKET/ACCESS_KEY_ID/
 * SECRET_ACCESS_KEY) and every read goes through requireEnv (loud failure).
 */
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { requireEnv } from "../../core/shared/env";
import type { StoragePort, StoredObject } from "../../ports/storage.port";

export function createScalewayStorage(): StoragePort {
  let client: S3Client | null = null;
  let bucket: string | null = null;

  function getClient(): { client: S3Client; bucket: string } {
    if (client !== null && bucket !== null) return { client, bucket };
    const resolvedBucket = requireEnv("SCALEWAY_S3_BUCKET");
    bucket = resolvedBucket;
    client = new S3Client({
      endpoint: requireEnv("SCALEWAY_S3_ENDPOINT"),
      region: requireEnv("SCALEWAY_S3_REGION"),
      credentials: {
        accessKeyId: requireEnv("SCALEWAY_S3_ACCESS_KEY_ID"),
        secretAccessKey: requireEnv("SCALEWAY_S3_SECRET_ACCESS_KEY"),
      },
      // Scaleway serves buckets under path-style endpoints (bucket in the path).
      forcePathStyle: true,
    });
    return { client, bucket: resolvedBucket };
  }

  return {
    async put(key: string, body: Uint8Array, contentType: string): Promise<{ bytes: number }> {
      const { client, bucket } = getClient();
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }),
      );
      return { bytes: body.byteLength };
    },

    async get(key: string): Promise<StoredObject | null> {
      const { client, bucket } = getClient();
      // GET-only surface (AD-9): the read port serves the Postgres-backend
      // /api/storage route; for the bucket backend it exists for port parity.
      try {
        const data = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        if (data.Body === undefined) return null;
        return {
          contentType: typeof data.ContentType === "string" ? data.ContentType : "application/octet-stream",
          bytes: new Uint8Array(await data.Body.transformToByteArray()),
        };
      } catch (error) {
        // A missing key surfaces as an SDK NoSuchKey error — the port maps it
        // to null (unknown object), any other failure rejects.
        const name = (error as { name?: unknown }).name;
        if (name === "NoSuchKey" || name === "NotFound") return null;
        throw error;
      }
    },

    async deleteObject(key: string): Promise<void> {
      const { client, bucket } = getClient();
      // Story 3.7: the bucket-side delete of ONE recorded OUTPUT key. The
      // adapter never sets ACLs and GET-only presign stays unchanged (AD-9);
      // a storage failure rejects — the core caller logs and continues.
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },

    async signedGetUrl(
      key: string,
      options: {
        ttlSeconds: number;
        responseContentType?: string;
        downloadFilename?: string;
      },
    ): Promise<string> {
      const { client, bucket } = getClient();
      // GET-only presign: never an upload or ACL-modifying method (AD-9).
      // Story 3.3: the optional signed RESPONSE headers force the served
      // content type (the recorded one — never the bucket metadata) and the
      // attachment disposition (the core-composed filename, quoted) so the
      // browser downloads instead of navigating. They ride INSIDE the
      // presigned URL as `response-*` query parameters — nothing is stored.
      const command = new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ...(options.responseContentType !== undefined && {
          ResponseContentType: options.responseContentType,
        }),
        ...(options.downloadFilename !== undefined && {
          // Escape backslashes and double quotes so the quoted disposition
          // stays well-formed regardless of caller (self-defending contract).
          ResponseContentDisposition: `attachment; filename="${options.downloadFilename.replace(/[\\"]/g, "\\$&")}"`,
        }),
      });
      return getSignedUrl(client, command, { expiresIn: options.ttlSeconds });
    },
  };
}
