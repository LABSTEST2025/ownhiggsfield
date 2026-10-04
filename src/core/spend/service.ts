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
import { getCatalogEntry, isProviderId } from "../providers/catalog";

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

/**
 * One breakdown entry (Story 4.2): a provider or model group over the SAME
 * terminal rows the day buckets read — the exact per-figure-rule sum, the
 * « estimé » flag and the entry's share of the grand total.
 */
export interface SpendBreakdownEntry {
  /** The URL-safe selection key (raw provider id, or the model label). */
  readonly key: string;
  /** The operator-visible identity (French provider label / model label). */
  readonly label: string;
  /** The exact sum of the group's per-row figures. */
  readonly totalMicros: MicroUsdInt;
  /** True when ANY figure of the group is an estimate. */
  readonly estimated: boolean;
  /** The entry's share of the grand total, nearest integer (0 on a zero total). */
  readonly sharePercent: number;
}

/** Which axis a selection isolates (Story 4.2). */
export type SpendSelectionKind = "provider" | "model";

/**
 * The raw selection as it rides the URL seam (`?by=<kind>&value=<key>`) —
 * NOT yet validated: an unknown key degrades to no selection, never an error.
 */
export interface SpendSelectionInput {
  readonly kind: SpendSelectionKind;
  readonly key: string;
}

/**
 * The VALIDATED selection view: data-driven — a selection exists ONLY when a
 * rendered breakdown entry carries that key. `isolatedMicros` is the exact
 * sum of the selected group's row figures (the entry's own total).
 */
export interface SpendSelection {
  readonly kind: SpendSelectionKind;
  readonly key: string;
  readonly label: string;
  readonly isolatedMicros: MicroUsdInt;
}

/** The closed spend-to-date read the page renders. */
export interface SpendByDay {
  readonly buckets: SpendDayBucket[];
  /** Spend to date — the exact sum over ALL bucketed rows (NEVER isolated). */
  readonly totalMicros: MicroUsdInt;
  readonly hasRows: boolean;
  /** Story 4.2 breakdowns — always the FULL picture, never selection-filtered. */
  readonly providers: SpendBreakdownEntry[];
  readonly models: SpendBreakdownEntry[];
  /** The validated selection view — null when none or when the key matched nothing. */
  readonly selection: SpendSelection | null;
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
 * THE breakdown authority (Story 4.2): group the SAME terminal rows by
 * provider id and by model label, summing the exact per-row figures — no
 * second query, no separate aggregation (AD-5). Rows sort by cost descending
 * (tie: label ascending); shares are each entry's exact proportion of the
 * grand total, nearest integer, with NO forced reconciliation (shares may sum
 * to 99 or 101 — each is individually true). A zero grand total (all
 * « Remboursé ») renders every share 0. The provider label resolves through
 * the closed catalog, with the raw id as the fallback for an unknown id.
 */
export function spendBreakdowns(rows: readonly GenerationSpendRow[]): {
  providers: SpendBreakdownEntry[];
  models: SpendBreakdownEntry[];
} {
  interface MutableEntry {
    label: string;
    totalMicros: number;
    estimated: boolean;
  }
  const group = (keyOf: (row: GenerationSpendRow) => string, labelOf: (key: string) => string) => {
    const byKey = new Map<string, MutableEntry>();
    let grandTotal = 0;
    for (const row of rows) {
      const key = keyOf(row);
      const entry = byKey.get(key) ?? { label: labelOf(key), totalMicros: 0, estimated: false };
      const figure = spendFigureOf(row);
      entry.totalMicros += figure.micros;
      entry.estimated = entry.estimated || figure.estimated;
      byKey.set(key, entry);
      grandTotal += figure.micros;
    }
    return [...byKey.entries()]
      .sort(([, entryA], [, entryB]) =>
        entryB.totalMicros !== entryA.totalMicros
          ? entryB.totalMicros - entryA.totalMicros
          : entryA.label.localeCompare(entryB.label),
      )
      .map(([key, entry]): SpendBreakdownEntry => ({
        key,
        label: entry.label,
        totalMicros: microUsd(entry.totalMicros),
        estimated: entry.estimated,
        sharePercent:
          grandTotal === 0 ? 0 : Math.round((entry.totalMicros / grandTotal) * 100),
      }));
  };
  return {
    providers: group(
      (row) => row.provider,
      (key) => (isProviderId(key) ? getCatalogEntry(key).label : key),
    ),
    models: group(
      (row) => row.modelLabel,
      (key) => key,
    ),
  };
}

/** The rows a selection isolates: the selected provider's or model's rows. */
function rowsOfSelection(
  rows: readonly GenerationSpendRow[],
  selection: SpendSelectionInput,
): GenerationSpendRow[] {
  return rows.filter((row) =>
    selection.kind === "provider" ? row.provider === selection.key : row.modelLabel === selection.key,
  );
}

/**
 * The Dépenses page's ONE read: the port's slim terminal-rows listing
 * (newest first) → day buckets + the spend-to-date exact total + the Story
 * 4.2 breakdowns. Zero rows keeps the pinned first-launch empty state on the
 * page (the `hasRows` guard). The optional selection (the URL seam's parsed
 * `?by`/`?value`) isolates the BUCKETS only — the spend-to-date total stays
 * the GLOBAL exact sum (the AD-5 anchor) and the breakdowns stay the full
 * picture. A selection matching no entry degrades to NO selection (null
 * view), never an error — data-driven validation against the rendered
 * breakdown entries.
 */
export async function spendByDay(
  userId: string,
  selection?: SpendSelectionInput | null,
): Promise<SpendByDay> {
  const rows = await getGenerations().listSpendRowsForUser(userId);
  const breakdowns = spendBreakdowns(rows);
  // Data-driven validation: a parsed selection exists ONLY when a rendered
  // breakdown entry carries that key — a stale/unknown key degrades to no
  // selection, never an error.
  let selectionView: SpendSelection | null = null;
  let activeSelection: SpendSelectionInput | null = null;
  if (selection !== undefined && selection !== null) {
    const entries =
      selection.kind === "provider" ? breakdowns.providers : breakdowns.models;
    const matched = entries.find((entry) => entry.key === selection.key);
    if (matched !== undefined) {
      activeSelection = selection;
      selectionView = {
        kind: selection.kind,
        key: matched.key,
        label: matched.label,
        isolatedMicros: matched.totalMicros,
      };
    }
  }
  const buckets =
    activeSelection === null
      ? bucketSpendByDay(rows)
      : bucketSpendByDay(rowsOfSelection(rows, activeSelection));
  // The AD-5 anchor: the spend-to-date total stays the GLOBAL exact sum over
  // ALL rows — never the isolated buckets' sum.
  const totalMicros = microUsd(rows.reduce((sum, row) => sum + spendFigureOf(row).micros, 0));
  return {
    buckets,
    totalMicros,
    hasRows: rows.length > 0,
    providers: breakdowns.providers,
    models: breakdowns.models,
    selection: selectionView,
  };
}
