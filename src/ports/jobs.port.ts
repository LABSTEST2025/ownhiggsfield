/**
 * Jobs port (Story 1.3): queue infra stays in the adapter
 * (src/adapters/queue/pg-boss-queue.ts); core never imports pg-boss.
 *
 * Two dedicated queues:
 *  - key-ingest: the SINGLE sanctioned transit of key material ({ keyId, key })
 *    at entry; no retries, no retained payload — the job is deleted as soon as
 *    it completes (successfully or not, the handler never throws).
 *  - key-test: the connect-time test (and every later job) carries keyId ONLY.
 */
export interface KeyIngestMessage {
  jobId: string;
  payload: { keyId: string; key: string };
}

export interface KeyTestMessage {
  jobId: string;
  payload: { keyId: string };
}

export type IngestJobHandler = (batch: KeyIngestMessage[]) => Promise<void>;
export type TestJobHandler = (batch: KeyTestMessage[]) => Promise<void>;

export interface JobsPort {
  /** Enqueues the single key-material transit (ingest). Worker-only consumers. */
  enqueueKeyIngest(keyId: string, key: string): Promise<void>;

  /** Enqueues the connect-time test — keyId only, never key material. */
  enqueueKeyTest(keyId: string): Promise<void>;

  /** Cancels queued/running ingest+test jobs for this keyId (key deletion path). */
  cancelKeyJobs(keyId: string): Promise<void>;
}
