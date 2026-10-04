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
import { and, desc, eq, inArray, lt } from "drizzle-orm";

import { transitionTarget } from "../../ports/generations.port";
import type {
  GenerationLaunchCommand,
  GenerationTransitionEvent,
  GenerationsPort,
} from "../../ports/generations.port";
import {
  ACTIVE_GENERATION_STATUSES,
  GENERATIONS_LIST_LIMIT,
  moneyFromUsage,
  statusesThatCanTransitionTo,
  type GenerationOutputRecord,
  type GenerationReferenceRecord,
  type GenerationRow,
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
      // Cancelled is terminal too: it carries the contract's costSource (the
      // money display truth stays « Remboursé » via billed alone); billed is
      // never written here (2.7 reconciliation owns the final money truth).
      return {
        status: "cancelled" as const,
        costSource: "estimated" as const,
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
          billed: false,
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
  };
}
