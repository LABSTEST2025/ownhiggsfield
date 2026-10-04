/**
 * Story 2.5 — launch atomicity THROUGH the production path over a real
 * Postgres (TEST_DATABASE_URL-gated, queue-retention idiom):
 *  - a committed launch leaves exactly ONE queued row AND its pgboss.job row
 *    (same transaction, `sendGenerationJobInTransaction` with fromDrizzle);
 *  - a forced failure INSIDE store.launch leaves NEITHER the row NOR the
 *    pgboss.job row (the transaction rolls back as a unit);
 *  - the guarded transition derives from the core machine: queued → completed
 *    is structurally impossible through `transition`;
 *  - the stuck-queued crash-recovery sweep lands a stale queued row `failed`
 *    THROUGH the real guarded adapter (queued → failed is part of the machine
 *    — the pass-2 review: a submit failure on a queued row must not no-op).
 *
 * Run explicitly (disposable DB with the drizzle schema applied, e.g.
 * `npm run db:push` against TEST_DATABASE_URL):
 *   TEST_DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/nova npm test -- tests/generations-launch.integration.test.ts
 * Skipped otherwise (CI unit runs stay deterministic and network/DB-free).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

// The forced-failure proof mocks ONLY the send helper (importOriginal idiom):
// by default it passes through to the real transactional send; the forced
// test flips it to throwing INSIDE store.launch's transaction.
const sendBehavior = vi.hoisted(() => ({ fail: false }));

vi.mock("../src/adapters/queue/pg-boss-queue", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../src/adapters/queue/pg-boss-queue")
  >();
  return {
    ...actual,
    sendGenerationJobInTransaction: async (
      ...args: Parameters<typeof actual.sendGenerationJobInTransaction>
    ) => {
      if (sendBehavior.fail) {
        throw new Error("forced failure inside the transaction");
      }
      return actual.sendGenerationJobInTransaction(...args);
    },
  };
});

const g = TEST_DATABASE_URL
  ? await (async () => {
      // The adapters read DATABASE_URL via requireEnv — point everything at
      // the test database before the modules load.
      process.env.DATABASE_URL = TEST_DATABASE_URL!;
      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      const { createDrizzleGenerations } = await import("../src/adapters/persistence/generations");
      return { pool, store: createDrizzleGenerations() };
    })()
  : null;

// The sweep consumes the core registries: the real generations store above +
// a jobs port stub whose job-state read drives the terminal/absent branch.
if (g) {
  const { registerGenerations } = await import("../src/core/jobs/registry");
  const { registerJobs } = await import("../src/core/jobs/registry");
  registerGenerations(g.store);
  registerJobs({
    enqueueKeyIngest: async () => {},
    enqueueKeyTest: async () => {},
    enqueueKeyBalance: async () => null,
    getBalanceJobResult: async () => ({ state: "lost" }) as never,
    cancelKeyJobs: async () => {},
    enqueueCatalogSync: async () => {},
    enqueueGenerationCancel: async () => {},
    cancelGenerationJobs: async () => {},
    getGenerationJobState: async () => "terminal" as const,
  });
}

afterAll(async () => {
  await g?.pool.end();
});

const itWhenDb = TEST_DATABASE_URL && g ? it : it.skip;

const COMMAND = {
  id: "it-gen-" + Date.now() + "-happy",
  userId: "it-user-1",
  provider: "openrouter",
  providerModelId: "openrouter/test-image",
  modelLabel: "Test Image",
  kind: "image" as const,
  prompt: "un chat",
  params: { ratio: "1:1" },
  references: [],
  keyId: "it-key-1",
  estimatedCost: 5_000_000 as import("../src/core/shared/micro-usd").MicroUsdInt,
  pricedAt: new Date(),
};

beforeAll(async () => {
  // Seed the owner row — generations.user_id references users (cascade).
  await g!.pool.query(
    `INSERT INTO users (id, name, email, email_verified, created_at, updated_at)
     VALUES ($1, 'IT', 'it@example.fr', true, now(), now())
     ON CONFLICT (id) DO NOTHING`,
    [COMMAND.userId],
  );
});

async function countRows(id: string): Promise<{ generations: number; jobs: number }> {
  const generations = await g!.pool.query(`SELECT COUNT(*)::int AS n FROM generations WHERE id = $1`, [id]);
  const jobs = await g!.pool.query(
    `SELECT COUNT(*)::int AS n FROM pgboss.job WHERE data->>'generationId' = $1`,
    [id],
  );
  return { generations: generations.rows[0]!.n, jobs: jobs.rows[0]!.n };
}

describe.skipIf(!TEST_DATABASE_URL)("generations launch atomicity (integration, TEST_DATABASE_URL)", () => {
  itWhenDb(
    "a committed launch leaves exactly one queued row AND its pg-boss job (same transaction)",
    async () => {
      const { id } = await g!.store.launch(COMMAND);
      const counts = await countRows(id);
      expect(counts).toEqual({ generations: 1, jobs: 1 });

      const row = await g!.pool.query(`SELECT status, estimated_cost, billed FROM generations WHERE id = $1`, [id]);
      // Story 2.7: the determination opens PENDING (billed null) — no money
      // verdict exists on a queued row.
      expect(row.rows[0]).toMatchObject({ status: "queued", billed: null });

      const job = await g!.pool.query(
        `SELECT name, state, data FROM pgboss.job WHERE data->>'generationId' = $1`,
        [id],
      );
      expect(job.rows[0]).toMatchObject({ name: "generation", state: "created" });
      // Payload = {generationId, keyId} ONLY — never key material.
      expect(Object.keys(job.rows[0]!.data).sort()).toEqual(["generationId", "keyId"]);

      await g!.pool.query(`DELETE FROM generations WHERE id = $1`, [id]);
    },
    30_000,
  );

  itWhenDb(
    "a forced failure inside store.launch leaves NEITHER the row NOR the pgboss.job row",
    async () => {
      const id = "it-gen-" + Date.now() + "-forced";
      sendBehavior.fail = true;
      try {
        await expect(g!.store.launch({ ...COMMAND, id })).rejects.toThrow(
          "forced failure inside the transaction",
        );
      } finally {
        sendBehavior.fail = false;
      }

      const counts = await countRows(id);
      expect(counts).toEqual({ generations: 0, jobs: 0 });
    },
    30_000,
  );

  itWhenDb(
    "the guarded transition derives from the core machine — queued → completed is impossible",
    async () => {
      const id = "it-gen-" + Date.now() + "-guard";
      await g!.store.launch({ ...COMMAND, id });
      try {
        // Direct attempt to skip the machine: succeeded on a queued row.
        await g!.store.transition(id, {
          kind: "succeeded",
          outputs: [{ key: "k", contentType: "image/png", bytes: 1 }],
          usage: null,
        });
        const row = await g!.pool.query(`SELECT status FROM generations WHERE id = $1`, [id]);
        expect(row.rows[0]!.status).toBe("queued");

        // The legal path still works: queued → running → completed.
        await g!.store.transition(id, { kind: "running", providerTaskId: "task-it" });
        await g!.store.transition(id, { kind: "succeeded", outputs: [], usage: null });
        const done = await g!.pool.query(`SELECT status FROM generations WHERE id = $1`, [id]);
        expect(done.rows[0]!.status).toBe("completed");
      } finally {
        await g!.pool.query(`DELETE FROM generations WHERE id = $1`, [id]);
      }
    },
    30_000,
  );

  itWhenDb(
    "the stuck-queued sweep lands the row failed THROUGH the real guarded adapter",
    async () => {
      const { sweepStaleGenerations } = await import("../src/core/jobs/generation");
      const id = "it-gen-" + Date.now() + "-sweep";
      // A queued row untouched for 2 h (past the 45 min threshold), its pg-boss
      // job read as terminal by the stubbed jobs port.
      await g!.pool.query(
        `INSERT INTO generations
           (id, user_id, provider, provider_model_id, model_label, kind, prompt,
            params, \"references\", key_id, status, billed, stale, estimated_cost,
            priced_at, created_at, updated_at)
         VALUES ($1, $2, 'openrouter', 'openrouter/test-image', 'Test Image', 'image',
                 'un chat', '{}', '[]'::jsonb, 'it-key-1', 'queued', false, false,
                 5000000, now(), now() - interval '2 hours', now() - interval '2 hours')`,
        [id, COMMAND.userId],
      );

      await sweepStaleGenerations(new Date());

      const row = await g!.pool.query(
        `SELECT status, stale, cost_source, billed, error_message FROM generations WHERE id = $1`,
        [id],
      );
      // Story 2.7: the sweep no longer stamps `estimated` prematurely — the
      // failed-with-null-usage event leaves the determination PENDING (billed
      // null); the reconciliation leg resolves it (estimated on the first tick
      // for capability-missing providers).
      expect(row.rows[0]).toMatchObject({
        status: "failed",
        stale: true,
        cost_source: null,
        billed: null,
      });
      await g!.pool.query(`DELETE FROM generations WHERE id = $1`, [id]);
    },
    30_000,
  );

  itWhenDb(
    "Story 2.7 reconciliation: pending listing + guarded reconcile writes through the money mapping",
    async () => {
      const { microUsd } = await import("../src/core/shared/micro-usd");
      const id = "it-gen-" + Date.now() + "-recon";
      // A failed row whose determination is still open (billed null).
      await g!.pool.query(
        `INSERT INTO generations
           (id, user_id, provider, provider_model_id, model_label, kind, prompt,
            params, "references", key_id, provider_task_id, status, billed, stale,
            estimated_cost, priced_at, error_code, error_message,
            created_at, completed_at, updated_at)
         VALUES ($1, $2, 'wavespeed', 'wavespeed-ai/z-image/turbo', 'Z-Image', 'image',
                 'un chat', '{}', '[]'::jsonb, 'it-key-1', 'task-it-recon', 'failed',
                 null, false, 5000000, now() - interval '1 hour', 'provider_error',
                 'Le fournisseur est momentanément indisponible.',
                 now() - interval '1 hour', now() - interval '30 minutes', now() - interval '30 minutes')`,
        [id, COMMAND.userId],
      );
      try {
        // The pending listing sees exactly this open-determination terminal row.
        const pending = await g!.store.listPendingReconciliation(50);
        const mine = pending.filter((candidate) => candidate.id === id);
        expect(mine).toHaveLength(1);
        expect(mine[0]).toMatchObject({ status: "failed", billed: null, providerTaskId: "task-it-recon" });

        // A real figure resolves through the money mapping: billed true + provider.
        const written = await g!.store.reconcileGenerationCost(id, {
          costMicroUsd: microUsd(21_500),
          rawCostUsd: 0.0215,
          isByok: null,
        });
        expect(written).toBe(true);
        const resolved = await g!.pool.query(
          `SELECT billed, cost_source, real_cost, error_message, status FROM generations WHERE id = $1`,
          [id],
        );
        expect(resolved.rows[0]).toMatchObject({
          billed: true,
          cost_source: "provider",
          real_cost: "21500", // bigint reads back as a string through pg
          error_message: "Le fournisseur est momentanément indisponible.", // untouched
          status: "failed", // stays terminal
        });

        // THE guard: an already-determined row is never rewritten.
        const second = await g!.store.reconcileGenerationCost(id, {
          costMicroUsd: microUsd(99_000),
          rawCostUsd: 0.099,
          isByok: null,
        });
        expect(second).toBe(false);
        const unchanged = await g!.pool.query(`SELECT real_cost FROM generations WHERE id = $1`, [id]);
        expect(Number(unchanged.rows[0]!.real_cost)).toBe(21_500);
      } finally {
        await g!.pool.query(`DELETE FROM generations WHERE id = $1`, [id]);
      }
    },
    30_000,
  );

  itWhenDb(
    "Story 2.7 reconciliation: null usage resolves estimated + unbilled on a pending row",
    async () => {
      const id = "it-gen-" + Date.now() + "-recon-est";
      await g!.pool.query(
        `INSERT INTO generations
           (id, user_id, provider, provider_model_id, model_label, kind, prompt,
            params, "references", key_id, provider_task_id, status, billed, stale,
            estimated_cost, priced_at, created_at, completed_at, updated_at)
         VALUES ($1, $2, 'openrouter', 'openrouter/test-image', 'Test Image', 'image',
                 'un chat', '{}', '[]'::jsonb, 'it-key-1', 'task-it-est', 'failed',
                 null, false, 5000000, now() - interval '1 hour',
                 now() - interval '1 hour', now() - interval '30 minutes', now() - interval '30 minutes')`,
        [id, COMMAND.userId],
      );
      try {
        const written = await g!.store.reconcileGenerationCost(id, null);
        expect(written).toBe(true);
        const row = await g!.pool.query(
          `SELECT billed, cost_source, real_cost FROM generations WHERE id = $1`,
          [id],
        );
        expect(row.rows[0]).toMatchObject({ billed: false, cost_source: "estimated", real_cost: null });
      } finally {
        await g!.pool.query(`DELETE FROM generations WHERE id = $1`, [id]);
      }
    },
    30_000,
  );
});
