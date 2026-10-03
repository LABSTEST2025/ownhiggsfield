/**
 * JobsPort implementation over pg-boss (Stories 1.3–1.4) — queue infra stays
 * in this adapter. Four dedicated queues:
 *
 *  - `key-ingest`: the single sanctioned transit of key material
 *    ({ keyId, key }) at entry. No retries (retryLimit: 0). pg-boss v12
 *    replaced `deleteOnComplete` with retention (`deleteAfterSeconds`), where
 *    0 DISABLES deletion — so the closest equivalent (key material never
 *    persists past the job's active life) is the minimum retention: 1 second
 *    after completion. Handlers never throw, so jobs complete and get swept.
 *  - `key-test`: the connect-time test — keyId only, never key material.
 *  - `catalog-sync` (Story 2.2): the daily provider-catalog sync — scheduled
 *    by `boss.schedule` at worker start (03:07 UTC cron) and enqueued once at
 *    boot when the catalog is stale (first-run bootstrap). No payload.
 *  - `key-balance` (Story 1.4): the live-balance read — keyId only. The
 *    handler's returned outcome is stored as the job output (pg-boss v12:
 *    a batch-1 work handler's return value = the job output, manager.js) and
 *    read back through `getJobById`; the completed row is swept after 30 s
 *    (deleteAfterSeconds) — documented infra transit, never a domain record.
 *
 * The pg-boss instance starts lazily on first use so importing this module
 * (build/prerender) never opens a connection.
 */
import { PgBoss, type Job } from "pg-boss";

import { createLogger } from "../../core/observability/logger";
import { requireEnv } from "../../core/shared/env";
import type {
  BalanceJobHandler,
  BalanceJobOutput,
  BalanceJobResult,
  CatalogSyncJobHandler,
  IngestJobHandler,
  JobsPort,
  KeyBalanceMessage,
  KeyIngestMessage,
  KeyTestMessage,
  TestJobHandler,
} from "../../ports/jobs.port";

import { getPool } from "../persistence/db";

export const KEY_INGEST_QUEUE = "key-ingest";
export const KEY_TEST_QUEUE = "key-test";
export const KEY_BALANCE_QUEUE = "key-balance";
export const CATALOG_SYNC_QUEUE = "catalog-sync";

const KEY_JOB_SEND_OPTIONS = {
  retryLimit: 0,
  deleteAfterSeconds: 1,
  // A worker crash leaves the job in `active` — sweep it to failed after
  // 2 min (default 15 min) so the operator is not left pending for long.
  // (The failed row is terminal and deletable in the panel.)
  expireInSeconds: 120,
} as const;

/**
 * Balance job options (Story 1.4): no retries, the completed row keeps its
 * output for 30 s — comfortably longer than the bounded server wait (8 s)
 * plus the next client poll — then the retention sweep deletes it. The job
 * output transits pgboss.job.output only; no domain table holds a balance.
 */
const KEY_BALANCE_SEND_OPTIONS = {
  retryLimit: 0,
  deleteAfterSeconds: 30,
  expireInSeconds: 120,
} as const;

/**
 * Catalog sync (Story 2.2): no retries (the handler itself never throws and a
 * failed provider keeps its previous catalog — retrying immediately would
 * just re-hit the same outage), short retention after completion, and a
 * longer expiry than the key jobs (two provider fetches with 10 s network
 * timeouts must not expire mid-run).
 */
const CATALOG_SYNC_SEND_OPTIONS = {
  retryLimit: 0,
  deleteAfterSeconds: 1,
  expireInSeconds: 600,
  // A cron occurrence and a boot-bootstrap enqueue must never run as two
  // concurrent syncs — interleaved replaces could deactivate each other's
  // just-upserted rows. One sync at a time (pg-boss singletonKey).
  singletonKey: "catalog-sync",
} as const;

/** Daily cron — 03:07 UTC (off midnight, low EU-traffic hour; decision recorded). */
const CATALOG_SYNC_CRON = "7 3 * * *";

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
    for (const [queue, options] of [
      [KEY_INGEST_QUEUE, KEY_JOB_SEND_OPTIONS],
      [KEY_TEST_QUEUE, KEY_JOB_SEND_OPTIONS],
      [KEY_BALANCE_QUEUE, KEY_BALANCE_SEND_OPTIONS],
      [CATALOG_SYNC_QUEUE, CATALOG_SYNC_SEND_OPTIONS],
    ] as const) {
      await boss.createQueue(queue, { ...options });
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

    async enqueueKeyBalance(keyId: string): Promise<string | null> {
      const boss = await getBoss();
      return boss.send(KEY_BALANCE_QUEUE, { keyId }, { ...KEY_BALANCE_SEND_OPTIONS });
    },

    async enqueueCatalogSync(): Promise<void> {
      const boss = await getBoss();
      await boss.send(CATALOG_SYNC_QUEUE, null, { ...CATALOG_SYNC_SEND_OPTIONS });
    },

    /**
     * Maps the pg-boss job row onto the closed BalanceJobResult vocabulary:
     * created/retry/active → pending; completed → done(output) when the output
     * really is the closed vocabulary, lost otherwise (a malformed output must
     * degrade to the retryable unavailable path, never throw in core);
     * cancelled/failed/a swept row → lost (the bounded poll then reports a
     * retryable unavailable state).
     */
    async getBalanceJobResult(jobId: string): Promise<BalanceJobResult> {
      const boss = await getBoss();
      const job = await boss.getJobById<Record<string, unknown>>(KEY_BALANCE_QUEUE, jobId);
      if (!job || job.state === "cancelled" || job.state === "failed") {
        return { state: "lost" };
      }
      if (job.state === "completed") {
        return isBalanceJobOutput(job.output)
          ? { state: "done", output: job.output }
          : { state: "lost" };
      }
      return { state: "pending" };
    },

    /**
     * Cancel in-flight ingest/test/balance jobs for a keyId (deletion path).
     * pg-boss cancel is id-based; live job ids for the key are found by querying the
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
 * Runtime shape guard for the job output (the closed vocabulary closed by
 * validation, not by cast): a completed job whose output is not the exact
 * BalanceJobOutput shape degrades to `lost` — the bounded poll then reports
 * the retryable unavailable state instead of throwing in core.
 */
function isBalanceJobOutput(value: unknown): value is BalanceJobOutput {
  if (typeof value !== "object" || value === null) return false;
  const kind = (value as { kind?: unknown }).kind;
  if (kind === "balance") {
    const micros = (value as { balanceMicroUsd?: unknown }).balanceMicroUsd;
    return micros === null || (typeof micros === "number" && Number.isInteger(micros));
  }
  if (kind === "error") {
    return typeof (value as { code?: unknown }).code === "string";
  }
  return kind === "deleted";
}

/**
 * Worker side: starts the pg-boss workers and registers the ingest/test/balance
 * handlers. Called only from the worker composition root.
 */
export async function startKeyJobsWorker(handlers: {
  ingest: IngestJobHandler;
  test: TestJobHandler;
  balance: BalanceJobHandler;
  catalogSync: CatalogSyncJobHandler;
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

  // The balance handler RETURNS its outcome: with batchSize 1 pg-boss v12
  // stores the return value as the job's output (manager.js:306-308), which
  // the web then reads back via getBalanceJobResult until the 30 s sweep.
  await boss.work<Record<string, unknown>>(KEY_BALANCE_QUEUE, { batchSize: 1 }, async (jobs: Job<Record<string, unknown>>[]) => {
    const batch: KeyBalanceMessage[] = jobs.map((job: Job<Record<string, unknown>>) => ({
      jobId: job.id,
      payload: job.data as { keyId: string },
    }));
    return handlers.balance(batch);
  });

  // Catalog sync (Story 2.2): payload-less batch-1 work + the daily cron
  // schedule (first pg-boss cron use — scheduling stays in the queue adapter).
  await boss.work<Record<string, unknown>>(CATALOG_SYNC_QUEUE, { batchSize: 1 }, async (jobs: Job<Record<string, unknown>>[]) => {
    const batch = jobs.map((job: Job<Record<string, unknown>>) => ({ jobId: job.id }));
    await handlers.catalogSync(batch);
  });
  // The daily cron is pinned to UTC — otherwise "03:07" silently drifts with
  // the host timezone (pg-boss v12 ScheduleOptions.tz).
  await boss.schedule(CATALOG_SYNC_QUEUE, CATALOG_SYNC_CRON, null, {
    ...CATALOG_SYNC_SEND_OPTIONS,
    tz: "UTC",
  });

  return {
    stop: async () => {
      await boss.stop({ close: true, graceful: false });
    },
  };
}
