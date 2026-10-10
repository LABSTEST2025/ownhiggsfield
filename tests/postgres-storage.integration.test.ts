/**
 * Story 8.2 — PostgresStorage adapter integration over a REAL Postgres
 * (TEST_DATABASE_URL-gated, queue-retention/generations-launch idiom):
 * the put/get/delete surface of src/adapters/storage/postgres.ts executed
 * against the real `storage_objects` table through the real drizzle db —
 * the round-trip, idempotent-upsert, unknown-key-null and effective-delete
 * behaviors the epic's AC1 pins.
 *
 * Run explicitly (disposable DB with the drizzle schema applied, e.g.
 * `npm run db:push` against TEST_DATABASE_URL):
 *   TEST_DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/nova npx vitest run tests/postgres-storage.integration.test.ts
 * Skipped otherwise (CI unit runs stay deterministic and network/DB-free).
 *
 * Keys are test-scoped (`tests/postgres-storage/{run}/…` — never the real
 * `generations/%` or `references/%` shapes) and cleaned up in a finally, so
 * the run leaves zero rows behind.
 */
import { afterAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

// The adapter reads DATABASE_URL via the drizzle db singleton's requireEnv —
// point everything at the test database BEFORE the adapter modules load.
const g = TEST_DATABASE_URL
  ? await (async () => {
      process.env.DATABASE_URL = TEST_DATABASE_URL!;
      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      const { createPostgresStorage } = await import("../src/adapters/storage/postgres");
      return { pool, storage: createPostgresStorage() };
    })()
  : null;

afterAll(async () => {
  await g?.pool.end();
  // The drizzle db singleton shares the connection string — close its pool
  // too so the worker exits without a leaked handle.
  if (TEST_DATABASE_URL) {
    const { getPool } = await import("../src/adapters/persistence/db");
    await getPool().end();
  }
});

describe.skipIf(!TEST_DATABASE_URL)("PostgresStorage adapter (integration, TEST_DATABASE_URL)", () => {
  it("put/get round-trip: the stored bytes and content type come back identical", async () => {
    const { storage } = g!;
    const key = `tests/postgres-storage/${Date.now()}/round-trip.png`;
    const body = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    try {
      const put = await storage.put(key, body, "image/png");
      expect(put).toEqual({ bytes: body.byteLength });

      const object = await storage.get(key);
      expect(object).not.toBeNull();
      expect(object!.contentType).toBe("image/png");
      expect(Buffer.from(object!.bytes).equals(Buffer.from(body))).toBe(true);
    } finally {
      await storage.deleteObject(key);
    }
  });

  it("upsert is idempotent: two puts on the same key land ONE row, last write wins", async () => {
    const { storage, pool } = g!;
    const key = `tests/postgres-storage/${Date.now()}/upsert.bin`;
    const first = new Uint8Array([1, 2, 3]);
    const second = new Uint8Array([9, 9, 9, 9]);
    try {
      await storage.put(key, first, "application/octet-stream");
      await storage.put(key, second, "image/webp");

      const object = await storage.get(key);
      expect(object!.contentType).toBe("image/webp");
      expect(Buffer.from(object!.bytes).equals(Buffer.from(second))).toBe(true);

      const { rows } = await pool.query(`SELECT count(*)::int AS n FROM storage_objects WHERE key = $1`, [key]);
      expect(rows[0].n).toBe(1);
    } finally {
      await storage.deleteObject(key);
    }
  });

  it("get on an unknown key resolves null (existence not leaked)", async () => {
    const { storage } = g!;
    expect(await storage.get(`tests/postgres-storage/unknown-${Date.now()}/missing.png`)).toBeNull();
  });

  it("deleteObject is effective: get resolves null afterwards; deleting an unknown key still resolves", async () => {
    const { storage } = g!;
    const key = `tests/postgres-storage/${Date.now()}/deleted.txt`;
    await storage.put(key, new Uint8Array([65]), "text/plain");
    try {
      expect(await storage.get(key)).not.toBeNull();

      await storage.deleteObject(key);
      expect(await storage.get(key)).toBeNull();

      // Idempotent surface: removing an already-absent key is a no-op resolve.
      await expect(storage.deleteObject(key)).resolves.toBeUndefined();
    } finally {
      await storage.deleteObject(key);
    }
  });
});