/**
 * Story 1.4 — pg-boss queue adapter for the key-balance queue, over a mocked
 * PgBoss (deterministic, no DB): queue creation with the balance retention
 * options, send/getJobById mapping onto the closed BalanceJobResult shape,
 * and the work registration that RETURNS the handler outcome (pg-boss v12
 * stores a batch-1 handler's return value as the job output).
 */
import { afterAll, describe, expect, it, vi } from "vitest";

const bossMocks = vi.hoisted(() => ({
  start: vi.fn(async () => {}),
  createQueue: vi.fn(async (_name?: string, _options?: object) => {}),
  send: vi.fn(async (_name?: string, _data?: object | null, _options?: object | null) => "job-balance-1"),
  getJobById: vi.fn(async (..._args: unknown[]): Promise<unknown> => null),
  work: vi.fn(async (_name?: string, _opts?: object, _handler?: unknown) => {}),
  stop: vi.fn(async () => {}),
  schedule: vi.fn(async (_name?: string, _cron?: string, _data?: unknown, _options?: object) => {}),
}));

vi.mock("pg-boss", () => ({
  PgBoss: class {
    start = bossMocks.start;
    createQueue = bossMocks.createQueue;
    send = bossMocks.send;
    getJobById = bossMocks.getJobById;
    work = bossMocks.work;
    stop = bossMocks.stop;
    schedule = bossMocks.schedule;
  },
}));

// The adapter module graph reads DATABASE_URL at import time (pg Pool config);
// a placeholder URL is fine — no connection is ever opened here. House env
// hygiene: save the original and restore it after the suite.
const ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;
process.env.DATABASE_URL = ORIGINAL_DATABASE_URL ?? "postgres://test:test@localhost:5432/test";
afterAll(() => {
  process.env.DATABASE_URL = ORIGINAL_DATABASE_URL;
});

const { createPgBossQueue, startKeyJobsWorker, KEY_BALANCE_QUEUE } = await import(
  "../src/adapters/queue/pg-boss-queue"
);

describe("key-balance queue adapter (Story 1.4)", () => {
  it("creates the key-balance queue with no retries and a 30 s result retention", async () => {
    const queue = createPgBossQueue();
    // First use lazily starts pg-boss and creates the queues.
    await queue.enqueueKeyBalance("key-1");
    expect(bossMocks.createQueue).toHaveBeenCalled();

    const balanceCreate = bossMocks.createQueue.mock.calls.find(
      (call) => call[0] === KEY_BALANCE_QUEUE,
    );
    expect(balanceCreate).toBeTruthy();
    expect(balanceCreate![1]).toEqual({
      retryLimit: 0,
      deleteAfterSeconds: 30,
      expireInSeconds: 120,
    });
  });

  it("enqueueKeyBalance sends keyId only and resolves with the job id", async () => {
    const queue = createPgBossQueue();

    await expect(queue.enqueueKeyBalance("key-1")).resolves.toBe("job-balance-1");

    const [name, data, options] = bossMocks.send.mock.calls.at(-1)!;
    expect(name).toBe(KEY_BALANCE_QUEUE);
    expect(data).toEqual({ keyId: "key-1" });
    expect(options).toMatchObject({ retryLimit: 0, deleteAfterSeconds: 30 });
    expect(JSON.stringify(data)).not.toContain("sk-");
  });

  it.each([
    { state: "created" as const, expected: { state: "pending" } },
    { state: "retry" as const, expected: { state: "pending" } },
    { state: "active" as const, expected: { state: "pending" } },
  ])("maps a non-terminal job state $state to pending", async ({ state, expected }) => {
    bossMocks.getJobById.mockResolvedValue({ id: "job-1", state, output: {} });
    const queue = createPgBossQueue();

    await expect(queue.getBalanceJobResult("job-1")).resolves.toEqual(expected);
  });

  it("maps a completed job to done with its output", async () => {
    const output = { kind: "balance", balanceMicroUsd: 12_400_000, unlimited: false, usage: null };
    bossMocks.getJobById.mockResolvedValue({ id: "job-1", state: "completed", output });
    const queue = createPgBossQueue();

    await expect(queue.getBalanceJobResult("job-1")).resolves.toEqual({ state: "done", output });
    expect(bossMocks.getJobById).toHaveBeenCalledWith(KEY_BALANCE_QUEUE, "job-1");
  });

  it("maps a completed unlimited job (Story 6.1) to done with its output — flag + counters ride pgboss.job.output", async () => {
    const output = {
      kind: "balance",
      balanceMicroUsd: null,
      unlimited: true,
      usage: { allTime: 2_500_000, daily: 800_000, weekly: 1_900_000, monthly: 2_500_000 },
    };
    bossMocks.getJobById.mockResolvedValue({ id: "job-1", state: "completed", output });
    const queue = createPgBossQueue();

    await expect(queue.getBalanceJobResult("job-1")).resolves.toEqual({ state: "done", output });
    expect(bossMocks.getJobById).toHaveBeenCalledWith(KEY_BALANCE_QUEUE, "job-1");
  });

  it.each([{ state: "cancelled" as const }, { state: "failed" as const }])(
    "maps a terminal $state job to lost",
    async ({ state }) => {
      bossMocks.getJobById.mockResolvedValue({ id: "job-1", state, output: {} });
      const queue = createPgBossQueue();

      await expect(queue.getBalanceJobResult("job-1")).resolves.toEqual({ state: "lost" });
    },
  );

  it("maps a swept row (getJobById → null) to lost", async () => {
    bossMocks.getJobById.mockResolvedValue(null);
    const queue = createPgBossQueue();

    await expect(queue.getBalanceJobResult("gone")).resolves.toEqual({ state: "lost" });
  });

  it.each([
    { label: "undefined output", output: undefined },
    { label: "null output", output: null },
    { label: "unknown kind", output: { kind: "surprise" } },
    { label: "non-integer micros", output: { kind: "balance", balanceMicroUsd: 12.5, unlimited: false, usage: null } },
    { label: "error without a code", output: { kind: "error" } },
    // Story 6.1: the unlimited flag is REQUIRED on the closed output — a
    // pre-6.1 output (flag absent) degrades to lost (retryable), never a
    // silent re-collapse of an uncapped key into "no balance exposed".
    { label: "missing unlimited flag", output: { kind: "balance", balanceMicroUsd: null, usage: null } },
    { label: "non-boolean unlimited", output: { kind: "balance", balanceMicroUsd: null, unlimited: "yes", usage: null } },
    { label: "usage without all fields", output: { kind: "balance", balanceMicroUsd: 1, unlimited: false, usage: { allTime: 1, daily: null } } },
    { label: "non-integer counter", output: { kind: "balance", balanceMicroUsd: 1, unlimited: false, usage: { allTime: 1.5, daily: null, weekly: null, monthly: null } } },
  ])("maps a completed job with a malformed output ($label) to lost", async ({ output }) => {
    bossMocks.getJobById.mockResolvedValue({ id: "job-1", state: "completed", output });
    const queue = createPgBossQueue();

    await expect(queue.getBalanceJobResult("job-1")).resolves.toEqual({ state: "lost" });
  });

  it("registers the balance work handler with batchSize 1 and RETURNS its outcome", async () => {
    const handler = vi.fn(async () => ({ kind: "balance", balanceMicroUsd: null, unlimited: false, usage: null }) as const);
    await startKeyJobsWorker({
      ingest: vi.fn(async () => {}),
      test: vi.fn(async () => {}),
      balance: handler,
      catalogSync: vi.fn(async () => {}),
    });

    const balanceWork = bossMocks.work.mock.calls.find((call) => call[0] === KEY_BALANCE_QUEUE);
    expect(balanceWork).toBeTruthy();
    expect(balanceWork![1]).toEqual({ batchSize: 1 });

    const workHandler = balanceWork![2] as (jobs: { id: string; data: object }[]) => Promise<unknown>;
    await expect(workHandler([{ id: "job-1", data: { keyId: "key-1" } }])).resolves.toEqual({
      kind: "balance",
      balanceMicroUsd: null,
      unlimited: false,
      usage: null,
    });
    expect(handler).toHaveBeenCalledWith([{ jobId: "job-1", payload: { keyId: "key-1" } }]);
  });

  it("pins the catalog-sync queue: daily 03:07 UTC cron + singleton, immediate enqueue (Story 2.2)", async () => {
    await startKeyJobsWorker({
      ingest: vi.fn(async () => {}),
      test: vi.fn(async () => {}),
      balance: vi.fn(async () => ({ kind: "deleted" }) as const),
      catalogSync: vi.fn(async () => {}),
    });

    // The daily schedule: queue name, cron string, UTC-pinned, one at a time.
    const scheduleCall = bossMocks.schedule.mock.calls.at(-1);
    expect(scheduleCall![0]).toBe("catalog-sync");
    expect(scheduleCall![1]).toBe("7 3 * * *");
    expect(scheduleCall![3]).toMatchObject({ tz: "UTC", singletonKey: "catalog-sync" });

    // The boot bootstrap goes through the same queue with the same singleton.
    const queue = createPgBossQueue();
    await queue.enqueueCatalogSync();
    const [name, data, options] = bossMocks.send.mock.calls.at(-1)!;
    expect(name).toBe("catalog-sync");
    expect(data).toBeNull();
    expect(options).toMatchObject({ retryLimit: 0, singletonKey: "catalog-sync" });
  });
});
