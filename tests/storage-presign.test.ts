/**
 * The core storage presign (Postgres backend): mint/verify round-trip, the
 * MINT STABILITY property (same bucket window → byte-identical URLs — the
 * flicker fix), and the tamper/expiry rejections (every signed field).
 */
import { afterEach, describe, expect, it } from "vitest";

import { mintStorageUrl, verifyStorageUrl } from "../src/core/storage/presign";

const ORIGINAL_ENV = process.env.BETTER_AUTH_SECRET;

afterEach(() => {
  if (ORIGINAL_ENV === undefined) delete process.env.BETTER_AUTH_SECRET;
  else process.env.BETTER_AUTH_SECRET = ORIGINAL_ENV;
});

function stubSecret(): void {
  process.env.BETTER_AUTH_SECRET = "test-secret (fixture)";
}

function params(url: string): URLSearchParams {
  return new URLSearchParams(url.split("?")[1]);
}

describe("mintStorageUrl / verifyStorageUrl", () => {
  it("mints a URL that verifies back to the key + content type + filename", () => {
    stubSecret();
    const url = mintStorageUrl("generations/u1/g1/0.png", {
      ttlSeconds: 300,
      responseContentType: "image/png",
      downloadFilename: "image.png",
    });
    expect(url.startsWith("/api/storage?")).toBe(true);
    const verified = verifyStorageUrl(params(url));
    expect(verified).toEqual({
      key: "generations/u1/g1/0.png",
      contentType: "image/png",
      downloadFilename: "image.png",
    });
  });

  it("defaults the content type to octet-stream and omits fn when absent", () => {
    stubSecret();
    const url = mintStorageUrl("k", { ttlSeconds: 300 });
    const verified = verifyStorageUrl(params(url));
    expect(verified?.contentType).toBe("application/octet-stream");
    expect(verified?.downloadFilename).toBe("");
    expect(params(url).has("fn")).toBe(false);
  });

  it("MINT STABILITY: two mints inside the same bucket window are byte-identical", () => {
    stubSecret();
    const options = { ttlSeconds: 300, responseContentType: "image/png" } as const;
    const first = mintStorageUrl("generations/u1/g1/0.png", options);
    const second = mintStorageUrl("generations/u1/g1/0.png", options);
    expect(second).toBe(first);
  });

  it("rejects a tampered signature field (key, ct, fn, exp — all inside the payload)", () => {
    stubSecret();
    const url = mintStorageUrl("generations/u1/g1/0.png", {
      ttlSeconds: 300,
      responseContentType: "image/png",
      downloadFilename: "a.png",
    });
    const p = params(url);
    for (const field of ["key", "ct", "fn", "exp"] as const) {
      const tampered = new URLSearchParams(p);
      tampered.set(field, `${p.get(field)}x`);
      expect(verifyStorageUrl(tampered)).toBeNull();
    }
  });

  it("rejects an expired URL and a missing parameter", () => {
    stubSecret();
    const p = params(mintStorageUrl("k", { ttlSeconds: 300 }));
    const expired = new URLSearchParams(p);
    expired.set("exp", (Date.now() - 1000).toString());
    // The rewritten exp no longer matches the signature — tamper semantics.
    expect(verifyStorageUrl(expired)).toBeNull();
    const missing = new URLSearchParams(p);
    missing.delete("sig");
    expect(verifyStorageUrl(missing)).toBeNull();
  });
});
