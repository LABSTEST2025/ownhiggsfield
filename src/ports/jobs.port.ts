/**
 * Jobs port (Stories 1.3–1.4): queue infra stays in the adapter
 * (src/adapters/queue/pg-boss-queue.ts); core never imports pg-boss.
 *
 * Three dedicated queues:
 *  - key-ingest: the SINGLE sanctioned transit of key material ({ keyId, key })
 *    at entry; no retries, no retained payload — the job is deleted as soon as
 *    it completes (successfully or not, the handler never throws).
 *  - key-test: the connect-time test (and every later job) carries keyId ONLY.
 *  - key-balance: the live-balance read (Story 1.4) — keyId only. The handler
 *    returns the outcome as the job output (pg-boss v12 stores a batch-1 work
 *    handler's return value in pgboss.job.output); the web reads it through
 *    getBalanceJobResult and the row is swept by retention (deleteAfterSeconds).
 *    Transient infra transit — no domain table ever holds a balance (AD-10).
 */
import type { ProviderErrorCode } from "../core/errors";
import type { MicroUsdInt } from "../core/shared/micro-usd";

export interface KeyIngestMessage {
  jobId: string;
  payload: { keyId: string; key: string };
}

export interface KeyTestMessage {
  jobId: string;
  payload: { keyId: string };
}

export interface KeyBalanceMessage {
  jobId: string;
  payload: { keyId: string };
}

export type IngestJobHandler = (batch: KeyIngestMessage[]) => Promise<void>;
export type TestJobHandler = (batch: KeyTestMessage[]) => Promise<void>;

/**
 * The balance handler's outcome, returned as the job output (batch-1 work
 * handler: pg-boss v12 stores the return value in pgboss.job.output). KeyId
 * only in, closed vocabulary out — never key material, never a raw body.
 */
export type BalanceJobOutput =
  | { kind: "balance"; balanceMicroUsd: MicroUsdInt | null }
  | { kind: "error"; code: ProviderErrorCode }
  | { kind: "deleted" };

export type BalanceJobHandler = (batch: KeyBalanceMessage[]) => Promise<BalanceJobOutput>;

/** Closed read shape for the web's bounded poll of a balance job. */
export type BalanceJobResult =
  | { state: "pending" }
  | { state: "done"; output: BalanceJobOutput }
  | { state: "lost" };

export interface JobsPort {
  /** Enqueues the single key-material transit (ingest). Worker-only consumers. */
  enqueueKeyIngest(keyId: string, key: string): Promise<void>;

  /** Enqueues the connect-time test — keyId only, never key material. */
  enqueueKeyTest(keyId: string): Promise<void>;

  /**
   * Enqueues the live-balance read — keyId only (Story 1.4). Resolves with the
   * job id (the web polls getBalanceJobResult with it) or null when the queue
   * produced no job id.
   */
  enqueueKeyBalance(keyId: string): Promise<string | null>;

  /** Reads the terminal state/output of a balance job (Story 1.4). */
  getBalanceJobResult(jobId: string): Promise<BalanceJobResult>;

  /** Cancels queued/running ingest+test+balance jobs for this keyId (key deletion path). */
  cancelKeyJobs(keyId: string): Promise<void>;
}
