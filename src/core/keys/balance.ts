/**
 * Balance policy + the ONE read path producing a balance (Story 1.4, AD-3 /
 * AD-10): core/keys `balanceSnapshot` → JobsPort (`enqueueKeyBalance`,
 * bounded poll of `getBalanceJobResult`) → the worker balance handler →
 * adapter `getBalance()`. The web never decrypts, never calls providers, and
 * no domain table ever holds a balance value — it lives only in the job
 * output until the retention sweep.
 *
 * Which key? The most recently added ACTIVE key (`listForUser` is
 * newest-first): separate wallets are never summed, and the Key panel stays
 * the per-key surface. The balance path never rewrites the key row — a
 * revoked key keeps its stored `active` status; the pill's unavailable state
 * is the signal.
 *
 * Story 6.1: the same read machinery also serves the per-key money snapshots
 * (`keyMoneySnapshots`) for the key panel rows — one job per active key,
 * polled concurrently within the same bounded budget. No second read path is
 * added: both mappers consume the same `BalanceJobOutput` vocabulary.
 */
import type { BalanceJobOutput, BalanceJobResult, JobsPort } from "../../ports/jobs.port";
import type { UsageCounters } from "../../ports/provider.port";
import type { SafeKeyRecord, KeyStore } from "../../ports/key-store.port";
import { getJobs } from "../jobs/registry";
import { createLogger } from "../observability/logger";
import type { MicroUsdInt } from "../shared/micro-usd";

import { getKeyStore } from "./registry";

const logger = createLogger({ service: "nova-web", bindings: { domain: "keys" } });

/**
 * Low-balance threshold (Story 1.4 pins the default): 1,00 $ in micro-USD.
 * A named core constant so the default stays reviewable.
 */
export const LOW_BALANCE_THRESHOLD_MICRO_USD = 1_000_000;

/** Closed UI vocabulary for the balance pill (I/O & edge-case matrix). */
export type BalanceView =
  | { state: "no-key" }
  | { state: "value"; micros: MicroUsdInt; lowBalance: boolean; provider: string; label: string }
  | { state: "unlimited"; provider: string; label: string }
  | { state: "not-exposed" }
  | { state: "unavailable" };

/**
 * Rolling usage counters as rendered by the key panel (Story 6.1): each
 * figure was already converted once at the adapter edge; null = the provider
 * response lacked the field (rendered « — », never 0).
 *
 * Aliased to the port DTO (single definition point — review finding): the
 * view adds no fields, so a port-side drift can never silently miss it.
 */
export type UsageCountersView = UsageCounters;

/**
 * Per-key money view (Story 6.1) for the key panel rows: the same closed
 * vocabulary as BalanceView (minus the pill-only no-key case) plus the usage
 * counters. Counters are rendered HERE ONLY — never on the pill, generation
 * cards or the Job strip.
 */
export type KeyMoneyView =
  | { state: "value"; micros: MicroUsdInt; lowBalance: boolean; usage: UsageCountersView | null }
  | { state: "unlimited"; usage: UsageCountersView | null }
  | { state: "not-exposed" }
  | { state: "unavailable" };

/** One active key's money snapshot as returned by `keyMoneySnapshots`. */
export interface KeyMoneySnapshot {
  keyId: string;
  money: KeyMoneyView;
}

export interface BalanceSnapshotOptions {
  /** Overridable for tests; defaults to the registered ports. */
  jobs?: JobsPort;
  store?: KeyStore;
  /** Bounded server-side wait: pollIntervalMs × maxPolls (default 500 × 16 = 8 s). */
  pollIntervalMs?: number;
  maxPolls?: number;
}

/** Map a terminal balance output onto the pill's closed BalanceView. */
function balanceViewFromOutput(key: SafeKeyRecord, output: BalanceJobOutput): BalanceView {
  if (output.kind === "balance") {
    // Unlimited BEFORE not-exposed: `limit_remaining: null` is a money state
    // (Story 6.1), never "no balance exposed".
    if (output.unlimited) {
      return { state: "unlimited", provider: key.provider, label: key.label };
    }
    if (output.balanceMicroUsd === null) {
      // Not an error — WaveSpeed without a figure / OpenRouter key without
      // the field (absent/not-finite/negative at the adapter edge).
      return { state: "not-exposed" };
    }
    return {
      state: "value",
      micros: output.balanceMicroUsd,
      lowBalance: output.balanceMicroUsd < LOW_BALANCE_THRESHOLD_MICRO_USD,
      provider: key.provider,
      label: key.label,
    };
  }
  // Row deleted mid-flight: same surface as no key connected (no resurrect).
  if (output.kind === "deleted") {
    return { state: "no-key" };
  }
  return { state: "unavailable" };
}

/** Map a terminal balance output onto one key row's money view (key panel). */
function keyMoneyViewFromOutput(output: BalanceJobOutput): KeyMoneyView {
  if (output.kind === "balance") {
    if (output.unlimited) {
      return { state: "unlimited", usage: output.usage };
    }
    if (output.balanceMicroUsd === null) {
      return { state: "not-exposed" };
    }
    return {
      state: "value",
      micros: output.balanceMicroUsd,
      lowBalance: output.balanceMicroUsd < LOW_BALANCE_THRESHOLD_MICRO_USD,
      usage: output.usage,
    };
  }
  // Deleted mid-flight or classified error: the retryable unavailable state
  // (the row's own list entry will disappear on the next keys snapshot).
  return { state: "unavailable" };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ReadBalanceOptions {
  jobs: JobsPort;
  pollIntervalMs: number;
  maxPolls: number;
}

/**
 * One key's balance read through the job queue (the shared core of both
 * mappers): enqueue (keyId only) → bounded poll → the terminal
 * `BalanceJobOutput`, or null for any unavailable-shaped failure (enqueue
 * failure / null job id, poll exhaustion, lost job, mid-poll queue error) —
 * the caller maps null onto its own retryable unavailable state.
 */
async function readKeyBalance(
  key: SafeKeyRecord,
  { jobs, pollIntervalMs, maxPolls }: ReadBalanceOptions,
): Promise<BalanceJobOutput | null> {
  let jobId: string | null;
  try {
    jobId = await jobs.enqueueKeyBalance(key.id);
  } catch (error) {
    logger.warn("Balance job could not be enqueued — unavailable state", {
      keyId: key.id,
      error,
    });
    return null;
  }
  if (jobId === null) {
    return null;
  }

  for (let poll = 0; poll < maxPolls; poll += 1) {
    // Read first, sleep between polls: a fast job does not pay the interval
    // floor on the first read.
    if (poll > 0) {
      await sleep(pollIntervalMs);
    }
    let result: BalanceJobResult;
    try {
      result = await jobs.getBalanceJobResult(jobId);
    } catch (error) {
      // A queue outage mid-poll stays inside the closed view contracts:
      // the retryable unavailable state — never an escaping throw.
      logger.warn("Balance job result read failed — unavailable state", { jobId, error });
      return null;
    }
    if (result.state === "done") {
      return result.output;
    }
    if (result.state === "lost") {
      return null;
    }
  }
  // Job never became terminal within the bounded wait — retryable.
  return null;
}

/**
 * The one balance read path for the pill. Enqueues a keyId-only job for the
 * newest active key, then polls the job result within the bounded wait.
 * Enqueue failure (queue outage) and any pending-exhausted/lost outcome map
 * to the retryable `unavailable` state — the next client refresh retries;
 * nothing here blocks navigation or writes.
 */
export async function balanceSnapshot(
  userId: string,
  opts: BalanceSnapshotOptions = {},
): Promise<BalanceView> {
  const store = opts.store ?? getKeyStore();
  const jobs = opts.jobs ?? getJobs();

  const keys = await store.listForUser(userId);
  const newestActive = keys.find((key) => key.status === "active");
  if (!newestActive) {
    // All keys pending/failed, or none — no job is ever enqueued.
    return { state: "no-key" };
  }

  const output = await readKeyBalance(newestActive, {
    jobs,
    pollIntervalMs: opts.pollIntervalMs ?? 500,
    maxPolls: opts.maxPolls ?? 16,
  });
  if (output === null) {
    return { state: "unavailable" };
  }
  return balanceViewFromOutput(newestActive, output);
}

/**
 * Per-key money snapshots (Story 6.1) for the key panel: one job per ACTIVE
 * key, enqueued and polled concurrently within the same bounded budget as
 * `balanceSnapshot`. Pending/failed keys get no job (no valid key material
 * to read) — they are simply absent from the result.
 */
export async function keyMoneySnapshots(
  userId: string,
  opts: BalanceSnapshotOptions = {},
): Promise<KeyMoneySnapshot[]> {
  const store = opts.store ?? getKeyStore();
  const jobs = opts.jobs ?? getJobs();

  const keys = await store.listForUser(userId);
  const active = keys.filter((key) => key.status === "active");
  const readOptions: ReadBalanceOptions = {
    jobs,
    pollIntervalMs: opts.pollIntervalMs ?? 500,
    maxPolls: opts.maxPolls ?? 16,
  };

  return Promise.all(
    active.map(async (key): Promise<KeyMoneySnapshot> => {
      const output = await readKeyBalance(key, readOptions);
      return {
        keyId: key.id,
        money: output === null ? { state: "unavailable" } : keyMoneyViewFromOutput(output),
      };
    }),
  );
}
