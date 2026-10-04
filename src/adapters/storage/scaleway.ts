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
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { requireEnv } from "../../core/shared/env";
import type { StoragePort } from "../../ports/storage.port";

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

    async signedGetUrl(key: string, options: { ttlSeconds: number }): Promise<string> {
      const { client, bucket } = getClient();
      // GET-only presign: never an upload or ACL-modifying method (AD-9).
      return getSignedUrl(
        client,
        new GetObjectCommand({ Bucket: bucket, Key: key }),
        { expiresIn: options.ttlSeconds },
      );
    },
  };
}
