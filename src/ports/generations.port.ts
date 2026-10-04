/**
 * GenerationsPort (Story 2.5, AD-4): the persistence contract for the
 * `generations` rows — implemented by the Drizzle adapter
 * (src/adapters/persistence/generations.ts) and registered by the persistence
 * register module for BOTH processes (web + worker).
 *
 * The closed event vocabulary feeds `transition`; the persistence adapter maps
 * each event onto a guarded conditional UPDATE whose WHERE clause derives from
 * the core transition table (statusesThatCanTransitionTo) — queued → completed
 * is structurally impossible.
 */
import type { GenerationKind } from "./provider.port";
import type { MicroUsdInt } from "../core/shared/micro-usd";
import type {
  GenerationOutputRecord,
  GenerationReferenceRecord,
  GenerationRow,
  GenerationStatus,
  GenerationUsage,
} from "../core/jobs/generation";

/**
 * The closed transition vocabulary. `code: null` on a `failed` event means an
 * INTERNAL failure (worker crash, sweep, upload save) — never provider_error.
 */
export type GenerationTransitionEvent =
  | { kind: "running"; providerTaskId: string; at?: Date }
  | { kind: "succeeded"; outputs: GenerationOutputRecord[]; usage: GenerationUsage | null; at?: Date }
  | {
      kind: "failed";
      code: string | null;
      plainMessage: string;
      usage: GenerationUsage | null;
      stale?: boolean;
      at?: Date;
    }
  | { kind: "cancelled"; at?: Date };

/** Status an event drives the row to (1:1 with the event kind — not the machine). */
export function transitionTarget(event: GenerationTransitionEvent): GenerationStatus {
  return event.kind === "succeeded" ? "completed" : event.kind;
}

/**
 * The launch command consumed inside the ONE transaction: core mints the id
 * (UUIDv7), uploads the references, freezes the estimate (AD-5) — the adapter
 * inserts the `queued` row and enqueues the pg-boss job atomically.
 */
export interface GenerationLaunchCommand {
  readonly id: string;
  readonly userId: string;
  readonly provider: string;
  readonly providerModelId: string;
  readonly modelLabel: string;
  readonly kind: GenerationKind;
  readonly prompt: string;
  readonly params: Record<string, unknown>;
  readonly references: readonly GenerationReferenceRecord[];
  readonly keyId: string;
  readonly estimatedCost: MicroUsdInt;
  readonly pricedAt: Date;
}

/**
 * Slim spend projection (Story 4.1, extended by Story 4.2): the ONLY columns
 * the day bucketing, the per-figure-rule breakdowns and the per-row figure
 * rule consume — no prompt, params, references or outputs jsonb crosses this
 * edge. `createdAt` (always present, NOT NULL) is the day anchor: the day the
 * generation was LAUNCHED.
 */
export interface GenerationSpendRow {
  readonly id: string;
  readonly kind: GenerationKind;
  readonly status: GenerationStatus;
  /** Tri-state money truth (Story 2.7): null = determination pending. */
  readonly billed: boolean | null;
  readonly costSource: "provider" | "estimated" | null;
  readonly realCost: MicroUsdInt | null;
  readonly estimatedCost: MicroUsdInt;
  /** Story 4.2 grouping keys — two plain text columns, jsonb untouched. */
  readonly provider: string;
  readonly modelLabel: string;
  readonly createdAt: string;
}

export interface GenerationsPort {
  /** Inserts the `queued` row + sends the pg-boss generation job in ONE transaction. */
  launch(command: GenerationLaunchCommand): Promise<{ id: string }>;

  /** Guarded transition — a no-op when the current status may not reach the target. */
  transition(id: string, event: GenerationTransitionEvent): Promise<void>;

  /** Full row by id (worker paths), or null when gone. */
  get(id: string): Promise<GenerationRow | null>;

  /** Full row the session owns — null otherwise (ownership check). */
  getForUser(id: string, userId: string): Promise<GenerationRow | null>;

  /** Bounded listing (core pins GENERATIONS_LIST_LIMIT), newest first. */
  listForUser(userId: string): Promise<GenerationRow[]>;

  /** Bumps updatedAt (the poll-loop touch) and returns the fresh row — poll-loop abort signal. */
  touch(id: string): Promise<GenerationRow | null>;

  /**
   * Guarded favorite write (Story 3.5): sets `favorite` ONLY on the row owned
   * by `userId` — a foreign or absent id writes nothing and resolves null.
   * Returns the fresh row (the core's persistence guard stays adapter-owned).
   */
  setFavorite(id: string, userId: string, favorite: boolean): Promise<GenerationRow | null>;

  /**
   * Guarded project write (Story 3.6): sets `project_id` ONLY on the row owned
   * by `userId` — a foreign or absent id writes nothing and resolves null
   * (the `setFavorite` twin). A non-null id REPLACES any previous project (a
   * generation belongs to at most one); null DETACHES the row. Referential
   * integrity stays structural: `project_id` is an ON DELETE SET NULL FK.
   */
  setProject(id: string, userId: string, projectId: string | null): Promise<GenerationRow | null>;

  /**
   * Guarded delete (Story 3.7): removes the row ONLY when owned by `userId`
   * — a foreign or absent id deletes nothing and resolves false (the
   * boolean-guard idiom). Row-first removal is the CORE's sequencing concern
   * (recorded output objects are deleted after this resolves).
   */
  remove(id: string, userId: string): Promise<boolean>;

  /** Rows stuck in `running` untouched since `before` (crash-recovery sweep). */
  listStaleRunning(before: Date): Promise<GenerationRow[]>;

  /** Rows stuck in `queued` untouched since `before` (crash-recovery sweep). */
  listStaleQueued(before: Date): Promise<GenerationRow[]>;

  /**
   * Terminal rows with `billed IS NULL` (Story 2.7 reconciliation targets),
   * oldest-first, bounded by the caller (core RECONCILIATION_LIST_LIMIT).
   */
  listPendingReconciliation(limit: number): Promise<GenerationRow[]>;

  /**
   * Guarded reconciliation write (Story 2.7): ONLY a row with `billed IS NULL`
   * is touched — the row stays terminal, errorMessage untouched, and the
   * money fields come ONLY from the core money mapping (`moneyFromUsage` for
   * a real figure, the resolve-without-figure helper for null usage →
   * costSource "estimated", billed false). Resolves to whether a row was
   * written (false = already resolved or gone).
   */
  reconcileGenerationCost(id: string, usage: GenerationUsage | null): Promise<boolean>;

  /**
   * ALL terminal rows for the user (Story 4.1 spend-to-date, FR-10 / AD-5),
   * newest first, as the SLIM spend projection — never prompt/params/
   * references/outputs jsonb: the dashboard read stays one bounded indexed
   * query (< 200 ms p95). The terminal-status set derives from the core
   * machine (`isTerminalStatus`), never a hand-copied list.
   */
  listSpendRowsForUser(userId: string): Promise<GenerationSpendRow[]>;
}
