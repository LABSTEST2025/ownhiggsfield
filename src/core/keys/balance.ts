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
 */
import type { BalanceJobOutput, BalanceJobResult, JobsPort } from "../../ports/jobs.port";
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
  | { state: "not-exposed" }
  | { state: "unavailable" };

export interface BalanceSnapshotOptions {
  /** Overridable for tests; defaults to the registered ports. */
  jobs?: JobsPort;
  store?: KeyStore;
  /** Bounded server-side wait: pollIntervalMs × maxPolls (default 500 × 16 = 8 s). */
  pollIntervalMs?: number;
  maxPolls?: number;
}

function mapBalanceOutput(key: SafeKeyRecord, output: BalanceJobOutput): BalanceView {
  if (output.kind === "balance") {
    if (output.balanceMicroUsd === null) {
      // Not an error — OpenRouter uncapped keys / WaveSpeed without a figure.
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The one balance read path. Enqueues a keyId-only job, then polls the job
 * result within the bounded wait. Enqueue failure (queue outage) and any
 * pending-exhausted/lost outcome map to the retryable `unavailable` state —
 * the next client refresh retries; nothing here blocks navigation or writes.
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

  let jobId: string | null;
  try {
    jobId = await jobs.enqueueKeyBalance(newestActive.id);
  } catch (error) {
    logger.warn("Balance job could not be enqueued — pill shows unavailable", {
      keyId: newestActive.id,
      error,
    });
    return { state: "unavailable" };
  }
  if (jobId === null) {
    return { state: "unavailable" };
  }

  const pollIntervalMs = opts.pollIntervalMs ?? 500;
  const maxPolls = opts.maxPolls ?? 16;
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
      // A queue outage mid-poll stays inside the closed BalanceView contract:
      // the retryable unavailable state — never an escaping throw.
      logger.warn("Balance job result read failed — pill shows unavailable", { jobId, error });
      return { state: "unavailable" };
    }
    if (result.state === "done") {
      return mapBalanceOutput(newestActive, result.output);
    }
    if (result.state === "lost") {
      return { state: "unavailable" };
    }
  }
  // Job never became terminal within the bounded wait — retryable.
  return { state: "unavailable" };
}
