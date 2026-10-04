/**
 * core/spend (Story 4.1 — FR-10 / AD-5 / AD-10; extended by Story 4.2):
 * pure unit pins of THE authorities — the per-row figure rule (the card's
 * money truth, including the « Remboursé » zero and the pending-row
 * estimate), the day bucketing (one TZ constant, exact sums, kind split,
 * newest first, no zero-fill), the per-provider/per-model breakdowns
 * (grouping, exact sums, share rounding, ordering, estimated-flag travel)
 * and the page-facing `spendByDay` read shape including the selection
 * isolation.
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
  spendBreakdowns,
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
    provider: "openrouter",
    modelLabel: "Flux 1.1 Pro",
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

describe("spendBreakdowns (Story 4.2)", () => {
  it("groups by provider id and model label with catalog labels, EXACT sums, cost-desc ordering and share rounding", () => {
    const rows = [
      // OpenRouter group: 57_000 + 19_000 (pending estimate) = 76_000.
      spendRow({ id: "a", provider: "openrouter", modelLabel: "Flux 1.1 Pro", realCost: microUsd(57_000) }),
      spendRow({
        id: "b",
        provider: "openrouter",
        modelLabel: "Kling 2.1",
        billed: null,
        costSource: null,
        realCost: null,
        estimatedCost: microUsd(19_000),
      }),
      // Wavespeed group: 1_200_000.
      spendRow({
        id: "c",
        kind: "video",
        provider: "wavespeed",
        modelLabel: "Flux 1.1 Pro",
        realCost: microUsd(1_200_000),
      }),
      // Unknown provider id: the raw id IS the label (fallback).
      spendRow({
        id: "d",
        provider: "mystic",
        modelLabel: "Scribe",
        realCost: microUsd(5_000),
      }),
    ];

    const { providers, models } = spendBreakdowns(rows);

    // Grand total = 1_280_000; shares: wavespeed 94 % (93.75), openrouter 6 % (5.94), mystic 0 % (0.39).
    expect(providers).toEqual([
      {
        key: "wavespeed",
        label: "WaveSpeedAI",
        totalMicros: microUsd(1_200_000),
        estimated: false,
        sharePercent: 94,
      },
      {
        key: "openrouter",
        label: "OpenRouter",
        totalMicros: microUsd(76_000),
        estimated: true,
        sharePercent: 6,
      },
      {
        key: "mystic",
        label: "mystic",
        totalMicros: microUsd(5_000),
        estimated: false,
        sharePercent: 0,
      },
    ]);
    // Models: « Flux 1.1 Pro » = 57_000 + 1_200_000 = 1_257_000 (98 %),
    // « Kling 2.1 » = 19_000 (1 %), « Scribe » = 5_000 (0 %). The model
    // identity IS the modelLabel — label and key alike.
    expect(models).toEqual([
      {
        key: "Flux 1.1 Pro",
        label: "Flux 1.1 Pro",
        totalMicros: microUsd(1_257_000),
        estimated: false,
        sharePercent: 98,
      },
      {
        key: "Kling 2.1",
        label: "Kling 2.1",
        totalMicros: microUsd(19_000),
        estimated: true,
        sharePercent: 1,
      },
      {
        key: "Scribe",
        label: "Scribe",
        totalMicros: microUsd(5_000),
        estimated: false,
        sharePercent: 0,
      },
    ]);
  });

  it("the share rule is nearest-integer AT the 0.5 boundary — round half up, no reconciliation", () => {
    // Grand total 40; entry shares 1/40 = 2.5 % and 39/40 = 97.5 % — BOTH
    // land exactly on a .5 boundary: Math.round rounds UP (3 and 98), and
    // the shares sum to 101 — the documented non-reconciliation.
    const rows = [
      spendRow({ id: "a", provider: "openrouter", realCost: microUsd(1) }),
      spendRow({ id: "b", provider: "wavespeed", realCost: microUsd(39) }),
    ];
    const { providers } = spendBreakdowns(rows);
    expect(providers.map((entry) => entry.sharePercent)).toEqual([98, 3]);
  });

  it("a cost tie breaks on label ASCENDING", () => {
    const rows = [
      spendRow({ id: "a", provider: "wavespeed", modelLabel: "Zeta", realCost: microUsd(10_000) }),
      spendRow({ id: "b", provider: "openrouter", modelLabel: "Alpha", realCost: microUsd(10_000) }),
    ];
    const { providers, models } = spendBreakdowns(rows);
    expect(providers.map((entry) => entry.label)).toEqual(["OpenRouter", "WaveSpeedAI"]);
    expect(models.map((entry) => entry.label)).toEqual(["Alpha", "Zeta"]);
  });

  it("a ZERO grand total (all « Remboursé ») renders every bar share 0 with exact 0 figures", () => {
    const rows = [
      spendRow({
        id: "a",
        status: "cancelled",
        billed: false,
        costSource: null,
        realCost: null,
      }),
      spendRow({
        id: "b",
        status: "cancelled",
        billed: false,
        costSource: null,
        realCost: null,
        provider: "wavespeed",
        modelLabel: "Kling 2.1",
      }),
    ];
    const { providers, models } = spendBreakdowns(rows);
    for (const entry of [...providers, ...models]) {
      expect(entry.totalMicros).toBe(microUsd(0));
      expect(entry.sharePercent).toBe(0);
      expect(entry.estimated).toBe(false);
    }
  });

  it("the « estimé » flag travels with a group when ANY of its rows is an estimate", () => {
    const rows = [
      spendRow({ id: "a", modelLabel: "Mixte", realCost: microUsd(57_000) }),
      spendRow({
        id: "b",
        modelLabel: "Mixte",
        billed: null,
        costSource: null,
        realCost: null,
        estimatedCost: microUsd(19_000),
      }),
      spendRow({ id: "c", modelLabel: "Exact", realCost: microUsd(57_000) }),
    ];
    const { models } = spendBreakdowns(rows);
    expect(models.map((entry) => entry.estimated)).toEqual([true, false]);
  });

  it("empty rows produce empty breakdowns", () => {
    expect(spendBreakdowns([])).toEqual({ providers: [], models: [] });
  });
});

describe("spendByDay selection isolation (Story 4.2)", () => {
  it("a provider selection isolates the BUCKETS only — the global total and breakdowns stay FULL", async () => {
    const rows = [
      spendRow({ id: "a", provider: "openrouter", realCost: microUsd(57_000) }),
      spendRow({
        id: "b",
        kind: "video",
        provider: "wavespeed",
        modelLabel: "Kling 2.1",
        realCost: microUsd(1_200_000),
      }),
    ];
    listSpendRowsForUserMock.mockResolvedValue(rows);

    const result = await spendByDay("user-1", { kind: "provider", key: "openrouter" });

    // ONE read — the isolation never re-queries the port.
    expect(listSpendRowsForUserMock).toHaveBeenCalledTimes(1);
    // The day table only shows the selected provider's rows.
    expect(result.buckets).toHaveLength(1);
    expect(result.buckets[0]!.totalMicros).toBe(microUsd(57_000));
    // The AD-5 anchor: the header total stays the GLOBAL exact sum.
    expect(result.totalMicros).toBe(microUsd(1_257_000));
    // The breakdowns stay the FULL picture.
    expect(result.providers).toHaveLength(2);
    expect(result.models).toHaveLength(2);
    // The validated view carries the entry's own exact total.
    expect(result.selection).toEqual({
      kind: "provider",
      key: "openrouter",
      label: "OpenRouter",
      isolatedMicros: microUsd(57_000),
    });
  });

  it("a model selection isolates by modelLabel (the URL-decoded label key)", async () => {
    const rows = [
      spendRow({ id: "a", modelLabel: "Flux 1.1 Pro", realCost: microUsd(57_000) }),
      spendRow({ id: "b", modelLabel: "Kling 2.1", realCost: microUsd(43_000) }),
    ];
    listSpendRowsForUserMock.mockResolvedValue(rows);

    const result = await spendByDay("user-1", { kind: "model", key: "Kling 2.1" });

    expect(result.buckets[0]!.totalMicros).toBe(microUsd(43_000));
    expect(result.selection).toEqual({
      kind: "model",
      key: "Kling 2.1",
      label: "Kling 2.1",
      isolatedMicros: microUsd(43_000),
    });
  });

  it("a selection matching NO rendered entry degrades to no selection (null view, full surface)", async () => {
    const rows = [spendRow({ id: "a", provider: "openrouter" })];
    listSpendRowsForUserMock.mockResolvedValue(rows);

    const unknownKey = await spendByDay("user-1", { kind: "model", key: "inconnu" });
    const unknownBy = await spendByDay("user-1", { kind: "provider", key: "mystic" });

    expect(unknownKey.selection).toBeNull();
    expect(unknownKey.buckets).toHaveLength(1);
    expect(unknownBy.selection).toBeNull();
  });

  it("no selection keeps the full day buckets and a null selection view", async () => {
    const rows = [spendRow({ id: "a", provider: "openrouter" })];
    listSpendRowsForUserMock.mockResolvedValue(rows);

    const noArg = await spendByDay("user-1");
    const explicitNull = await spendByDay("user-1", null);

    expect(noArg.selection).toBeNull();
    expect(explicitNull.selection).toBeNull();
    expect(noArg.buckets).toHaveLength(1);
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

    expect(result).toEqual({
      buckets: [],
      totalMicros: microUsd(0),
      hasRows: false,
      providers: [],
      models: [],
      selection: null,
    });
  });
});
