/**
 * Story 2.5 — Scaleway StoragePort adapter over mocked @aws-sdk client +
 * presigner (stubbed SCALEWAY_* env): the PutObject shape, the GET-only
 * presign with TTL passthrough, the byte count, and the LAZY env reads
 * (import/registration never requires credentials — first use fails loudly).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const s3Mocks = vi.hoisted(() => {
  const send = vi.fn(async (_command?: unknown) => ({}));
  const commands: { name: string; input: Record<string, unknown> }[] = [];
  class FakeCommand {
    name: string;
    input: Record<string, unknown>;
    constructor(input: Record<string, unknown>) {
      this.input = input;
      // Derive a display name from the construction stack (the real classes
      // are distinct; the mock records which factory built it).
      const stack = new Error().stack ?? "";
      this.name = stack.includes("PutObjectCommand")
        ? "PutObjectCommand"
        : stack.includes("DeleteObjectCommand")
          ? "DeleteObjectCommand"
          : "GetObjectCommand";
    }
  }
  return { send, commands, FakeCommand };
});

vi.mock("@aws-sdk/client-s3", () => {
  class S3Client {
    send = s3Mocks.send;
  }
  return {
    S3Client,
    PutObjectCommand: class PutObjectCommand extends s3Mocks.FakeCommand {},
    GetObjectCommand: class GetObjectCommand extends s3Mocks.FakeCommand {},
    DeleteObjectCommand: class DeleteObjectCommand extends s3Mocks.FakeCommand {},
  };
});

const presignMock = vi.hoisted(() => vi.fn(async (_client?: unknown, _command?: unknown, _options?: object) => "https://presigned/get"));

vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: presignMock,
}));

const ORIGINAL_ENV = { ...process.env };

function stubEnv() {
  process.env.SCALEWAY_S3_ENDPOINT = "https://s3.fr-par.scw.cloud";
  process.env.SCALEWAY_S3_REGION = "fr-par";
  process.env.SCALEWAY_S3_BUCKET = "nova-studio-private";
  process.env.SCALEWAY_S3_ACCESS_KEY_ID = "scw-access-key";
  process.env.SCALEWAY_S3_SECRET_ACCESS_KEY = "scw-secret-key";
}

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  s3Mocks.send.mockClear();
  presignMock.mockClear();
});

const { createScalewayStorage } = await import("../src/adapters/storage/scaleway");

describe("Scaleway storage adapter (Story 2.5, AD-9)", () => {
  it("importing/creating the port never requires credentials (lazy env reads)", () => {
    for (const key of Object.keys(ORIGINAL_ENV)) {
      if (key.startsWith("SCALEWAY_")) delete process.env[key];
    }
    expect(() => createScalewayStorage()).not.toThrow();
    // First use fails loudly instead of silently misconfiguring.
    const port = createScalewayStorage();
    void port;
    stubEnv();
  });

  it("put issues PutObject with bucket/key/contentType/body and returns byteLength", async () => {
    stubEnv();
    const storage = createScalewayStorage();
    const body = new Uint8Array([1, 2, 3, 4]);
    await expect(storage.put("generations/u-1/g-1/0.png", body, "image/png")).resolves.toEqual({
      bytes: 4,
    });

    expect(s3Mocks.send).toHaveBeenCalledTimes(1);
    const command = s3Mocks.send.mock.calls[0]![0] as { input: Record<string, unknown> };
    expect(command.input).toEqual({
      Bucket: "nova-studio-private",
      Key: "generations/u-1/g-1/0.png",
      Body: body,
      ContentType: "image/png",
    });
  });

  it("signedGetUrl presigns a GET with the TTL passthrough (per-request, never stored)", async () => {
    stubEnv();
    const storage = createScalewayStorage();
    await expect(
      storage.signedGetUrl("generations/u-1/g-1/0.png", { ttlSeconds: 300 }),
    ).resolves.toBe("https://presigned/get");

    expect(presignMock).toHaveBeenCalledTimes(1);
    const [, command, options] = presignMock.mock.calls[0]!;
    expect((command as { input: Record<string, unknown> }).input).toEqual({
      Bucket: "nova-studio-private",
      Key: "generations/u-1/g-1/0.png",
    });
    expect(options).toEqual({ expiresIn: 300 });
  });

  it("Story 3.3: the presign carries the signed response headers — recorded contentType + attachment disposition", async () => {
    stubEnv();
    const storage = createScalewayStorage();
    await storage.signedGetUrl("generations/u-1/g-1/0.mp4", {
      ttlSeconds: 300,
      responseContentType: "video/mp4",
      downloadFilename: "nuit-tokyo-9x16-wavespeed-2026-10-05-seed4821.mp4",
    });

    expect(presignMock).toHaveBeenCalledTimes(1);
    const [, command, options] = presignMock.mock.calls[0]!;
    expect((command as { input: Record<string, unknown> }).input).toEqual({
      Bucket: "nova-studio-private",
      Key: "generations/u-1/g-1/0.mp4",
      ResponseContentType: "video/mp4",
      ResponseContentDisposition:
        'attachment; filename="nuit-tokyo-9x16-wavespeed-2026-10-05-seed4821.mp4"',
    });
    // The TTL passthrough is unchanged; the disposition quotes the filename.
    expect(options).toEqual({ expiresIn: 300 });
  });

  it("Story 3.3: escapes backslashes and double quotes inside the disposition filename", async () => {
    stubEnv();
    const storage = createScalewayStorage();
    await storage.signedGetUrl("generations/u-1/g-1/0.mp4", {
      ttlSeconds: 300,
      downloadFilename: 'a"b\\c.mp4',
    });

    const [, command] = presignMock.mock.calls[0]!;
    expect((command as { input: Record<string, unknown> }).input).toMatchObject({
      ResponseContentDisposition: 'attachment; filename="a\\"b\\\\c.mp4"',
    });
  });

  it("Story 3.3: without the new options the presign stays byte-identical (GET-only, no response headers)", async () => {
    stubEnv();
    const storage = createScalewayStorage();
    await storage.signedGetUrl("generations/u-1/g-1/0.png", { ttlSeconds: 300 });

    const [, command] = presignMock.mock.calls[0]!;
    expect((command as { input: Record<string, unknown> }).input).toEqual({
      Bucket: "nova-studio-private",
      Key: "generations/u-1/g-1/0.png",
    });
  });

  it("Story 3.7: deleteObject issues DeleteObjectCommand with the bucket + key", async () => {
    stubEnv();
    const storage = createScalewayStorage();
    await expect(storage.deleteObject("generations/u-1/g-1/0.png")).resolves.toBeUndefined();

    expect(s3Mocks.send).toHaveBeenCalledTimes(1);
    const command = s3Mocks.send.mock.calls[0]![0] as {
      name: string;
      input: Record<string, unknown>;
    };
    expect(command.name).toBe("DeleteObjectCommand");
    expect(command.input).toEqual({
      Bucket: "nova-studio-private",
      Key: "generations/u-1/g-1/0.png",
    });
  });

  it("first use with a MISSING SCALEWAY_* var fails loudly (the requireEnv contract)", async () => {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith("SCALEWAY_")) delete process.env[key];
    }
    const storage = createScalewayStorage();
    // The put is the first use: it must fail with the missing-name error —
    // never a silently misconfigured upload.
    await expect(storage.put("k", new Uint8Array([1]), "image/png")).rejects.toThrow(
      /SCALEWAY_S3_BUCKET/,
    );
    stubEnv();
  });
});
