/**
 * core/spend — the derived spend domain (Story 4.1, FR-10, AD-5/AD-10).
 * Every figure derives EXCLUSIVELY from queries over the `generations` rows
 * through the GenerationsPort — no separate spend table, no manual entry, no
 * re-estimation; a total is the exact sum of the row figures. One module owns
 * BOTH authorities:
 *  - THE day-bucketing authority: day keys derive from the ONE timezone
 *    constant (`SPEND_DAY_TIMEZONE`, default UTC) applied in queries only —
 *    the UI labels the buckets with French `Intl` formatting in the SAME
 *    timezone and never re-buckets.
 *  - THE per-row figure authority: mirrors the card's `generationMoneyLabel`
 *    truth (a cancelled unbilled row is « Remboursé » and contributes 0, a
 *    provider-confirmed real cost is the truth, otherwise the frozen estimate
 *    carries the « estimé » flag — pending rows included, the dashboard must
 *    account for every terminal row and has no other stored figure).
 */
import type { GenerationSpendRow } from "../../ports/generations.port";
import type { MicroUsdInt } from "../shared/micro-usd";
import { microUsd } from "../shared/micro-usd";

import { getGenerations } from "../jobs/registry";

/**
 * THE day-bucketing timezone (AD-10): ONE named constant, applied in queries
 * only. A future change re-buckets every surface through this one module —
 * the UI never owns a timezone decision.
 */
export const SPEND_DAY_TIMEZONE = "UTC";

/** The per-row spend figure: the money value AND whether it is an estimate. */
export interface SpendFigure {
  readonly micros: MicroUsdInt;
  readonly estimated: boolean;
}

/**
 * THE one per-row figure rule (the card's `generationMoneyLabel` truth):
 *   cancelled && billed === false  → 0 (« Remboursé » — never charged)
 *   realCost !== null              → realCost (provider-confirmed truth)
 *   else (estimated OR pending)    → estimatedCost, flagged « estimé »
 * Pending rows (`billed === null`) contribute their frozen `estimatedCost`
 * WITH the flag: the dashboard accounts for every terminal row and has no
 * other stored figure — the estimate is shown as an estimate, never posed as
 * provider-confirmed.
 */
export function spendFigureOf(
  row: Pick<GenerationSpendRow, "status" | "billed" | "realCost" | "estimatedCost">,
): SpendFigure {
  if (row.status === "cancelled" && row.billed === false) {
    return { micros: microUsd(0), estimated: false };
  }
  if (row.realCost !== null) {
    return { micros: row.realCost, estimated: false };
  }
  return { micros: row.estimatedCost, estimated: true };
}

/** One day bucket of the spend-to-date listing. */
export interface SpendDayBucket {
  /** ISO calendar date (YYYY-MM-DD) in SPEND_DAY_TIMEZONE. */
  readonly dayKey: string;
  /** Every terminal row of the day — image/video/audio alike. */
  readonly generationCount: number;
  readonly imageCount: number;
  readonly videoCount: number;
  /** The exact sum of the day's per-row figures. */
  readonly totalMicros: MicroUsdInt;
  /** True when ANY figure of the day is an estimate. */
  readonly estimated: boolean;
}

/** The closed spend-to-date read the page renders. */
export interface SpendByDay {
  readonly buckets: SpendDayBucket[];
  /** Spend to date — the exact sum over ALL bucketed rows. */
  readonly totalMicros: MicroUsdInt;
  readonly hasRows: boolean;
}

/** Day-key formatter: calendar date in the ONE timezone (en-CA → YYYY-MM-DD). */
const DAY_KEY_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: SPEND_DAY_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The ISO calendar date (in SPEND_DAY_TIMEZONE) of a row's launch instant. */
export function spendDayKey(createdAtIso: string): string {
  return DAY_KEY_FORMATTER.format(new Date(createdAtIso));
}

interface MutableDayBucket {
  generationCount: number;
  imageCount: number;
  videoCount: number;
  totalMicros: number;
  estimated: boolean;
}

/**
 * THE day-bucketing authority: group terminal rows by launch day (in the ONE
 * timezone), count the kind split (non-image/non-video kinds count in
 * Générations only), and sum the exact per-row figures. Buckets exist only
 * for days WITH rows (spend-to-date listing, no zero-fill), newest first.
 */
export function bucketSpendByDay(rows: readonly GenerationSpendRow[]): SpendDayBucket[] {
  const byDay = new Map<string, MutableDayBucket>();
  for (const row of rows) {
    const dayKey = spendDayKey(row.createdAt);
    const bucket =
      byDay.get(dayKey) ??
      { generationCount: 0, imageCount: 0, videoCount: 0, totalMicros: 0, estimated: false };
    bucket.generationCount += 1;
    if (row.kind === "image") {
      bucket.imageCount += 1;
    } else if (row.kind === "video") {
      bucket.videoCount += 1;
    }
    const figure = spendFigureOf(row);
    bucket.totalMicros += figure.micros;
    bucket.estimated = bucket.estimated || figure.estimated;
    byDay.set(dayKey, bucket);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([dayKey, bucket]) => ({
      dayKey,
      generationCount: bucket.generationCount,
      imageCount: bucket.imageCount,
      videoCount: bucket.videoCount,
      totalMicros: microUsd(bucket.totalMicros),
      estimated: bucket.estimated,
    }));
}

/**
 * The Dépenses page's ONE read: the port's slim terminal-rows listing
 * (newest first) → day buckets + the spend-to-date exact total. Zero rows
 * keeps the pinned first-launch empty state on the page (the `hasRows`
 * guard).
 */
export async function spendByDay(userId: string): Promise<SpendByDay> {
  const rows = await getGenerations().listSpendRowsForUser(userId);
  const buckets = bucketSpendByDay(rows);
  return {
    buckets,
    totalMicros: microUsd(buckets.reduce((sum, bucket) => sum + bucket.totalMicros, 0)),
    hasRows: rows.length > 0,
  };
}
