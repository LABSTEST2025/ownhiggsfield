/**
 * Story 8.1 — purge-orphan SQL executed for real (AC2 behavior pin over a
 * real Postgres): scripts/maintenance/purge-orphans.sql's full text runs
 * through a raw pg Pool against SEEDED rows — the jointly-wrong-shape and
 * key-convention-drift failure the source-text pins cannot catch.
 *
 * Gated: runs only when TEST_DATABASE_URL is set (a disposable Postgres with
 * the drizzle schema pushed is fine), e.g.
 *   TEST_DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/nova npx vitest run tests/purge-orphans.integration.test.ts
 * Skipped otherwise (CI unit runs stay deterministic and network/DB-free).
 *
 * The single-account house rule (users_singleton_unique on (1)) forbids a
 * second users row — the seed rides the EXISTING singleton user of the test
 * database (inserted only when none exists yet). Seeded per run (unique ids):
 * a live generation row whose object key `generations/{userId}/{id}/0.png`
 * exists, an orphan key `generations/{userId}/gone-gen/0.png` with NO
 * generation row, and a `references/{userId}/{id}/depart.png` key whose
 * source row is absent (the reuse-by-reference residue). Assert: exactly the
 * orphan row is deleted; the live generation's key and the references key
 * survive.
 */
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

const g = TEST_DATABASE_URL
  ? { pool: new Pool({ connectionString: TEST_DATABASE_URL }) }
  : null;

afterAll(async () => {
  await g?.pool.end();
});


describe.skipIf(!TEST_DATABASE_URL)("purge-orphans SQL (integration, TEST_DATABASE_URL)", () => {
  it(
    "the executed script deletes exactly the orphan row — live + references keys survive",
    async () => {
      const run = "it-purge-" + Date.now();
      const liveGenId = run + "-live";
      const pool = g!.pool;

      // Seed: the singleton user (inserted only if the test DB has none —
      // users_singleton_unique on (1) forbids a second row), then the live
      // generation row, then the three object keys (bytea bytes).
      await pool.query(
        `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
           SELECT 'it-purge-user', 'it-purge-user', 'it-purge-user@it.test', true, now(), now()
           WHERE NOT EXISTS (SELECT 1 FROM users)`,
      );
      const { rows: userRows } = await pool.query(`SELECT id FROM users LIMIT 1`);
      const userId = userRows[0].id;

      await pool.query(
        `INSERT INTO generations (id, user_id, provider, provider_model_id, model_label, kind,
             prompt, params, "references", key_id, status, estimated_cost, priced_at)
           VALUES ($1, $2, 'openrouter', 'openrouter/test-image', 'Test Image', 'image',
             'un chat', '{}'::jsonb, '[]'::jsonb, 'it-key', 'completed', 0, now())`,
        [liveGenId, userId],
      );
      await pool.query(
        `INSERT INTO storage_objects (key, content_type, bytes, size_bytes) VALUES
             ($1, 'image/png', 'live'::bytea, 4),
             ($2, 'image/png', 'orphan'::bytea, 6),
             ($3, 'image/png', 'ref'::bytea, 3)`,
        [
          `generations/${userId}/${liveGenId}/0.png`,
          `generations/${userId}/gone-gen/0.png`,
          `references/${userId}/${liveGenId}/depart.png`,
        ],
      );

      try {
        // The FULL text of the operator script — both statements (AC1 listing
        // + AC2 purge) executed in order, exactly as psql -f runs them.
        const script = readFileSync("scripts/maintenance/purge-orphans.sql", "utf8");
        await pool.query(script);

        const surviving = await pool.query(
          `SELECT key FROM storage_objects WHERE key = ANY($1) ORDER BY key`,
          [[
            `generations/${userId}/${liveGenId}/0.png`,
            `generations/${userId}/gone-gen/0.png`,
            `references/${userId}/${liveGenId}/depart.png`,
          ]],
        );
        expect(surviving.rows.map((r) => r.key)).toEqual([
          `generations/${userId}/${liveGenId}/0.png`,
          `references/${userId}/${liveGenId}/depart.png`,
        ]);
      } finally {
        await pool.query(
          `DELETE FROM storage_objects WHERE key = ANY($1)`,
          [[
            `generations/${userId}/${liveGenId}/0.png`,
            `generations/${userId}/gone-gen/0.png`,
            `references/${userId}/${liveGenId}/depart.png`,
          ]],
        );
        await pool.query(`DELETE FROM generations WHERE id = $1`, [liveGenId]);
      }
    },
  );
});
