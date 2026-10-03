/**
 * core/vault — the key vault subdomain (Story 1.3, AD-3). Pure envelope
 * policy only: no secret read in core (the master key is passed in by the
 * worker composition root), no logging here — the decrypt-access-log contract
 * below is what the worker must honour.
 */
import type { LogMeta } from "../observability/logger";

export {
  VaultError,
  decodeMasterKey,
  generateDataKey,
  wrapKey,
  unwrapKey,
  encryptSecret,
  decryptSecret,
  deriveLast4,
  zeroize,
} from "./aead";

/**
 * Decrypt-access-log contract: every wrap and unwrap performed by the worker
 * is logged through the logger wrapper with exactly these bindings — who
 * (userId), what (keyId), when (jobId + the timestamp the logger adds) — and
 * never key material. `vaultAccessMeta()` builds that metadata so handlers
 * cannot drift from the contract.
 */
export interface VaultAccessEvent {
  /** "wrap" for ingest finalization, "unwrap" for every plaintext use. */
  kind: "wrap" | "unwrap";
  keyId: string;
  userId?: string;
  jobId?: string;
}

export function vaultAccessMeta(event: VaultAccessEvent): LogMeta {
  return {
    vaultAccess: event.kind,
    keyId: event.keyId,
    ...(event.userId !== undefined ? { userId: event.userId } : {}),
    ...(event.jobId !== undefined ? { jobId: event.jobId } : {}),
  };
}
