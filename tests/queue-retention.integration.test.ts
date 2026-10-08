/**
 * Story 1.3 — pg-boss queue retention + cancellation integration test over the
 * REAL createPgBossQueue adapter and a real Postgres.
 *
 * Gated: runs only when TEST_DATABASE_URL is set (a disposable Postgres with
 * no pg-boss schema yet is fine — pg-boss migrates itself on start), e.g.
 *   TEST_DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/nova npm test -- tests/queue-retention.integration.test.ts
 * Skipped otherwise (CI unit runs stay deterministic and network/DB-free).
 *
 * Covered: (1) a completed key-ingest job is swept from pgboss.job by the
 * retention machinery (5 s maintenance + 1 s deletion — allow ~15 s);
 * (2) cancelKeyJobs(keyId) cancels a queued job for that keyId;
 * (3) Story 1.4: a completed key-balance job's returned outcome is readable
 * via getBalanceJobResult as done with that output, its row is swept by the
 * 30 s retention, and cancelKeyJobs cancels a queued balance job.
 */
import { afterAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

const g = TEST_DATABASE_URL
  ? await (async () => {
      // The queue adapter reads DATABASE_URL via requireEnv — point it at the
      // test database before the adapter module loads.
      process.env.DATABASE_URL = TEST_DATABASE_URL!;
      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      const { createPgBossQueue, KEY_INGEST_QUEUE, KEY_BALANCE_QUEUE } = await import(
        "../src/adapters/queue/pg-boss-queue"
      );
      return { pool, queue: createPgBossQueue(), KEY_INGEST_QUEUE, KEY_BALANCE_QUEUE };
    })()
  : null;

afterAll(async () => {
  await g?.pool.end();
});

const itWhenDb = TEST_DATABASE_URL && g ? it : it.skip;

describe.skipIf(!TEST_DATABASE_URL)("pg-boss key queues (integration, TEST_DATABASE_URL)", () => {
  itWhenDb(
    "completed key-ingest jobs are swept from pgboss.job by retention",
    async () => {
      const keyId = "it-retention-" + Date.now();
      // Placeholder payload: no real key material in the test (house rule).
      await g!.queue.enqueueKeyIngest(keyId, "it-" + "placeholder".repeat(4));

      // Simulate the worker finishing the job (no worker runs in this test):
      // only FINISHED jobs are swept by the deletion_seconds retention.
      await g!.pool.query(
        `UPDATE pgboss.job SET state = 'completed', completed_on = now()
           WHERE name = $1 AND data->>'keyId' = $2`,
        [g!.KEY_INGEST_QUEUE, keyId],
      );

      let stillThere = true;
      // 5 s maintenance + 1 s deletion + sweep scheduling — allow ~15 s.
      for (let waited = 0; waited < 15_000 && stillThere; waited += 500) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const { rows } = await g!.pool.query(
          `SELECT 1 FROM pgboss.job WHERE name = $1 AND data->>'keyId' = $2 AND state <> 'cancelled'`,
          [g!.KEY_INGEST_QUEUE, keyId],
        );
        stillThere = rows.length > 0;
      }
      expect(stillThere).toBe(false);
    },
    30_000,
  );

  itWhenDb(
    "cancelKeyJobs cancels a queued ingest job for the keyId",
    async () => {
      const keyId = "it-cancel-" + Date.now();
      await g!.queue.enqueueKeyIngest(keyId, "it-" + "placeholder".repeat(4));

      // Cancel before any worker can fetch it (none is running in this test).
      await g!.queue.cancelKeyJobs(keyId);

      const { rows } = await g!.pool.query(
        `SELECT state FROM pgboss.job WHERE data->>'keyId' = $1 AND name = $2`,
        [keyId, g!.KEY_INGEST_QUEUE],
      );
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.state).toBe("cancelled");
      }
    },
    15_000,
  );

  itWhenDb(
    "completed key-balance job output is readable via getBalanceJobResult and swept by retention",
    async () => {
      const keyId = "it-balance-" + Date.now();
      const jobId = await g!.queue.enqueueKeyBalance(keyId);
      expect(jobId).toBeTruthy();

      // Simulate the worker finishing the job (batch-1 handler's return value
      // = the job output, per the pg-boss v12 contract under test).
      await g!.pool.query(
        `UPDATE pgboss.job SET state = 'completed', completed_on = now(),
            output = $3::jsonb
          WHERE name = $1 AND data->>'keyId' = $2`,
        [g!.KEY_BALANCE_QUEUE, keyId, JSON.stringify({ kind: "balance", balanceMicroUsd: 12_400_000, unlimited: false, usage: null })],
      );

      await expect(g!.queue.getBalanceJobResult(jobId!)).resolves.toEqual({
        state: "done",
        output: { kind: "balance", balanceMicroUsd: 12_400_000, unlimited: false, usage: null },
      });

      // The result row is swept by the 30 s retention (5 s maintenance) —
      // the balance value never persists past the job's life (AD-10).
      let stillThere = true;
      for (let waited = 0; waited < 45_000 && stillThere; waited += 1_000) {
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        const { rows } = await g!.pool.query(
          `SELECT 1 FROM pgboss.job WHERE name = $1 AND id = $2`,
          [g!.KEY_BALANCE_QUEUE, jobId!],
        );
        stillThere = rows.length > 0;
      }
      expect(stillThere).toBe(false);
    },
    60_000,
  );

  itWhenDb(
    "cancelKeyJobs cancels a queued balance job for the keyId",
    async () => {
      const keyId = "it-balance-cancel-" + Date.now();
      await g!.queue.enqueueKeyBalance(keyId);

      await g!.queue.cancelKeyJobs(keyId);

      const { rows } = await g!.pool.query(
        `SELECT state FROM pgboss.job WHERE data->>'keyId' = $1 AND name = $2`,
        [keyId, g!.KEY_BALANCE_QUEUE],
      );
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row.state).toBe("cancelled");
      }
    },
    15_000,
  );
});
