/**
 * core/spend (Story 4.1 — FR-10 / AD-5 / AD-10): pure unit pins of THE two
 * authorities — the per-row figure rule (the card's money truth, including
 * the « Remboursé » zero and the pending-row estimate) and the day
 * bucketing (one TZ constant, exact sums, kind split, newest first, no
 * zero-fill), plus the page-facing `spendByDay` read shape.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GenerationSpendRow } from "../src/ports/generations.port";
import { microUsd, formatUsd } from "../src/core/shared/micro-usd";

const listSpendRowsForUserMock = vi.hoisted(() => vi.fn());
vi.mock("../src/core/jobs/registry", () => ({
  getGenerations: () => ({ listSpendRowsForUser: listSpendRowsForUserMock }),
}));

const {
  SPEND_DAY_TIMEZONE,
  spendFigureOf,
  spendDayKey,
  bucketSpendByDay,
  spendByDay,
} = await import("../src/core/spend/service");

/** One terminal spend row as the port returns it. */
function spendRow(overrides: Partial<GenerationSpendRow> = {}): GenerationSpendRow {
  return {
    id: "gen-1",
    kind: "image",
    status: "completed",
    billed: true,
    costSource: "provider",
    realCost: microUsd(57_000),
    estimatedCost: microUsd(19_000),
    createdAt: new Date("2026-10-04T20:15:00Z").toISOString(),
    ...overrides,
  };
}

beforeEach(() => {
  listSpendRowsForUserMock.mockReset();
});

describe("core/spend figure rule (Story 4.1)", () => {
  it("the ONE timezone constant is UTC by default", () => {
    expect(SPEND_DAY_TIMEZONE).toBe("UTC");
  });

  it("a cancelled unbilled row (« Remboursé ») contributes 0 — never an estimate", () => {
    expect(
      spendFigureOf({
        status: "cancelled",
        billed: false,
        realCost: null,
        estimatedCost: microUsd(19_000),
      }),
    ).toEqual({ micros: microUsd(0), estimated: false });
  });

  it("a provider-confirmed real cost is the truth — not an estimate", () => {
    expect(
      spendFigureOf({
        status: "completed",
        billed: true,
        realCost: microUsd(57_000),
        estimatedCost: microUsd(19_000),
      }),
    ).toEqual({ micros: microUsd(57_000), estimated: false });
  });

  it("a pending terminal row (billed null) counts its frozen estimate, flagged « estimé »", () => {
    expect(
      spendFigureOf({
        status: "completed",
        billed: null,
        realCost: null,
        estimatedCost: microUsd(19_000),
      }),
    ).toEqual({ micros: microUsd(19_000), estimated: true });
  });

  it("a resolved-estimated row (billed false, no real cost) counts its estimate", () => {
    expect(
      spendFigureOf({
        status: "failed",
        billed: false,
        realCost: null,
        estimatedCost: microUsd(19_000),
      }),
    ).toEqual({ micros: microUsd(19_000), estimated: true });
  });

  it("a cancelled row still pending its determination counts its estimate (not yet « Remboursé »)", () => {
    expect(
      spendFigureOf({
        status: "cancelled",
        billed: null,
        realCost: null,
        estimatedCost: microUsd(19_000),
      }),
    ).toEqual({ micros: microUsd(19_000), estimated: true });
  });
});

describe("core/spend day bucketing (Story 4.1)", () => {
  it("day keys are ISO calendar dates in SPEND_DAY_TIMEZONE (UTC)", () => {
    expect(spendDayKey(new Date("2026-10-04T20:15:00Z").toISOString())).toBe("2026-10-04");
    expect(spendDayKey(new Date("2026-10-03T23:59:59Z").toISOString())).toBe("2026-10-03");
    expect(spendDayKey(new Date("2026-10-04T00:00:00Z").toISOString())).toBe("2026-10-04");
  });

  it("groups rows by launch day, counts the kind split and sums the figures EXACTLY — newest first", () => {
    const buckets = bucketSpendByDay([
      spendRow({ id: "gen-img-4", realCost: microUsd(57_000), createdAt: new Date("2026-10-04T20:15:00Z").toISOString() }),
      spendRow({
        id: "gen-vid-4",
        kind: "video",
        realCost: microUsd(1_200_000),
        createdAt: new Date("2026-10-04T01:00:00Z").toISOString(),
      }),
      spendRow({
        id: "gen-img-3",
        billed: null,
        costSource: null,
        realCost: null,
        createdAt: new Date("2026-10-03T23:30:00Z").toISOString(),
      }),
    ]);

    expect(buckets).toHaveLength(2);
    const [day4, day3] = buckets;
    expect(day4!.dayKey).toBe("2026-10-04");
    expect(day4!.generationCount).toBe(2);
    expect(day4!.imageCount).toBe(1);
    expect(day4!.videoCount).toBe(1);
    expect(day4!.totalMicros).toBe(microUsd(1_257_000));
    expect(day4!.estimated).toBe(false);
    expect(day3!.dayKey).toBe("2026-10-03");
    expect(day3!.generationCount).toBe(1);
    expect(day3!.imageCount).toBe(1);
    expect(day3!.videoCount).toBe(0);
    expect(day3!.totalMicros).toBe(microUsd(19_000));
    expect(day3!.estimated).toBe(true);
  });

  it("a cancelled unbilled row counts in Générations/images/vidéos but contributes 0 to the cost", () => {
    const buckets = bucketSpendByDay([
      spendRow({ id: "gen-ok", realCost: microUsd(57_000) }),
      spendRow({
        id: "gen-cancel",
        kind: "video",
        status: "cancelled",
        billed: false,
        costSource: null,
        realCost: null,
      }),
    ]);

    expect(buckets).toHaveLength(1);
    expect(buckets[0]!.generationCount).toBe(2);
    expect(buckets[0]!.imageCount).toBe(1);
    expect(buckets[0]!.videoCount).toBe(1);
    expect(buckets[0]!.totalMicros).toBe(microUsd(57_000));
    expect(buckets[0]!.estimated).toBe(false);
  });

  it("non-image/non-video kinds (audio) count in Générations only", () => {
    const buckets = bucketSpendByDay([
      spendRow({ id: "gen-audio", kind: "audio", realCost: microUsd(1_000) }),
    ]);

    expect(buckets[0]!.generationCount).toBe(1);
    expect(buckets[0]!.imageCount).toBe(0);
    expect(buckets[0]!.videoCount).toBe(0);
  });

  it("empty input buckets nothing (spend-to-date listing, no zero-fill)", () => {
    expect(bucketSpendByDay([])).toEqual([]);
  });

  it("the bucket total is ALWAYS the exact sum of the per-row figures", () => {
    const rows = [
      spendRow({ id: "a", realCost: microUsd(4_200_000) }),
      spendRow({ id: "b", billed: null, costSource: null, realCost: null, estimatedCost: microUsd(19_000) }),
      spendRow({ id: "c", status: "cancelled", billed: false, costSource: null, realCost: null }),
      spendRow({ id: "d", billed: false, costSource: "estimated", realCost: null }),
    ];
    const buckets = bucketSpendByDay(rows);
    const expected = 4_200_000 + 19_000 + 0 + 19_000;
    expect(buckets[0]!.totalMicros).toBe(microUsd(expected));
    expect(buckets[0]!.estimated).toBe(true);
  });
});

describe("spendByDay read (Story 4.1)", () => {
  it("reads the port's slim terminal rows once and returns buckets + exact total + hasRows", async () => {
    const rows = [
      spendRow({ id: "a", realCost: microUsd(57_000) }),
      spendRow({ id: "b", billed: null, costSource: null, realCost: null, createdAt: new Date("2026-10-03T10:00:00Z").toISOString() }),
    ];
    listSpendRowsForUserMock.mockResolvedValue(rows);

    const result = await spendByDay("user-1");

    expect(listSpendRowsForUserMock).toHaveBeenCalledWith("user-1");
    expect(result.hasRows).toBe(true);
    expect(result.buckets).toHaveLength(2);
    expect(result.totalMicros).toBe(microUsd(76_000));
  });

  it("zero rows keeps the empty read shape (hasRows false, no bucket, total 0)", async () => {
    listSpendRowsForUserMock.mockResolvedValue([]);

    const result = await spendByDay("user-1");

    expect(result).toEqual({ buckets: [], totalMicros: microUsd(0), hasRows: false });
  });
});
