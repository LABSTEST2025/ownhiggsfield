/**
 * JobsPort implementation over pg-boss (Story 1.3) — queue infra stays in this
 * adapter. Two dedicated queues:
 *
 *  - `key-ingest`: the single sanctioned transit of key material
 *    ({ keyId, key }) at entry. No retries (retryLimit: 0). pg-boss v12
 *    replaced `deleteOnComplete` with retention (`deleteAfterSeconds`), where
 *    0 DISABLES deletion — so the closest equivalent (key material never
 *    persists past the job's active life) is the minimum retention: 1 second
 *    after completion. Handlers never throw, so jobs complete and get swept.
 *  - `key-test`: the connect-time test — keyId only, never key material.
 *
 * The pg-boss instance starts lazily on first use so importing this module
 * (build/prerender) never opens a connection.
 */
import { PgBoss, type Job } from "pg-boss";

import { createLogger } from "../../core/observability/logger";
import { requireEnv } from "../../core/shared/env";
import type {
  IngestJobHandler,
  JobsPort,
  KeyIngestMessage,
  KeyTestMessage,
  TestJobHandler,
} from "../../ports/jobs.port";

import { getPool } from "../persistence/db";

export const KEY_INGEST_QUEUE = "key-ingest";
export const KEY_TEST_QUEUE = "key-test";

const KEY_JOB_SEND_OPTIONS = {
  retryLimit: 0,
  deleteAfterSeconds: 1,
  // A worker crash leaves the job in `active` — sweep it to failed after
  // 2 min (default 15 min) so the operator is not left pending for long.
  // (The failed row is terminal and deletable in the panel.)
  expireInSeconds: 120,
} as const;

const globalScope = globalThis as { __nova_pgBoss__?: Promise<PgBoss> };

async function getBoss(): Promise<PgBoss> {
  if (globalScope.__nova_pgBoss__) return globalScope.__nova_pgBoss__;
  const started = (async () => {
    const boss = new PgBoss({
      connectionString: requireEnv("DATABASE_URL"),
      // v12 runs retention deletion on the supervise pass (default 60 s, and
      // maintenance defaults to hours) — both would let completed key-ingest
      // payloads (key material) linger in pgboss.job. Sweep every 5 s so
      // material never persists past the job's active life.
      maintenanceIntervalSeconds: 5,
      superviseIntervalSeconds: 5,
    });
    await boss.start();
    // pg-boss v12 queues are explicit (send() throws on an unknown queue);
    // create idempotently (ON CONFLICT DO NOTHING) so the web and worker
    // processes can race. The queue defaults mirror the per-job options:
    // no retries, minimal retention after completion (0 would DISABLE deletion).
    for (const queue of [KEY_INGEST_QUEUE, KEY_TEST_QUEUE]) {
      await boss.createQueue(queue, { ...KEY_JOB_SEND_OPTIONS });
    }
    return boss;
  })();
  // A transient DB outage rejects the memoized promise — reset the cache on
  // rejection so the next call retries the connection instead of rejecting
  // forever.
  globalScope.__nova_pgBoss__ = started.catch((error) => {
    globalScope.__nova_pgBoss__ = undefined;
    throw error;
  });
  return globalScope.__nova_pgBoss__;
}

export function createPgBossQueue(): JobsPort {
  return {
    async enqueueKeyIngest(keyId: string, key: string): Promise<void> {
      const boss = await getBoss();
      await boss.send(KEY_INGEST_QUEUE, { keyId, key }, { ...KEY_JOB_SEND_OPTIONS });
    },

    async enqueueKeyTest(keyId: string): Promise<void> {
      const boss = await getBoss();
      await boss.send(KEY_TEST_QUEUE, { keyId }, { ...KEY_JOB_SEND_OPTIONS });
    },

    /**
     * Cancel in-flight ingest/test jobs for a keyId (deletion path). pg-boss
     * cancel is id-based; live job ids for the key are found by querying the
     * pg-boss job table on the shared pool. Best-effort: a job already
     * mid-handler completes but the handlers re-check row existence and abort
     * — a deleted key is never resurrected.
     */
    async cancelKeyJobs(keyId: string): Promise<void> {
      const boss = await getBoss();
      const log = createLogger({ service: "nova-web", bindings: { domain: "keys" } });
      const result = await getPool().query<{ id: string; name: string }>(
        `SELECT name, id FROM pgboss.job
          WHERE data->>'keyId' = $1
            AND state IN ('created', 'retry', 'active')`,
        [keyId],
      );
      for (const row of result.rows) {
        try {
          await boss.cancel(row.name, row.id);
        } catch (error) {
          // A job that already completed between query and cancel is fine.
          log.warn("Key job cancel was rejected (already finished?)", { keyId, jobId: row.id, error });
        }
      }
    },
  };
}

/**
 * Worker side: starts the pg-boss workers and registers the ingest/test
 * handlers. Called only from the worker composition root.
 */
export async function startKeyJobsWorker(handlers: {
  ingest: IngestJobHandler;
  test: TestJobHandler;
}): Promise<{ stop: () => Promise<void> }> {
  const boss = await getBoss();

  await boss.work<Record<string, unknown>>(KEY_INGEST_QUEUE, { batchSize: 1 }, async (jobs: Job<Record<string, unknown>>[]) => {
    const batch: KeyIngestMessage[] = jobs.map((job: Job<Record<string, unknown>>) => ({
      jobId: job.id,
      payload: job.data as { keyId: string; key: string },
    }));
    await handlers.ingest(batch);
  });

  await boss.work<Record<string, unknown>>(KEY_TEST_QUEUE, { batchSize: 1 }, async (jobs: Job<Record<string, unknown>>[]) => {
    const batch: KeyTestMessage[] = jobs.map((job: Job<Record<string, unknown>>) => ({
      jobId: job.id,
      payload: job.data as { keyId: string },
    }));
    await handlers.test(batch);
  });

  return {
    stop: async () => {
      await boss.stop({ close: true, graceful: false });
    },
  };
}
