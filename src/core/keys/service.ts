/**
 * Key lifecycle policy (Story 1.3) — all mutations through core, session-
 * scoped, ownership-checked. Web surfaces call these functions only; the
 * adapter (Drizzle store + pg-boss queue) sits behind the ports.
 *
 * Add flow (row-first): validate input → insert the `pending` row (NO key
 * material) → enqueue the single ingest job carrying { keyId, key } — the one
 * sanctioned transit of key material. The worker wraps the key, finalizes the
 * row, then runs the connect-time test as a second job carrying keyId only.
 */
import { providerError } from "../errors";
import { getJobs } from "../jobs/registry";
import { createLogger } from "../observability/logger";
import { getCatalogEntry, isProviderId } from "../providers/catalog";
import type { SafeKeyRecord } from "../../ports/key-store.port";

import { getKeyStore } from "./registry";

const logger = createLogger({ service: "nova-web", bindings: { domain: "keys" } });

/** Rejected before any row/job exists (I/O matrix: invalid add input). */
export class KeyValidationError extends Error {}

/** Ownership failure or vanished row — same behavior as not-found. */
export class KeyAccessError extends Error {}

export const KEY_LABEL_MAX_LENGTH = 64;
export const KEY_MIN_LENGTH = 16;

/** Pure validation — exported for unit tests; throws French KeyValidationError. */
export function validateKeyInput(provider: string, key: string, label: string): void {
  if (!isProviderId(provider)) {
    throw new KeyValidationError("Fournisseur inconnu. Choisissez WaveSpeedAI ou OpenRouter.");
  }
  const entry = getCatalogEntry(provider);
  const trimmedKey = key.trim();
  const minKeyLength = Math.max(entry.minKeyLength, KEY_MIN_LENGTH);
  if (trimmedKey.length < minKeyLength) {
    throw new KeyValidationError(
      `La clé est trop courte (au moins ${minKeyLength} caractères) — collez la clé complète fournie par le fournisseur.`,
    );
  }
  if (entry.keyPrefix && !trimmedKey.startsWith(entry.keyPrefix)) {
    throw new KeyValidationError(
      `Cette valeur ne ressemble pas à une clé ${entry.label} (préfixe attendu « ${entry.keyPrefix}… »). Vérifiez sur la page de création.`,
    );
  }
  validateKeyLabel(label);
}

/** Pure label validation — shared by add and rename. */
export function validateKeyLabel(label: string): string {
  const trimmed = label.trim();
  if (trimmed === "") {
    throw new KeyValidationError("Donnez un nom à la clé (ex. « OpenRouter principal »).");
  }
  if (trimmed.length > KEY_LABEL_MAX_LENGTH) {
    throw new KeyValidationError(
      `Le nom de la clé est trop long (${KEY_LABEL_MAX_LENGTH} caractères maximum).`,
    );
  }
  return trimmed;
}

/**
 * Row-first add: pending row (no key material) + the single ingest job
 * carrying the key. When the enqueue itself fails (queue outage) the row
 * stays pending and deletable — the operator is never trapped in a dead state.
 */
export async function addKey(userId: string, input: {
  provider: string;
  label: string;
  key: string;
}): Promise<SafeKeyRecord> {
  validateKeyInput(input.provider, input.key, input.label);
  const store = getKeyStore();
  const row = await store.createPending({
    userId,
    provider: input.provider,
    label: validateKeyLabel(input.label),
  });
  try {
    await getJobs().enqueueKeyIngest(row.id, input.key.trim());
  } catch (error) {
    logger.warn("Key ingest job could not be enqueued — row stays pending (deletable)", {
      keyId: row.id,
      error,
    });
  }
  return row;
}

/** Safe-shape listing for the Key panel / GET /api/keys (FR-2). */
export async function listKeys(userId: string): Promise<SafeKeyRecord[]> {
  return getKeyStore().listForUser(userId);
}

/** Polling snapshot for the panel: the keys, terminal states derived by the UI. */
export interface KeySnapshot {
  keys: SafeKeyRecord[];
}

export async function keySnapshot(userId: string): Promise<KeySnapshot> {
  return { keys: await getKeyStore().listForUser(userId) };
}

export async function renameKey(userId: string, keyId: string, label: string): Promise<SafeKeyRecord> {
  const trimmed = validateKeyLabel(label);
  const row = await getKeyStore().rename(keyId, userId, trimmed);
  if (!row) {
    throw new KeyAccessError("Clé introuvable.");
  }
  return row;
}

/**
 * Deletion (AD-3): cancel in-flight ingest/test jobs for the keyId FIRST,
 * then delete the row — ciphertext + wrapped data key die immediately, in the
 * same core function.
 */
export async function deleteKey(userId: string, keyId: string): Promise<void> {
  const store = getKeyStore();
  // Ownership first: cancelling jobs for a foreign keyId is denied too.
  const owned = await store.getOwned(keyId, userId);
  if (!owned) {
    throw new KeyAccessError("Clé introuvable.");
  }
  await getJobs().cancelKeyJobs(keyId);
  const deleted = await store.delete(keyId, userId);
  if (!deleted) {
    logger.warn("Key delete raced with another deletion", { keyId });
  }
}
