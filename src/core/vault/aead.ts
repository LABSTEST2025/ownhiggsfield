/**
 * AEAD envelope policy (Story 1.3, AD-3) — core/vault owns it as pure policy:
 * wrap/unwrap take the master key as an argument and never read process.env,
 * so the web process cannot accidentally gain a decryption path (the master
 * key lives only in the worker's environment).
 *
 * Envelope format (both blobs base64): nonce(24) || XChaCha20-Poly1305 output.
 *   - the key material is sealed with a per-key random 32-byte data key;
 *   - the data key is sealed with the 32-byte env master key (NOVA_MASTER_KEY).
 *
 * Access-log contract: wrap/unwrap callers (the worker handlers) log who/what/
 * when — jobId, keyId, userId — with no key material, via the logger wrapper
 * (see vaultAccessMeta() in ./index.ts). The vault functions themselves stay
 * log-free and side-effect-free.
 */
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";

const KEY_BYTES = 32;
const NONCE_BYTES = 24;
const MASTER_KEY_BYTES = 32;

export class VaultError extends Error {}

function assertLength(bytes: Uint8Array, expected: number, name: string): void {
  if (bytes.length !== expected) {
    throw new VaultError(`${name} must be ${expected} bytes, received ${bytes.length}`);
  }
}

function base64Encode(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function base64Decode(encoded: string, name: string): Uint8Array {
  // Strict round-trip: Buffer.from is lenient (skips invalid characters), so a
  // re-encode comparison is what actually rejects tampered/foreign blobs.
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length === 0 || bytes.toString("base64") !== encoded) {
    throw new VaultError(`${name} is not valid base64`);
  }
  return new Uint8Array(bytes);
}

/** Decodes the base64-encoded master key (openssl rand -base64 32 shape). */
export function decodeMasterKey(encoded: string): Uint8Array {
  const bytes = Buffer.from(encoded.trim(), "base64");
  if (bytes.length !== MASTER_KEY_BYTES) {
    // Error names the expected size only — never the received material.
    throw new VaultError(
      `NOVA_MASTER_KEY must decode to ${MASTER_KEY_BYTES} bytes (generate with: openssl rand -base64 32).`,
    );
  }
  return new Uint8Array(bytes);
}

/** Per-key random data key (32 bytes) — generated fresh for every key. */
export function generateDataKey(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(KEY_BYTES));
}

function freshNonce(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
}

function seal(key: Uint8Array, plaintext: Uint8Array): string {
  assertLength(key, KEY_BYTES, "AEAD key");
  const nonce = freshNonce();
  const ciphertext = xchacha20poly1305(key, nonce).encrypt(plaintext);
  const blob = new Uint8Array(NONCE_BYTES + ciphertext.length);
  blob.set(nonce, 0);
  blob.set(ciphertext, NONCE_BYTES);
  return base64Encode(blob);
}

function open(key: Uint8Array, blob: string, blobName: string): Uint8Array {
  assertLength(key, KEY_BYTES, "AEAD key");
  const bytes = base64Decode(blob, blobName);
  if (bytes.length < NONCE_BYTES) {
    throw new VaultError(`${blobName} is truncated`);
  }
  const nonce = bytes.slice(0, NONCE_BYTES);
  const ciphertext = bytes.slice(NONCE_BYTES);
  try {
    return xchacha20poly1305(key, nonce).decrypt(ciphertext);
  } catch {
    // Never surface cipher internals (or any material) — generic tamper error.
    throw new VaultError("Vault envelope failed authentication — corrupted or tampered.");
  }
}

/** Wraps the per-key data key with the master key (base64 nonce||ct blob). */
export function wrapKey(masterKey: Uint8Array, dataKey: Uint8Array): string {
  return seal(masterKey, dataKey);
}

/** Unwraps the per-key data key — worker-only call path. */
export function unwrapKey(masterKey: Uint8Array, wrappedDataKey: string): Uint8Array {
  return open(masterKey, wrappedDataKey, "wrapped data key");
}

/** Seals the key material with the per-key data key (base64 nonce||ct blob). */
export function encryptSecret(dataKey: Uint8Array, plaintext: string): string {
  return seal(dataKey, new TextEncoder().encode(plaintext));
}

/** Opens the sealed key material — worker-only call path. */
export function decryptSecret(dataKey: Uint8Array, blob: string): string {
  return new TextDecoder().decode(open(dataKey, blob, "ciphertext"));
}

/** last4 shown in the UI (mono) — the key is never re-displayed in clear. */
export function deriveLast4(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length < 4) throw new VaultError("cannot derive last4 from a key shorter than 4 characters");
  return trimmed.slice(-4);
}

/** Best-effort memory hygiene for the per-key data key after use. */
export function zeroize(bytes: Uint8Array): void {
  bytes.fill(0);
}
