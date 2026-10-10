/**
 * Story 8.2 — GET /api/storage mint→serve over the REAL handler + REAL core
 * presign/serve (deterministic, DB-free: the storage port is a stub registered
 * through the core registry, mirroring the in-memory shape of the Postgres
 * adapter; the persistence register side-effect import is mocked out like the
 * other route suites).
 *
 * Pins (epic AC2, NFR-3 discharge): 403 on a tampered signature and on a
 * genuinely EXPIRED URL (valid signature, past exp — minted with ttl=1 and
 * waited out), 404 on a signed-but-unknown key (existence never leaks past
 * the signature gate), 200 serving the MINTED content type (the recorded one,
 * never the stored metadata) with the exact `Cache-Control: private,
 * max-age=150`, the attachment disposition when `fn` rides the URL — and the
 * MINT STABILITY property: two mints inside the same bucket window are
 * byte-identical and both serve 200.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/adapters/persistence/register", () => ({}));

import { SIGNED_URL_TTL_SECONDS } from "../src/core/jobs/generation";
import { registerStorage } from "../src/core/storage/registry";
import { mintStorageUrl } from "../src/core/storage/presign";

const ORIGINAL_SECRET = process.env.BETTER_AUTH_SECRET;

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.BETTER_AUTH_SECRET;
  else process.env.BETTER_AUTH_SECRET = ORIGINAL_SECRET;
});

function stubSecret(): void {
  process.env.BETTER_AUTH_SECRET = "test-secret (fixture)";
}

interface Seed {
  key: string;
  contentType: string;
  bytes: Uint8Array;
}

/** In-memory StoragePort standing in for the Postgres adapter (same surface). */
function stubStorage(seeded: Seed[]) {
  const map = new Map(seeded.map((s) => [s.key, s]));
  return {
    async put(key: string, body: Uint8Array, contentType: string) {
      map.set(key, { key, contentType, bytes: body });
      return { bytes: body.byteLength };
    },
    async get(key: string) {
      const seed = map.get(key);
      if (seed === undefined) return null;
      return { contentType: seed.contentType, bytes: seed.bytes };
    },
    async deleteObject(key: string) {
      map.delete(key);
    },
    async signedGetUrl(key: string, options: Parameters<typeof mintStorageUrl>[1]) {
      return mintStorageUrl(key, options);
    },
  };
}

const TTL_SECONDS = SIGNED_URL_TTL_SECONDS; // the one house constant — imported, not duplicated

async function callRoute(url: string): Promise<Response> {
  const { GET } = await import("../src/app/api/storage/route");
  return GET(new Request(`http://localhost${url}`));
}

function params(url: string): URLSearchParams {
  return new URLSearchParams(url.split("?")[1]);
}

describe("GET /api/storage (mint → serve)", () => {
  it("answers 403 on a tampered signature, a missing signed parameter and a genuinely expired URL", async () => {
    stubSecret();
    registerStorage(stubStorage([{ key: "generations/u1/g1/0.png", contentType: "image/png", bytes: new Uint8Array([1]) }]));

    const url = mintStorageUrl("generations/u1/g1/0.png", { ttlSeconds: TTL_SECONDS, responseContentType: "image/png" });

    const tampered = params(url);
    tampered.set("sig", tampered.get("sig")! + "x");
    const tamperedResponse = await callRoute(`/api/storage?${tampered.toString()}`);
    expect(tamperedResponse.status).toBe(403);
    expect(await tamperedResponse.json()).toEqual({ error: "URL de stockage invalide ou expirée. Rechargez la page." });

    // A signed parameter stripped entirely is the same invalid mapping.
    for (const field of ["key", "exp", "ct", "sig"] as const) {
      const missing = new URLSearchParams(params(url));
      missing.delete(field);
      const response = await callRoute(`/api/storage?${missing.toString()}`);
      expect(response.status).toBe(403);
    }

    // A real expiry: ttl=1 buckets the mint to the current second + 1 — after
    // a short wait the signature is still VALID but `exp` has passed.
    const shortLived = mintStorageUrl("generations/u1/g1/0.png", { ttlSeconds: 1 });
    await new Promise((resolve) => setTimeout(resolve, 2100));
    const expiredResponse = await callRoute(shortLived);
    expect(expiredResponse.status).toBe(403);
  });

  it("answers 404 on a signed-but-unknown key (existence never leaks past the signature gate)", async () => {
    stubSecret();
    registerStorage(stubStorage([]));

    const url = mintStorageUrl("generations/u1/gone-gen/0.png", { ttlSeconds: TTL_SECONDS });
    const response = await callRoute(url);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Objet introuvable." });
  });

  it("answers 200 with the minted content type, the exact private short Cache-Control and the attachment disposition", async () => {
    stubSecret();
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    // Stored metadata deliberately DIFFERS from the minted ct: the recorded
    // (minted) content type is the authority, never the stored metadata.
    registerStorage(stubStorage([{ key: "generations/u1/g1/0.png", contentType: "application/x-stale", bytes }]));

    const url = mintStorageUrl("generations/u1/g1/0.png", {
      ttlSeconds: TTL_SECONDS,
      responseContentType: "image/png",
      downloadFilename: "image.png",
    });
    const response = await callRoute(url);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Cache-Control")).toBe("private, max-age=150");
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="image.png"');
    expect(response.headers.get("Content-Length")).toBe(String(bytes.byteLength));
    expect(Buffer.from(await response.arrayBuffer()).equals(Buffer.from(bytes))).toBe(true);
  });

  it("without `fn` the response navigates (no Content-Disposition) and defaults the minted content type", async () => {
    stubSecret();
    registerStorage(stubStorage([{ key: "k", contentType: "irrelevant", bytes: new Uint8Array([1, 2]) }]));

    const response = await callRoute(mintStorageUrl("k", { ttlSeconds: TTL_SECONDS }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(response.headers.has("Content-Disposition")).toBe(false);
  });

  it("MINT STABILITY: two mints in the same window are byte-identical and both serve 200", async () => {
    stubSecret();
    registerStorage(stubStorage([{ key: "generations/u1/g1/0.png", contentType: "image/png", bytes: new Uint8Array([1]) }]));

    const options = { ttlSeconds: TTL_SECONDS, responseContentType: "image/png" } as const;
    const first = mintStorageUrl("generations/u1/g1/0.png", options);
    const second = mintStorageUrl("generations/u1/g1/0.png", options);
    expect(second).toBe(first);

    for (const url of [first, second]) {
      const response = await callRoute(url);
      expect(response.status).toBe(200);
    }
  });
});