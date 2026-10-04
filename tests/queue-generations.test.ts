/**
 * Story 2.5 — pg-boss queue adapter layer for the generation queues over a
 * mocked PgBoss (queue-balance idiom): queue creation with the pinned options,
 * the AD-4 transactional send ({generationId, keyId} ONLY + null-jobId guard),
 * the cancel job payload, the work registration (batchSize 1,
 * localConcurrency 10) with runtime payload guards, and the stuck-queued
 * job-state lookup over a mocked pool.
 */
import { afterAll, describe, expect, it, vi } from "vitest";

const bossMocks = vi.hoisted(() => ({
  start: vi.fn(async () => {}),
  createQueue: vi.fn(async (_name?: string, _options?: object) => {}),
  send: vi.fn(async (_name?: string, _data?: object | null, _options?: object | null) => "job-gen-1"),
  work: vi.fn(async (_name?: string, _opts?: object, _handler?: unknown) => {}),
  stop: vi.fn(async () => {}),
  cancel: vi.fn(async (_name?: string, _id?: string) => {}),
}));

vi.mock("pg-boss", () => ({
  PgBoss: class {
    start = bossMocks.start;
    createQueue = bossMocks.createQueue;
    send = bossMocks.send;
    work = bossMocks.work;
    stop = bossMocks.stop;
    cancel = bossMocks.cancel;
  },
  fromDrizzle: vi.fn(() => ({ executeSql: async () => ({ rows: [] }) })),
}));

const poolQuery = vi.hoisted(() => vi.fn(async (_text?: string, _values?: unknown[]) => ({ rows: [] as unknown[] })));

vi.mock("../src/adapters/persistence/db", () => ({
  db: {},
  getPool: () => ({ query: poolQuery }),
}));

// The adapter module graph reads DATABASE_URL at import time — a placeholder
// is fine, no connection is ever opened here (house env hygiene below).
const ORIGINAL_DATABASE_URL = process.env.DATABASE_URL;
process.env.DATABASE_URL = ORIGINAL_DATABASE_URL ?? "postgres://test:test@localhost:5432/test";
afterAll(() => {
  process.env.DATABASE_URL = ORIGINAL_DATABASE_URL;
});

const {
  createPgBossQueue,
  sendGenerationJobInTransaction,
  startGenerationWorker,
  GENERATION_QUEUE,
  GENERATION_CANCEL_QUEUE,
} = await import("../src/adapters/queue/pg-boss-queue");

describe("generation queue adapter (Story 2.5, AD-4)", () => {
  it("creates both queues with their pinned options", async () => {
    const queue = createPgBossQueue();
    await queue.enqueueGenerationCancel({ generationId: "gen-1", keyId: "key-1", providerTaskId: "task-1" });

    const generationCreate = bossMocks.createQueue.mock.calls.find((call) => call[0] === GENERATION_QUEUE);
    expect(generationCreate![1]).toEqual({
      retryLimit: 0,
      expireInSeconds: 2400,
      deleteAfterSeconds: 600,
    });
    const cancelCreate = bossMocks.createQueue.mock.calls.find((call) => call[0] === GENERATION_CANCEL_QUEUE);
    expect(cancelCreate![1]).toEqual({
      retryLimit: 0,
      deleteAfterSeconds: 1,
      expireInSeconds: 120,
    });
  });

  it("sendGenerationJobInTransaction sends {generationId, keyId} ONLY with the pinned options over the caller's tx", async () => {
    await sendGenerationJobInTransaction({ execute: async () => ({ rows: [] }) } as never, {
      generationId: "gen-1",
      keyId: "key-1",
    });

    const [name, data, options] = bossMocks.send.mock.calls.at(-1)!;
    expect(name).toBe(GENERATION_QUEUE);
    expect(data).toEqual({ generationId: "gen-1", keyId: "key-1" });
    expect(options).toMatchObject({ retryLimit: 0, expireInSeconds: 2400, deleteAfterSeconds: 600 });
    // The db option rides the pg-boss SendOptions (the fromDrizzle wrapper).
    expect((options as { db?: unknown }).db).toBeTruthy();
  });

  it("a null job id throws — the transaction rolls back (never a row without its job)", async () => {
    bossMocks.send.mockResolvedValueOnce(null as unknown as string);
    await expect(
      sendGenerationJobInTransaction({ execute: async () => ({ rows: [] }) } as never, {
        generationId: "gen-1",
        keyId: "key-1",
      }),
    ).rejects.toThrow("no job id");
  });

  it("enqueueGenerationCancel sends ids only with the short cancel options", async () => {
    const queue = createPgBossQueue();
    await queue.enqueueGenerationCancel({ generationId: "gen-1", keyId: "key-1", providerTaskId: "task-1" });

    const [name, data, options] = bossMocks.send.mock.calls.at(-1)!;
    expect(name).toBe(GENERATION_CANCEL_QUEUE);
    expect(data).toEqual({ generationId: "gen-1", keyId: "key-1", providerTaskId: "task-1" });
    expect(options).toMatchObject({ retryLimit: 0, deleteAfterSeconds: 1, expireInSeconds: 120 });
  });

  it("cancelGenerationJobs queries pgboss.job on data->>'generationId' and cancels the live jobs", async () => {
    poolQuery.mockResolvedValueOnce({ rows: [{ name: GENERATION_QUEUE, id: "job-9" }] });
    const queue = createPgBossQueue();

    await queue.cancelGenerationJobs("gen-1");

    const [text, values] = poolQuery.mock.calls.at(-1)!;
    expect(String(text)).toContain("data->>'generationId' = $1");
    expect(values).toEqual(["gen-1"]);
    expect(bossMocks.cancel).toHaveBeenCalledWith(GENERATION_QUEUE, "job-9");
  });

  it.each([
    { state: "created", expected: "live" },
    { state: "retry", expected: "live" },
    { state: "active", expected: "live" },
    { state: "failed", expected: "terminal" },
    { state: "cancelled", expected: "terminal" },
    { state: "completed", expected: "terminal" },
  ])("getGenerationJobState maps a $state job to $expected", async ({ state, expected }) => {
    poolQuery.mockResolvedValueOnce({ rows: [{ state }] });
    const queue = createPgBossQueue();
    await expect(queue.getGenerationJobState("gen-1")).resolves.toBe(expected);
    const [text, values] = poolQuery.mock.calls.at(-1)!;
    expect(String(text)).toContain(GENERATION_QUEUE);
    expect(values).toEqual([GENERATION_QUEUE, "gen-1"]);
  });

  it("getGenerationJobState maps a swept row to absent", async () => {
    poolQuery.mockResolvedValueOnce({ rows: [] });
    const queue = createPgBossQueue();
    await expect(queue.getGenerationJobState("gen-1")).resolves.toBe("absent");
  });

  it("startGenerationWorker registers batchSize 1 + localConcurrency 10 and hands the handler [{jobId, payload}]", async () => {
    const generation = vi.fn(async () => {});
    const cancel = vi.fn(async () => {});
    await startGenerationWorker({ generation, cancel });

    const generationWork = bossMocks.work.mock.calls.find((call) => call[0] === GENERATION_QUEUE);
    expect(generationWork![1]).toEqual({ batchSize: 1, localConcurrency: 10 });
    const cancelWork = bossMocks.work.mock.calls.find((call) => call[0] === GENERATION_CANCEL_QUEUE);
    expect(cancelWork![1]).toEqual({ batchSize: 1 });

    const workHandler = generationWork![2] as (jobs: { id: string; data: object }[]) => Promise<void>;
    await workHandler([{ id: "job-1", data: { generationId: "gen-1", keyId: "key-1" } }]);
    expect(generation).toHaveBeenCalledWith([
      { jobId: "job-1", payload: { generationId: "gen-1", keyId: "key-1" } },
    ]);
  });

  it("a malformed payload degrades to a logged no-op — never a shapeless handler call", async () => {
    const generation = vi.fn(async () => {});
    const cancel = vi.fn(async () => {});
    await startGenerationWorker({ generation, cancel });

    const generationWork = bossMocks.work.mock.calls.find((call) => call[0] === GENERATION_QUEUE);
    const workHandler = generationWork![2] as (jobs: { id: string; data: object }[]) => Promise<void>;
    await workHandler([{ id: "job-1", data: { surprise: true } }]);
    expect(generation).not.toHaveBeenCalled();

    const cancelWork = bossMocks.work.mock.calls.find((call) => call[0] === GENERATION_CANCEL_QUEUE);
    const cancelHandler = cancelWork![2] as (jobs: { id: string; data: object }[]) => Promise<void>;
    await cancelHandler([{ id: "job-2", data: { generationId: "gen-1", keyId: "key-1" } }]); // missing providerTaskId
    expect(cancel).not.toHaveBeenCalled();
  });
});
