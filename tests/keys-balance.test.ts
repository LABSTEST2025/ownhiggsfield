/**
 * Story 1.4 — core/keys balance read path: the closed BalanceView mapping
 * (value / not-exposed / low / no-key / unavailable / deleted), the low-
 * balance threshold boundary, newest-active key selection, enqueue failure
 * and bounded-poll exhaustion (injected delay = 0, deterministic).
 */
import { describe, expect, it, vi } from "vitest";

import type { BalanceJobOutput, BalanceJobResult, JobsPort } from "../src/ports/jobs.port";
import type { KeyStore, SafeKeyRecord } from "../src/ports/key-store.port";
import { microUsd } from "../src/core/shared/micro-usd";

import {
  balanceSnapshot,
  keyMoneySnapshots,
  LOW_BALANCE_THRESHOLD_MICRO_USD,
} from "../src/core/keys/balance";

const NOW = new Date("2026-10-03T12:00:00Z").toISOString();

function key(patch: Partial<SafeKeyRecord> = {}): SafeKeyRecord {
  return {
    id: "key-1",
    provider: "openrouter",
    label: "OpenRouter principal",
    last4: "a1b2",
    status: "active",
    lastTestCode: null,
    createdAt: NOW,
    ...patch,
  };
}

function makeStore(list: SafeKeyRecord[]): KeyStore & { listForUser: ReturnType<typeof vi.fn> } {
  return {
    createPending: vi.fn(),
    getEncryptedRecord: vi.fn(),
    finalizeIngest: vi.fn(),
    setTestResult: vi.fn(),
    listForUser: vi.fn(async () => list),
    getOwned: vi.fn(),
    rename: vi.fn(),
    delete: vi.fn(),
    findAnyActiveKeyByProvider: vi.fn(async () => null),
    findActiveKeyIdByProvider: vi.fn(async () => null),
  };
}

function makeJobs(results: Array<BalanceJobResult | "throw"> = []): JobsPort & {
  enqueueKeyBalance: ReturnType<typeof vi.fn>;
  getBalanceJobResult: ReturnType<typeof vi.fn>;
} {
  let poll = 0;
  return {
    enqueueKeyIngest: vi.fn(async () => {}),
    enqueueKeyTest: vi.fn(async () => {}),
    enqueueKeyBalance: vi.fn(async (_keyId: string) => "job-balance-1"),
    getBalanceJobResult: vi.fn(async (_jobId: string): Promise<BalanceJobResult> => {
      const next = results[Math.min(poll, results.length - 1)];
      poll += 1;
      if (next === "throw") throw new Error("queue down");
      return next ?? { state: "pending" };
    }),
    cancelKeyJobs: vi.fn(async () => {}),
    enqueueCatalogSync: vi.fn(async () => {}),
    enqueueGenerationCancel: vi.fn(async () => {}),
    cancelGenerationJobs: vi.fn(async () => {}),
    getGenerationJobState: vi.fn(async () => "absent" as const),
  };
}

const OPTS = { pollIntervalMs: 0, maxPolls: 4 } as const;

function done(output: BalanceJobOutput): BalanceJobResult {
  return { state: "done", output };
}

describe("balanceSnapshot (Story 1.4 — the one balance read path)", () => {
  it("pins the low-balance threshold constant (1,00 $)", () => {
    expect(LOW_BALANCE_THRESHOLD_MICRO_USD).toBe(1_000_000);
  });

  it("maps no active key to no-key WITHOUT enqueueing any job", async () => {
    const store = makeStore([key({ status: "pending" }), key({ id: "key-2", status: "failed" })]);
    const jobs = makeJobs();

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "no-key",
    });
    expect(jobs.enqueueKeyBalance).not.toHaveBeenCalled();
    expect(jobs.getBalanceJobResult).not.toHaveBeenCalled();
  });

  it("also maps an empty key list to no-key", async () => {
    const store = makeStore([]);
    const jobs = makeJobs();
    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "no-key",
    });
    expect(jobs.enqueueKeyBalance).not.toHaveBeenCalled();
  });

  it("picks the most recently added active key (listForUser is newest-first)", async () => {
    const store = makeStore([
      key({ id: "key-new", createdAt: "2026-10-03T12:00:00Z" }),
      key({ id: "key-old", createdAt: "2026-10-01T12:00:00Z" }),
      key({ id: "key-pending", status: "pending", createdAt: "2026-10-05T12:00:00Z" }),
    ]);
    const jobs = makeJobs([done({ kind: "balance", balanceMicroUsd: microUsd(12_400_000), unlimited: false, usage: null })]);

    const view = await balanceSnapshot("user-1", { store, jobs, ...OPTS });

    expect(jobs.enqueueKeyBalance).toHaveBeenCalledWith("key-new");
    expect(view).toEqual({
      state: "value",
      micros: microUsd(12_400_000),
      lowBalance: false,
      provider: "openrouter",
      label: "OpenRouter principal",
    });
  });

  it("maps a done balance job to the value view with provider/label for the tooltip", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs([done({ kind: "balance", balanceMicroUsd: microUsd(12_400_000), unlimited: false, usage: null })]);

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "value",
      micros: microUsd(12_400_000),
      lowBalance: false,
      provider: "openrouter",
      label: "OpenRouter principal",
    });
    expect(jobs.getBalanceJobResult).toHaveBeenCalledWith("job-balance-1");
  });

  it("maps a null balanceMicroUsd to not-exposed (a distinct, non-error state)", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs([done({ kind: "balance", balanceMicroUsd: null, unlimited: false, usage: null })]);

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "not-exposed",
    });
  });

  it("maps limit_remaining: null (unlimited: true) to the distinct unlimited state — never not-exposed, never 0 (Story 6.1)", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs([done({ kind: "balance", balanceMicroUsd: null, unlimited: true, usage: null })]);

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "unlimited",
      provider: "openrouter",
      label: "OpenRouter principal",
    });
  });

  it("maps limit_remaining: 0 to a real zero value with the low-balance treatment (never absence)", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs([done({ kind: "balance", balanceMicroUsd: microUsd(0), unlimited: false, usage: null })]);

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "value",
      micros: microUsd(0),
      lowBalance: true,
      provider: "openrouter",
      label: "OpenRouter principal",
    });
  });

  it("flags lowBalance below the threshold and stays clean exactly at it", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs([done({ kind: "balance", balanceMicroUsd: microUsd(999_999), unlimited: false, usage: null })]);
    const view = await balanceSnapshot("user-1", { store, jobs, ...OPTS });
    expect(view).toMatchObject({ state: "value", lowBalance: true });

    const jobs2 = makeJobs([done({ kind: "balance", balanceMicroUsd: microUsd(1_000_000), unlimited: false, usage: null })]);
    const atThreshold = await balanceSnapshot("user-1", { store, jobs: jobs2, ...OPTS });
    expect(atThreshold).toMatchObject({ state: "value", lowBalance: false });
  });

  it("maps a deleted-mid-flight outcome to no-key (no resurrect, no error)", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs([done({ kind: "deleted" })]);

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "no-key",
    });
  });

  it("maps classified error outcomes to the retryable unavailable state", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs([done({ kind: "error", code: "key_invalid" })]);

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "unavailable",
    });
  });

  it("maps a lost job (cancelled/failed/swept) to unavailable", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs([{ state: "lost" }]);

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "unavailable",
    });
  });

  it("gives up after maxPolls and reports the retryable unavailable state", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs([{ state: "pending" }, { state: "pending" }, { state: "pending" }, { state: "pending" }]);

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "unavailable",
    });
    expect(jobs.getBalanceJobResult).toHaveBeenCalledTimes(4);
  });

  it("maps a mid-poll getBalanceJobResult rejection to the retryable unavailable state (closed contract)", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs(["throw"]);

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "unavailable",
    });
    expect(jobs.getBalanceJobResult).toHaveBeenCalledTimes(1);
  });

  it("reads before sleeping (a fast job does not pay the interval floor on the first read)", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs([done({ kind: "balance", balanceMicroUsd: microUsd(12_400_000), unlimited: false, usage: null })]);

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toMatchObject({
      state: "value",
    });
    // One read, zero sleeps between: the result arrived on the first poll.
    expect(jobs.getBalanceJobResult).toHaveBeenCalledTimes(1);
  });

  it("maps an enqueue failure (queue outage) to unavailable without polling", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs();
    vi.mocked(jobs.enqueueKeyBalance).mockRejectedValue(new Error("queue down"));

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "unavailable",
    });
    expect(jobs.getBalanceJobResult).not.toHaveBeenCalled();
  });

  it("maps a null job id to unavailable", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs();
    vi.mocked(jobs.enqueueKeyBalance).mockResolvedValue(null);

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "unavailable",
    });
  });
});

describe("keyMoneySnapshots (Story 6.1 — per-key money on the SAME read path)", () => {
  /** Jobs mock answering one done result per enqueued key, in map order. */
  function makePerKeyJobs(outputs: Record<string, BalanceJobOutput>): JobsPort & {
    enqueueKeyBalance: ReturnType<typeof vi.fn>;
    getBalanceJobResult: ReturnType<typeof vi.fn>;
  } {
    const jobIds = new Map<string, string>();
    return {
      ...makeJobs(),
      enqueueKeyBalance: vi.fn(async (keyId: string) => {
        const jobId = `job-${keyId}`;
        jobIds.set(keyId, jobId);
        return jobId;
      }),
      getBalanceJobResult: vi.fn(async (jobId: string): Promise<BalanceJobResult> => {
        const entry = [...jobIds.entries()].find(([, id]) => id === jobId);
        const output = entry ? outputs[entry[0]] : undefined;
        return output !== undefined ? done(output) : { state: "pending" };
      }),
    };
  }

  it("returns one { keyId, money } per ACTIVE key — pending/failed keys get no job", async () => {
    const store = makeStore([
      key({ id: "key-a" }),
      key({ id: "key-b", provider: "wavespeed", label: "WaveSpeed" }),
      key({ id: "key-pending", status: "pending" }),
      key({ id: "key-failed", status: "failed" }),
    ]);
    const jobs = makePerKeyJobs({
      "key-a": { kind: "balance", balanceMicroUsd: microUsd(7_500_000), unlimited: false, usage: null },
      "key-b": { kind: "balance", balanceMicroUsd: microUsd(42_500_000), unlimited: false, usage: null },
    });

    await expect(keyMoneySnapshots("user-1", { store, jobs, ...OPTS })).resolves.toEqual([
      { keyId: "key-a", money: { state: "value", micros: microUsd(7_500_000), lowBalance: false, usage: null } },
      { keyId: "key-b", money: { state: "value", micros: microUsd(42_500_000), lowBalance: false, usage: null } },
    ]);
    expect(jobs.enqueueKeyBalance).toHaveBeenCalledWith("key-a");
    expect(jobs.enqueueKeyBalance).toHaveBeenCalledWith("key-b");
    expect(jobs.enqueueKeyBalance).not.toHaveBeenCalledWith("key-pending");
    expect(jobs.enqueueKeyBalance).not.toHaveBeenCalledWith("key-failed");
  });

  it("passes the unlimited flag and usage counters through to the per-key view (key panel only)", async () => {
    const store = makeStore([key()]);
    const usage = { allTime: microUsd(2_500_000), daily: microUsd(800_000), weekly: microUsd(1_900_000), monthly: microUsd(2_500_000) };
    const jobs = makePerKeyJobs({
      "key-1": { kind: "balance", balanceMicroUsd: null, unlimited: true, usage },
    });

    await expect(keyMoneySnapshots("user-1", { store, jobs, ...OPTS })).resolves.toEqual([
      { keyId: "key-1", money: { state: "unlimited", usage } },
    ]);
  });

  it("an unavailable-shaped failure (enqueue outage, exhaustion, lost) maps to the per-key unavailable state", async () => {
    const store = makeStore([key(), key({ id: "key-2", label: "Autre" })]);
    const jobs = makeJobs();
    vi.mocked(jobs.enqueueKeyBalance)
      .mockRejectedValueOnce(new Error("queue down")) // key-1
      .mockResolvedValueOnce(null); // key-2

    await expect(keyMoneySnapshots("user-1", { store, jobs, ...OPTS })).resolves.toEqual([
      { keyId: "key-1", money: { state: "unavailable" } },
      { keyId: "key-2", money: { state: "unavailable" } },
    ]);
  });

  it("returns no snapshot (and enqueues nothing) when no key is active", async () => {
    const store = makeStore([]);
    const jobs = makeJobs();
    await expect(keyMoneySnapshots("user-1", { store, jobs, ...OPTS })).resolves.toEqual([]);
    expect(jobs.enqueueKeyBalance).not.toHaveBeenCalled();
  });

  it("maps a deleted-mid-flight outcome to the per-key unavailable state (the row leaves the list)", async () => {
    const store = makeStore([key()]);
    const jobs = makePerKeyJobs({ "key-1": { kind: "deleted" } });
    await expect(keyMoneySnapshots("user-1", { store, jobs, ...OPTS })).resolves.toEqual([
      { keyId: "key-1", money: { state: "unavailable" } },
    ]);
  });
});
