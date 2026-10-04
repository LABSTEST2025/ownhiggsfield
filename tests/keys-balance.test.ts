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

import { balanceSnapshot, LOW_BALANCE_THRESHOLD_MICRO_USD } from "../src/core/keys/balance";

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
    const jobs = makeJobs([done({ kind: "balance", balanceMicroUsd: microUsd(12_400_000) })]);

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
    const jobs = makeJobs([done({ kind: "balance", balanceMicroUsd: microUsd(12_400_000) })]);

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
    const jobs = makeJobs([done({ kind: "balance", balanceMicroUsd: null })]);

    await expect(balanceSnapshot("user-1", { store, jobs, ...OPTS })).resolves.toEqual({
      state: "not-exposed",
    });
  });

  it("flags lowBalance below the threshold and stays clean exactly at it", async () => {
    const store = makeStore([key()]);
    const jobs = makeJobs([done({ kind: "balance", balanceMicroUsd: microUsd(999_999) })]);
    const view = await balanceSnapshot("user-1", { store, jobs, ...OPTS });
    expect(view).toMatchObject({ state: "value", lowBalance: true });

    const jobs2 = makeJobs([done({ kind: "balance", balanceMicroUsd: microUsd(1_000_000) })]);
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
    const jobs = makeJobs([done({ kind: "balance", balanceMicroUsd: microUsd(12_400_000) })]);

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
