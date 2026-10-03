/**
 * Story 1.3 — AEAD envelope policy (core/vault): roundtrip, tamper detection,
 * last4 derivation, master-key decoding, nonce uniqueness. Pure — no env read.
 */
import { describe, expect, it } from "vitest";

import {
  decodeMasterKey,
  decryptSecret,
  deriveLast4,
  encryptSecret,
  generateDataKey,
  unwrapKey,
  VaultError,
  vaultAccessMeta,
  wrapKey,
  zeroize,
} from "../src/core/vault";

// Built by concatenation so the source never contains a key-shaped literal
// (the CI grep scans the whole repo, tests included).
const FAKE_PROVIDER_KEY = "sk-or-" + "f".repeat(30);

describe("vault envelope (Story 1.3)", () => {
  it("roundtrips: wrap → unwrap → decryptSecret returns the key material", async () => {
    const masterKey = decodeMasterKey(Buffer.from(new Uint8Array(32).fill(7)).toString("base64"));
    const dataKey = generateDataKey();
    const wrapped = wrapKey(masterKey, dataKey);
    const ciphertext = encryptSecret(dataKey, FAKE_PROVIDER_KEY);

    expect(wrapped).not.toContain(Buffer.from(dataKey).toString("base64"));
    const restored = unwrapKey(masterKey, wrapped);
    expect(new Uint8Array(restored)).toEqual(dataKey);
    expect(decryptSecret(restored, ciphertext)).toBe(FAKE_PROVIDER_KEY);
    expect(ciphertext).not.toContain(FAKE_PROVIDER_KEY);
  });

  it("tampered envelope fails authentication with a generic VaultError", async () => {
    const masterKey = decodeMasterKey(Buffer.from(new Uint8Array(32).fill(7)).toString("base64"));
    const dataKey = generateDataKey();
    const ciphertext = encryptSecret(dataKey, FAKE_PROVIDER_KEY);

    const bytes = Buffer.from(ciphertext, "base64");
    const lastCt = bytes[bytes.length - 1]! ^ 0x01;
    bytes[bytes.length - 1] = lastCt;
    const tampered = bytes.toString("base64");
    expect(() => decryptSecret(dataKey, tampered)).toThrow(VaultError);

    const wrapped = wrapKey(masterKey, dataKey);
    const wrappedBytes = Buffer.from(wrapped, "base64");
    const lastWrap = wrappedBytes[wrappedBytes.length - 1]! ^ 0x01;
    wrappedBytes[wrappedBytes.length - 1] = lastWrap;
    expect(() => unwrapKey(masterKey, wrappedBytes.toString("base64"))).toThrow(VaultError);
  });

  it("wrong keys fail authentication (data key and master key are bound)", async () => {
    const masterKey = decodeMasterKey(Buffer.from(new Uint8Array(32).fill(7)).toString("base64"));
    const otherMaster = decodeMasterKey(Buffer.from(new Uint8Array(32).fill(9)).toString("base64"));
    const dataKey = generateDataKey();
    const ciphertext = encryptSecret(dataKey, FAKE_PROVIDER_KEY);
    const wrapped = wrapKey(masterKey, dataKey);

    expect(() => unwrapKey(otherMaster, wrapped)).toThrow(VaultError);
    const otherDataKey = generateDataKey();
    expect(() => decryptSecret(otherDataKey, ciphertext)).toThrow(VaultError);
  });

  it("derives last4 and rejects short material", () => {
    expect(deriveLast4(FAKE_PROVIDER_KEY)).toBe(FAKE_PROVIDER_KEY.slice(-4));
    expect(deriveLast4("abcdef")).toBe("cdef");
    expect(() => deriveLast4("abc")).toThrow(VaultError);
  });

  it("decoding a bad master key fails loudly with generation guidance", () => {
    expect(() => decodeMasterKey(Buffer.from(new Uint8Array(16).fill(1)).toString("base64"))).toThrow(
      /NOVA_MASTER_KEY must decode to 32 bytes/,
    );
    expect(() => decodeMasterKey("not-base64!!")).toThrow(VaultError);
  });

  it("uses a fresh nonce per seal (unique ciphertexts for identical plaintext)", () => {
    const dataKey = generateDataKey();
    const a = encryptSecret(dataKey, FAKE_PROVIDER_KEY);
    const b = encryptSecret(dataKey, FAKE_PROVIDER_KEY);
    expect(a).not.toBe(b);
  });

  it("vaultAccessMeta exposes only who/what/when — never material", () => {
    const meta = vaultAccessMeta({ kind: "unwrap", keyId: "key-1", userId: "user-1", jobId: "job-1" });
    expect(meta).toEqual({ vaultAccess: "unwrap", keyId: "key-1", userId: "user-1", jobId: "job-1" });
    expect(JSON.stringify(meta)).not.toContain("sk-");
  });

  it("zeroize wipes the data key buffer", () => {
    const dataKey = generateDataKey();
    zeroize(dataKey);
    expect([...dataKey]).toEqual(new Array(32).fill(0));
  });
});
