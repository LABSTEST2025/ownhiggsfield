/**
 * KeyStore port (Story 1.3, FR-2/AD-3): every key read and write goes through
 * core over this port. The implementation (src/adapters/persistence/key-store.ts,
 * registered by a side-effect import from the root layout) keeps the ciphertext
 * and the wrapped data key inside the persistence adapter: core receives and
 * returns records, web surfaces only ever see the closed safe shape.
 */
export type ApiKeyStatus = "pending" | "active" | "failed";

/**
 * Closed safe shape (FR-2): id, provider, label, last4, status,
 * lastTestCode, createdAt. Never the key in clear, never ciphertext,
 * never the wrapped data key. `createdAt` is ISO 8601 at this edge
 * (timestamptz UTC inside Postgres).
 */
export interface SafeKeyRecord {
  id: string;
  provider: string;
  label: string;
  last4: string;
  status: ApiKeyStatus;
  lastTestCode: string | null;
  createdAt: string;
}

/**
 * Full persistence record — adds the vault material. Consumed ONLY by the
 * worker's vault handlers (ingest finalization + key test); it must never be
 * returned to a web surface or serialized into an API response.
 */
export interface EncryptedKeyRecord extends SafeKeyRecord {
  userId: string;
  /** base64 nonce||XChaCha20-Poly1305 blob sealing the key material; null while pending. */
  ciphertext: string | null;
  /** base64 nonce||XChaCha20-Poly1305 blob sealing the per-key data key; null while pending. */
  wrappedDataKey: string | null;
}

export interface CreatePendingKeyInput {
  userId: string;
  provider: string;
  label: string;
}

export interface FinalizeIngestPatch {
  ciphertext: string;
  wrappedDataKey: string;
  last4: string;
}

export interface KeyStore {
  /** Inserts the `pending` row (no key material) — the row-first add anchor. */
  createPending(input: CreatePendingKeyInput): Promise<SafeKeyRecord>;

  /** Full record for the worker's vault handlers; null when the row is gone (deleted mid-flight). */
  getEncryptedRecord(keyId: string): Promise<EncryptedKeyRecord | null>;

  /** Stores the wrapped envelope on the pending row (status stays pending until the test decides). */
  finalizeIngest(keyId: string, patch: FinalizeIngestPatch): Promise<void>;

  /** Terminal test verdict: active (code null) or failed (classified code, or null for internal failures). */
  setTestResult(keyId: string, status: ApiKeyStatus, lastTestCode: string | null): Promise<void>;

  /** Safe-shape listing for the operator's own keys (newest first). */
  listForUser(userId: string): Promise<SafeKeyRecord[]>;

  /** Safe shape for a key the session owns — null otherwise (ownership check). */
  getOwned(keyId: string, userId: string): Promise<SafeKeyRecord | null>;

  /** Renames the label; null when the row does not exist or is not owned. */
  rename(keyId: string, userId: string, label: string): Promise<SafeKeyRecord | null>;

  /** Deletes the row (with ciphertext + wrapped data key) immediately; true when a row was removed. */
  delete(keyId: string, userId: string): Promise<boolean>;

  /**
   * Worker-only sync path (Story 2.2): the newest `active` key row of a
   * provider WITH vault material, or null when none exists. Full-record shape
   * for the same reason as `getEncryptedRecord` — never returned to a web
   * surface. Only ONE key is needed for a provider-scoped catalog read.
   */
  findAnyActiveKeyByProvider(provider: string): Promise<EncryptedKeyRecord | null>;

  /**
   * Launch path (Story 2.5): the id of the most recently created `active`
   * key row for a provider, or null when none exists. ID ONLY — the launch
   * surface never reads vault material; the worker re-reads the full record
   * by id at job time.
   */
  findActiveKeyIdByProvider(provider: string): Promise<string | null>;
}
