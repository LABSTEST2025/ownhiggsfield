/**
 * KeyStore port implementation over Drizzle (Story 1.3). The safe-shape
 * mapping lives here: ciphertext and wrapped_data_key are selected only by
 * getEncryptedRecord (worker vault handlers) — list/rename/delete paths never
 * touch the vault columns, and every owned operation filters on user_id
 * (ownership check, AD-8).
 */
import { and, desc, eq } from "drizzle-orm";

import type {
  CreatePendingKeyInput,
  EncryptedKeyRecord,
  FinalizeIngestPatch,
  KeyStore,
  SafeKeyRecord,
} from "../../ports/key-store.port";
import { uuidv7 } from "../auth/uuid-v7";

import { db } from "./db";
import { apiKeys } from "./schema";

type DrizzleDb = typeof db;

type ApiKeyRow = typeof apiKeys.$inferSelect;

const SAFE_COLUMNS = {
  id: apiKeys.id,
  provider: apiKeys.provider,
  label: apiKeys.label,
  last4: apiKeys.last4,
  status: apiKeys.status,
  lastTestCode: apiKeys.lastTestCode,
  createdAt: apiKeys.createdAt,
};

function toSafe(row: Pick<ApiKeyRow, keyof typeof SAFE_COLUMNS>): SafeKeyRecord {
  return {
    id: row.id,
    provider: row.provider,
    label: row.label,
    last4: row.last4,
    status: row.status as SafeKeyRecord["status"],
    lastTestCode: row.lastTestCode,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createDrizzleKeyStore(database: DrizzleDb = db): KeyStore {
  return {
    async createPending(input: CreatePendingKeyInput): Promise<SafeKeyRecord> {
      const [row] = await database
        .insert(apiKeys)
        .values({
          id: uuidv7(),
          userId: input.userId,
          provider: input.provider,
          label: input.label,
          // last4 arrives with the ingest finalize (the web never sees the key).
          last4: "",
          status: "pending",
        })
        .returning(SAFE_COLUMNS);
      if (!row) throw new Error("api_keys insert returned no row");
      return toSafe(row);
    },

    async getEncryptedRecord(keyId: string): Promise<EncryptedKeyRecord | null> {
      const [row] = await database.select().from(apiKeys).where(eq(apiKeys.id, keyId)).limit(1);
      if (!row) return null;
      const safe = toSafe(row);
      return {
        ...safe,
        userId: row.userId,
        ciphertext: row.ciphertext,
        wrappedDataKey: row.wrappedDataKey,
      };
    },

    async finalizeIngest(keyId: string, patch: FinalizeIngestPatch): Promise<void> {
      await database
        .update(apiKeys)
        .set({
          ciphertext: patch.ciphertext,
          wrappedDataKey: patch.wrappedDataKey,
          last4: patch.last4,
          updatedAt: new Date(),
        })
        .where(eq(apiKeys.id, keyId));
    },

    async setTestResult(keyId: string, status, lastTestCode): Promise<void> {
      await database
        .update(apiKeys)
        .set({ status, lastTestCode, updatedAt: new Date() })
        .where(eq(apiKeys.id, keyId));
    },

    async listForUser(userId: string): Promise<SafeKeyRecord[]> {
      const rows = await database
        .select(SAFE_COLUMNS)
        .from(apiKeys)
        .where(eq(apiKeys.userId, userId))
        .orderBy(desc(apiKeys.createdAt));
      return rows.map(toSafe);
    },

    async getOwned(keyId: string, userId: string): Promise<SafeKeyRecord | null> {
      const [row] = await database
        .select(SAFE_COLUMNS)
        .from(apiKeys)
        .where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId)))
        .limit(1);
      return row ? toSafe(row) : null;
    },

    async rename(keyId: string, userId: string, label: string): Promise<SafeKeyRecord | null> {
      const [row] = await database
        .update(apiKeys)
        .set({ label, updatedAt: new Date() })
        .where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId)))
        .returning(SAFE_COLUMNS);
      return row ? toSafe(row) : null;
    },

    async delete(keyId: string, userId: string): Promise<boolean> {
      const deleted = await database
        .delete(apiKeys)
        .where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId)))
        .returning({ id: apiKeys.id });
      return deleted.length > 0;
    },

    async findAnyActiveKeyByProvider(provider: string): Promise<EncryptedKeyRecord | null> {
      // Worker-only path (Story 2.2): full row including vault material —
      // newest active key first, one is enough for a provider-scoped read.
      const [row] = await database
        .select()
        .from(apiKeys)
        .where(and(eq(apiKeys.provider, provider), eq(apiKeys.status, "active")))
        .orderBy(desc(apiKeys.createdAt))
        .limit(1);
      if (!row) return null;
      return {
        ...toSafe(row),
        userId: row.userId,
        ciphertext: row.ciphertext,
        wrappedDataKey: row.wrappedDataKey,
      };
    },

    async findActiveKeyIdByProvider(provider: string): Promise<string | null> {
      // Launch path (Story 2.5): newest active key id for the provider — id
      // only, never the vault columns (the web process never touches them).
      const [row] = await database
        .select({ id: apiKeys.id })
        .from(apiKeys)
        .where(and(eq(apiKeys.provider, provider), eq(apiKeys.status, "active")))
        .orderBy(desc(apiKeys.createdAt))
        .limit(1);
      return row?.id ?? null;
    },
  };
}
