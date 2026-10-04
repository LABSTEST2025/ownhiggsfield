/**
 * GenerationsPort implementation over Drizzle (Story 2.5, AD-4). The AD-4
 * anchor lives in `launch`: ONE `db.transaction` inserts the `queued` row and
 * sends the pg-boss generation job through the queue adapter's
 * `sendGenerationJobInTransaction` (`fromDrizzle(tx, sql)`) — no row without
 * its job, no job without its row.
 *
 * `transition` is the guarded conditional UPDATE whose WHERE clause derives
 * from the CORE transition table (`statusesThatCanTransitionTo`) — the closed
 * machine has ONE encoding; queued → completed is structurally impossible.
 * `moneyFromUsage` (core) is the single money mapping applied on succeeded /
 * failed; `cancelled` leaves `billed` untouched (2.7 reconciliation targets).
 */
import { and, asc, desc, eq, inArray, isNull, lt } from "drizzle-orm";

import { transitionTarget } from "../../ports/generations.port";
import type {
  GenerationLaunchCommand,
  GenerationSpendRow,
  GenerationTransitionEvent,
  GenerationsPort,
} from "../../ports/generations.port";
import {
  ACTIVE_GENERATION_STATUSES,
  GENERATIONS_LIST_LIMIT,
  GENERATION_STATUSES,
  estimatedMoneyFields,
  isTerminalStatus,
  moneyFromUsage,
  statusesThatCanTransitionTo,
  type GenerationOutputRecord,
  type GenerationReferenceRecord,
  type GenerationRow,
  type GenerationUsage,
} from "../../core/jobs/generation";
import { microUsd, type MicroUsdInt } from "../../core/shared/micro-usd";

import { sendGenerationJobInTransaction } from "../queue/pg-boss-queue";
import { db } from "./db";
import { generations } from "./schema";

type DrizzleDb = typeof db;

type GenerationDbRow = typeof generations.$inferSelect;

function toRow(row: GenerationDbRow): GenerationRow {
  return {
    id: row.id,
    userId: row.userId,
    provider: row.provider,
    providerModelId: row.providerModelId,
    modelLabel: row.modelLabel,
    kind: row.kind as GenerationRow["kind"],
    prompt: row.prompt,
    params: row.params,
    references: row.references as GenerationReferenceRecord[],
    keyId: row.keyId,
    providerTaskId: row.providerTaskId,
    status: row.status as GenerationRow["status"],
    billed: row.billed,
    stale: row.stale,
    favorite: row.favorite,
    projectId: row.projectId,
    costSource: row.costSource as GenerationRow["costSource"],
    estimatedCost: row.estimatedCost as MicroUsdInt,
    pricedAt: row.pricedAt.toISOString(),
    realCost: row.realCost === null ? null : microUsd(row.realCost),
    rawCostUsd: row.rawCostUsd,
    isByok: row.isByok,
    outputs: (row.outputs ?? null) as GenerationOutputRecord[] | null,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt === null ? null : row.startedAt.toISOString(),
    completedAt: row.completedAt === null ? null : row.completedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Event → SQL patch. The money fields come ONLY from core `moneyFromUsage`
 * (billed/costSource decided there); `cancelled` touches neither `billed` nor
 * any cost column — the cancel is not a money event (2.7 reconciliation owns
 * the final truth).
 */
function patchFor(event: GenerationTransitionEvent, at: Date) {
  switch (event.kind) {
    case "running":
      return {
        status: "running" as const,
        providerTaskId: event.providerTaskId,
        startedAt: at,
        updatedAt: at,
      };
    case "succeeded": {
      const money = moneyFromUsage(event.usage);
      return {
        status: "completed" as const,
        outputs: event.outputs,
        completedAt: at,
        updatedAt: at,
        ...money,
      };
    }
    case "failed": {
      const money = moneyFromUsage(event.usage);
      return {
        status: "failed" as const,
        errorCode: event.code,
        errorMessage: event.plainMessage,
        stale: event.stale ?? false,
        completedAt: at,
        updatedAt: at,
        ...money,
      };
    }
    case "cancelled":
      // Cancelled is terminal too — but it is NOT a money event: neither
      // `billed` nor `costSource` is stamped here (Story 2.7: the
      // reconciliation leg owns the final money truth, and a mid-run cancel
      // may still incur charges). A cancelled row reads « Remboursé » only
      // once its determination resolved unbilled; while pending it shows the
      // pending copy.
      return {
        status: "cancelled" as const,
        completedAt: at,
        updatedAt: at,
      };
  }
}

const LIST_COLUMNS = {
  id: generations.id,
  userId: generations.userId,
  provider: generations.provider,
  providerModelId: generations.providerModelId,
  modelLabel: generations.modelLabel,
  kind: generations.kind,
  prompt: generations.prompt,
  params: generations.params,
  references: generations.references,
  keyId: generations.keyId,
  providerTaskId: generations.providerTaskId,
  status: generations.status,
  billed: generations.billed,
  stale: generations.stale,
  favorite: generations.favorite,
  projectId: generations.projectId,
  costSource: generations.costSource,
  estimatedCost: generations.estimatedCost,
  pricedAt: generations.pricedAt,
  realCost: generations.realCost,
  rawCostUsd: generations.rawCostUsd,
  isByok: generations.isByok,
  outputs: generations.outputs,
  errorCode: generations.errorCode,
  errorMessage: generations.errorMessage,
  createdAt: generations.createdAt,
  startedAt: generations.startedAt,
  completedAt: generations.completedAt,
  updatedAt: generations.updatedAt,
};

/**
 * The SLIM spend projection's column set (Story 4.1, extended by Story 4.2):
 * only what the day bucketing, the per-figure-rule breakdowns and the figure
 * rule consume — the query never selects the prompt/params/references/outputs
 * jsonb it does not need (< 200 ms p95). The two Story 4.2 grouping keys are
 * plain text columns; the read stays ONE bounded query.
 */
const SPEND_COLUMNS = {
  id: generations.id,
  kind: generations.kind,
  status: generations.status,
  billed: generations.billed,
  costSource: generations.costSource,
  realCost: generations.realCost,
  estimatedCost: generations.estimatedCost,
  provider: generations.provider,
  modelLabel: generations.modelLabel,
  createdAt: generations.createdAt,
};

/** The spend projection row mapper (the `toRow` twin — money stays branded). */
function toSpendRow(row: {
  id: string;
  kind: string;
  status: string;
  billed: boolean | null;
  costSource: string | null;
  realCost: number | null;
  estimatedCost: number;
  provider: string;
  modelLabel: string;
  createdAt: Date;
}): GenerationSpendRow {
  return {
    id: row.id,
    kind: row.kind as GenerationSpendRow["kind"],
    status: row.status as GenerationSpendRow["status"],
    billed: row.billed,
    costSource: row.costSource as GenerationSpendRow["costSource"],
    realCost: row.realCost === null ? null : microUsd(row.realCost),
    estimatedCost: microUsd(row.estimatedCost),
    provider: row.provider,
    modelLabel: row.modelLabel,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createDrizzleGenerations(database: DrizzleDb = db): GenerationsPort {
  return {
    async launch(command: GenerationLaunchCommand): Promise<{ id: string }> {
      await database.transaction(async (tx) => {
        await tx.insert(generations).values({
          id: command.id,
          userId: command.userId,
          provider: command.provider,
          providerModelId: command.providerModelId,
          modelLabel: command.modelLabel,
          kind: command.kind,
          prompt: command.prompt,
          params: command.params,
          references: [...command.references],
          keyId: command.keyId,
          status: "queued",
          // Tri-state: the determination opens pending — a queued row carries
          // no money verdict yet (Story 2.7).
          billed: null,
          stale: false,
          estimatedCost: command.estimatedCost,
          pricedAt: command.pricedAt,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        await sendGenerationJobInTransaction(tx, { generationId: command.id, keyId: command.keyId });
      });
      return { id: command.id };
    },

    async transition(id: string, event: GenerationTransitionEvent): Promise<void> {
      const at = event.at ?? new Date();
      const target = transitionTarget(event);
      // THE machine encoding: the guard derives from the core transition
      // table — never a hand-copied status list (queued → completed impossible).
      const sources = statusesThatCanTransitionTo(target);
      const patch = patchFor(event, at);
      await database
        .update(generations)
        .set(patch)
        .where(and(eq(generations.id, id), inArray(generations.status, sources)));
    },

    async get(id: string): Promise<GenerationRow | null> {
      const [row] = await database
        .select(LIST_COLUMNS)
        .from(generations)
        .where(eq(generations.id, id))
        .limit(1);
      return row ? toRow(row) : null;
    },

    async getForUser(id: string, userId: string): Promise<GenerationRow | null> {
      const [row] = await database
        .select(LIST_COLUMNS)
        .from(generations)
        .where(and(eq(generations.id, id), eq(generations.userId, userId)))
        .limit(1);
      return row ? toRow(row) : null;
    },

    async listForUser(userId: string): Promise<GenerationRow[]> {
      // The bounded listing must NEVER drop an ACTIVE row behind newer
      // terminal history: the newest-50 bound alone would make a running job
      // silently vanish from the strip/grid and its completion never announce
      // (no baseline entry). The active set rides alongside the bound — core
      // `mergeActiveGenerationRows` dedupes the two reads and applies the
      // final bound (LIMIT + active count, ≤ 10 concurrent jobs).
      const [recent, active] = await Promise.all([
        database
          .select(LIST_COLUMNS)
          .from(generations)
          .where(eq(generations.userId, userId))
          .orderBy(desc(generations.createdAt))
          .limit(GENERATIONS_LIST_LIMIT),
        database
          .select(LIST_COLUMNS)
          .from(generations)
          .where(
            and(
              eq(generations.userId, userId),
              inArray(generations.status, [...ACTIVE_GENERATION_STATUSES]),
            ),
          ),
      ]);
      return [...recent, ...active].map(toRow);
    },

    async touch(id: string): Promise<GenerationRow | null> {
      const [row] = await database
        .update(generations)
        .set({ updatedAt: new Date() })
        .where(eq(generations.id, id))
        .returning(LIST_COLUMNS);
      return row ? toRow(row) : null;
    },

    async setFavorite(id: string, userId: string, favorite: boolean): Promise<GenerationRow | null> {
      // THE guarded write (Story 3.5): the ownership guard is IN the WHERE —
      // a foreign or absent id matches nothing and resolves null.
      const [row] = await database
        .update(generations)
        .set({ favorite })
        .where(and(eq(generations.id, id), eq(generations.userId, userId)))
        .returning(LIST_COLUMNS);
      return row ? toRow(row) : null;
    },

    async setProject(id: string, userId: string, projectId: string | null): Promise<GenerationRow | null> {
      // THE guarded write (Story 3.6, the `setFavorite` twin): the ownership
      // guard is IN the WHERE — a foreign or absent id matches nothing and
      // resolves null. A non-null id replaces any previous project (at most
      // one); null detaches the row. Referential integrity is the FK's
      // (ON DELETE SET NULL), never application code.
      const [row] = await database
        .update(generations)
        .set({ projectId })
        .where(and(eq(generations.id, id), eq(generations.userId, userId)))
        .returning(LIST_COLUMNS);
      return row ? toRow(row) : null;
    },

    async remove(id: string, userId: string): Promise<boolean> {
      // THE guarded delete (Story 3.7, the `setProject` twin): the ownership
      // guard is IN the WHERE — a foreign or absent id matches nothing and
      // resolves false. Row-first removal is the core's sequencing concern
      // (its recorded output objects are deleted after this resolves).
      const deleted = await database
        .delete(generations)
        .where(and(eq(generations.id, id), eq(generations.userId, userId)))
        .returning(LIST_COLUMNS);
      return deleted.length > 0;
    },

    async listStaleRunning(before: Date): Promise<GenerationRow[]> {
      const rows = await database
        .select(LIST_COLUMNS)
        .from(generations)
        .where(and(eq(generations.status, "running"), lt(generations.updatedAt, before)));
      return rows.map(toRow);
    },

    async listStaleQueued(before: Date): Promise<GenerationRow[]> {
      const rows = await database
        .select(LIST_COLUMNS)
        .from(generations)
        .where(and(eq(generations.status, "queued"), lt(generations.updatedAt, before)));
      return rows.map(toRow);
    },

    async listPendingReconciliation(limit: number): Promise<GenerationRow[]> {
      // Terminal rows only (the closed machine, derived — never a hand-copied
      // list) whose billed determination is still open, oldest-first so the
      // oldest pending rows resolve first within the bounded tick.
      const terminalStatuses = GENERATION_STATUSES.filter(isTerminalStatus);
      const rows = await database
        .select(LIST_COLUMNS)
        .from(generations)
        .where(
          and(
            inArray(generations.status, terminalStatuses),
            isNull(generations.billed),
          ),
        )
        .orderBy(asc(generations.createdAt))
        .limit(limit);
      return rows.map(toRow);
    },

    async listSpendRowsForUser(userId: string): Promise<GenerationSpendRow[]> {
      // THE slim terminal-rows read (Story 4.1): the user stays in the WHERE,
      // the terminal set derives from the core machine (never a hand-copied
      // list), newest first — one bounded indexed query, jsonb untouched.
      const rows = await database
        .select(SPEND_COLUMNS)
        .from(generations)
        .where(
          and(
            eq(generations.userId, userId),
            inArray(generations.status, GENERATION_STATUSES.filter(isTerminalStatus)),
          ),
        )
        .orderBy(desc(generations.createdAt));
      return rows.map(toSpendRow);
    },

    async reconcileGenerationCost(id: string, usage: GenerationUsage | null): Promise<boolean> {
      // THE guarded write: billed IS NULL only — a row whose determination has
      // landed (response usage or an earlier reconcile) is never rewritten.
      // The money fields come ONLY from the core mapping (usage → real cost
      // billed true; null usage → resolve-without-figure estimated/unbilled).
      const money = usage === null ? estimatedMoneyFields() : moneyFromUsage(usage);
      const updated = await database
        .update(generations)
        .set({ ...money, updatedAt: new Date() })
        .where(
          and(
            eq(generations.id, id),
            isNull(generations.billed),
            inArray(generations.status, GENERATION_STATUSES.filter(isTerminalStatus)),
          ),
        )
        .returning({ id: generations.id });
      return updated.length > 0;
    },
  };
}
