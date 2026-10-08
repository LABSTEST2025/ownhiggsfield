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
 *  - catalog-sync (Story 2.2): the daily catalog sync — scheduled as a cron
 *    (03:07 UTC) by the queue adapter at worker start, plus immediate boot
 *    bootstrap enqueues. No payload, no key material (keyId resolution +
 *    decryption happen inside the handler).
 */
import type { ProviderErrorCode } from "../core/errors";
import type { MicroUsdInt } from "../core/shared/micro-usd";
import type { UsageCounters } from "./provider.port";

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

/** Catalog sync carries no payload — the handler reads the registry itself. */
export interface CatalogSyncMessage {
  jobId: string;
}

/**
 * Generation job (Story 2.5, AD-4): ids ONLY — never key material, never the
 * plaintext key, never a signed URL. The worker resolves + decrypts the key
 * by keyId at handler time.
 */
export interface GenerationJobMessage {
  jobId: string;
  payload: { generationId: string; keyId: string };
}

/**
 * Generation-cancel job (Story 2.5): the operator-cancel stop for a RUNNING
 * generation. Ids only; the row is committed `cancelled` BEFORE the job is
 * sent, so the handler observes the terminal row and stops the provider task
 * best-effort.
 */
export interface GenerationCancelJobMessage {
  jobId: string;
  payload: { generationId: string; keyId: string; providerTaskId: string };
}

export type IngestJobHandler = (batch: KeyIngestMessage[]) => Promise<void>;
export type TestJobHandler = (batch: KeyTestMessage[]) => Promise<void>;

/**
 * The balance handler's outcome, returned as the job output (batch-1 work
 * handler: pg-boss v12 stores the return value in pgboss.job.output). KeyId
 * only in, closed vocabulary out — never key material, never a raw body.
 */
export type BalanceJobOutput =
  | {
      kind: "balance";
      balanceMicroUsd: MicroUsdInt | null;
      /**
       * Story 6.1: explicit unlimited flag (REQUIRED, not optional) — the
       * adapters state it, so an absent field can never silently re-collapse
       * an uncapped key into "no balance exposed".
       */
      unlimited: boolean;
      /** Rolling usage counters (key panel only); null when not reported. */
      usage: UsageCounters | null;
    }
  | { kind: "error"; code: ProviderErrorCode }
  | { kind: "deleted" };

export type BalanceJobHandler = (batch: KeyBalanceMessage[]) => Promise<BalanceJobOutput>;

/** Catalog sync handler (Story 2.2): batch-1, never throws, keeps the catalog on error. */
export type CatalogSyncJobHandler = (batch: CatalogSyncMessage[]) => Promise<void>;

/** Generation handler (Story 2.5): batch-1, never throws, owns every provider call. */
export type GenerationJobHandler = (batch: GenerationJobMessage[]) => Promise<void>;

/** Generation-cancel handler (Story 2.5): best-effort provider stop, never throws. */
export type GenerationCancelJobHandler = (batch: GenerationCancelJobMessage[]) => Promise<void>;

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

  /**
   * Enqueues an immediate catalog sync (Story 2.2 first-run bootstrap): the
   * worker calls this when the catalog is empty/stale at boot — the daily
   * cron (03:07 UTC) alone would leave the catalog empty until then.
   */
  enqueueCatalogSync(): Promise<void>;

  /**
   * Enqueues the operator-cancel stop for a RUNNING generation (Story 2.5):
   * ids only, never key material.
   */
  enqueueGenerationCancel(payload: {
    generationId: string;
    keyId: string;
    providerTaskId: string;
  }): Promise<void>;

  /**
   * Cancels the still-live pg-boss generation job(s) of a generation id
   * (cancel-queued path, the cancelKeyJobs precedent).
   */
  cancelGenerationJobs(generationId: string): Promise<void>;

  /**
   * Job-level state of a generation id for the stuck-queued crash-recovery
   * sweep (Story 2.5): `live` (created/retry/active — a backlog behind the
   * concurrency cap is legitimate), `terminal` (failed/cancelled/completed),
   * `absent` (retention-swept).
   */
  getGenerationJobState(generationId: string): Promise<"live" | "terminal" | "absent">;
}
