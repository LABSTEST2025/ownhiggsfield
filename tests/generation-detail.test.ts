/**
 * Story 3.2 — the core dossier read (`getGenerationDetailView`) and its
 * helpers: the full row as ONE core-mapped closed shape — full prompt (never
 * the excerpt), schema-labeled full parameter list with the drift tolerance,
 * seed only when the row carries one, core duration label, the single money
 * mapping, REFERENCE_SLOTS slot labels, per-request signed URLs for outputs
 * AND references (one failed mint drops that item only), and null for an
 * absent or foreign row (existence never leaked).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { microUsd, formatUsd } from "../src/core/shared/micro-usd";
import type { ParameterSchema } from "../src/ports/catalog.port";
import type { GenerationRow } from "../src/core/jobs/generation";

const SCHEMA: ParameterSchema = {
  fields: [
    { id: "ratio", label: "Ratio", kind: "select", options: ["1:1", "16:9"], default: "1:1" },
    { id: "output_count", label: "Nombre d'images", kind: "number", min: 1, max: 4, default: 1 },
  ],
};

const FULL_PROMPT =
  "un chat astronaute en pixel art, casque reflétant la terre, lumière douce, cadre carré, style rétro années 80, très détaillé";

function row(overrides: Partial<GenerationRow> = {}): GenerationRow {
  return {
    id: "gen-1",
    userId: "user-1",
    provider: "openrouter",
    providerModelId: "openrouter/test-image",
    modelLabel: "Test Image",
    kind: "image",
    prompt: FULL_PROMPT,
    params: { ratio: "16:9", output_count: 2 },
    references: [
      { slot: "depart", key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 9 },
      { slot: "fin", key: "references/user-1/gen-1/fin.png", contentType: "image/png", bytes: 9 },
    ],
    keyId: "key-1",
    providerTaskId: "task-1",
    status: "completed",
    billed: true,
    stale: false,
    favorite: false,
    projectId: null,
    costSource: "provider",
    estimatedCost: microUsd(5_000_000),
    pricedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    realCost: microUsd(4_200_000),
    rawCostUsd: 4.2,
    isByok: false,
    outputs: [{ key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 9 }],
    errorCode: null,
    errorMessage: null,
    createdAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    startedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    completedAt: new Date("2026-10-04T10:01:00Z").toISOString(),
    updatedAt: new Date("2026-10-04T10:01:00Z").toISOString(),
    ...overrides,
  };
}

const getForUserMock = vi.fn();
const signedGetUrl = vi.fn(async (key: string, _options?: { ttlSeconds: number }) => `https://signed/${key}`);

const { registerGenerations } = await import("../src/core/jobs/registry");
const { registerStorage } = await import("../src/core/storage/registry");
const { registerProvider } = await import("../src/core/providers/registry");

beforeEach(() => {
  vi.clearAllMocks();
  getForUserMock.mockImplementation(async (id: string, userId: string) =>
    id === "gen-1" && userId === "user-1" ? row() : null,
  );
  signedGetUrl.mockImplementation(async (key: string) => `https://signed/${key}`);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function registerPorts() {
  registerGenerations({
    async launch() {
      throw new Error("not used");
    },
    async transition() {},
    async get() {
      return null;
    },
    async getForUser(...args: unknown[]) {
      return getForUserMock(...args);
    },
    async listForUser() {
      return [];
    },
    async touch() {
      return null;
    },
    async listStaleRunning() {
      return [];
    },
    async listStaleQueued() {
      return [];
    },
    async listPendingReconciliation() {
      return [];
    },
    async setProject() { return null; },
    async remove() { return false; },
    async setFavorite() { return null; },
    async reconcileGenerationCost() {
      return false;
    },
    async listSpendRowsForUser() { return []; }
  });
  registerStorage({
    async deleteObject() {},
    async get() { return null; },
    async put() {
      throw new Error("not used");
    },
    signedGetUrl,
  });
  registerProvider("openrouter", {
    port: {
      id: "openrouter",
      getBalance: async () => ({ balanceMicroUsd: null, unlimited: false, usage: null }),
      submit: async () => "task-1",
      poll: async () => ({ status: "queued", outputs: { outputs: [] }, usageCost: null }),
      cancel: async () => {},
      getBillingRecords: async () => [],
    },
    fetchCatalog: async () => ({ provider: "openrouter", models: [], modalities: [], fetchedAt: new Date() }),
    getParameterSchema: () => SCHEMA,
    schemaFromSurface: () => null,
  });
}

describe("getGenerationDetailView (Story 3.2 core dossier read)", () => {
  it("carries the FULL prompt (never the excerpt) and the labeled parameters", async () => {
    registerPorts();
    const { getGenerationDetailView } = await import("../src/core/jobs/generation");

    const detail = await getGenerationDetailView("user-1", "gen-1");

    expect(detail).not.toBeNull();
    expect(detail!.prompt).toBe(FULL_PROMPT);
    expect(detail!.prompt.length).toBeGreaterThan(80); // beyond the card excerpt
    expect(detail!.parameters).toEqual([
      { label: "Ratio", value: "16:9" },
      { label: "Nombre d'images", value: "2" },
    ]);
    expect(detail!.modelLabel).toBe("Test Image");
    // The money mapping, verbatim: the provider-confirmed real cost.
    expect(detail!.moneyLabel).toBe(formatUsd(microUsd(4_200_000)));
    expect(detail!.moneyEstimated).toBe(false);
    expect(detail!.realCost).toBe(microUsd(4_200_000));
  });

  it("mints per-request short-TTL signed URLs for the outputs AND the references", async () => {
    registerPorts();
    const { getGenerationDetailView, SIGNED_URL_TTL_SECONDS } = await import(
      "../src/core/jobs/generation"
    );

    const detail = await getGenerationDetailView("user-1", "gen-1");

    expect(detail!.outputs).toEqual([
      {
        url: "https://signed/generations/user-1/gen-1/0.png",
        contentType: "image/png",
        kind: "image",
      },
    ]);
    expect(detail!.references.map((reference) => reference.url)).toEqual([
      "https://signed/references/user-1/gen-1/depart.png",
      "https://signed/references/user-1/gen-1/fin.png",
    ]);
    for (const call of signedGetUrl.mock.calls) {
      expect(call[1]).toEqual({ ttlSeconds: SIGNED_URL_TTL_SECONDS });
      expect(SIGNED_URL_TTL_SECONDS).toBe(300);
    }
  });

  it("labels the reference thumbnails by slot type from the pinned REFERENCE_SLOTS vocabulary", async () => {
    registerPorts();
    const { getGenerationDetailView } = await import("../src/core/jobs/generation");

    const detail = await getGenerationDetailView("user-1", "gen-1");

    expect(detail!.references.map((reference) => reference.slotLabel)).toEqual([
      "Départ",
      "Fin",
    ]);
  });

  it("maps the row's projectId — the record panel select's value (Story 3.6)", async () => {
    registerPorts();
    const { getGenerationDetailView } = await import("../src/core/jobs/generation");

    const unassigned = await getGenerationDetailView("user-1", "gen-1");
    expect(unassigned!.projectId).toBeNull();

    getForUserMock.mockImplementation(async () => row({ projectId: "proj-1" }));
    const assigned = await getGenerationDetailView("user-1", "gen-1");
    expect(assigned!.projectId).toBe("proj-1");
  });

  it("renders the seed ONLY when the row's params carry one — never fabricated", async () => {
    registerPorts();
    const { getGenerationDetailView } = await import("../src/core/jobs/generation");

    const withoutSeed = await getGenerationDetailView("user-1", "gen-1");
    expect(withoutSeed!.seed).toBeNull();

    getForUserMock.mockImplementation(async () =>
      row({ params: { ratio: "1:1", output_count: 1, seed: 42_123 } }),
    );
    const withSeed = await getGenerationDetailView("user-1", "gen-1");
    expect(withSeed!.seed).toBe("42123");
    // The seed renders on its own line — the labeled parameters stay intact.
    expect(withSeed!.parameters).toEqual([
      { label: "Ratio", value: "1:1" },
      { label: "Nombre d'images", value: "1" },
    ]);
  });

  it("derives the core duration label from startedAt/completedAt", async () => {
    registerPorts();
    const { getGenerationDetailView } = await import("../src/core/jobs/generation");

    const detail = await getGenerationDetailView("user-1", "gen-1");
    expect(detail!.durationLabel).toBe("1 min 0 s");

    getForUserMock.mockImplementation(async () =>
      row({
        startedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
        completedAt: new Date("2026-10-04T10:00:42Z").toISOString(),
      }),
    );
    const short = await getGenerationDetailView("user-1", "gen-1");
    expect(short!.durationLabel).toBe("42 s");

    getForUserMock.mockImplementation(async () => row({ startedAt: null }));
    const withoutStart = await getGenerationDetailView("user-1", "gen-1");
    expect(withoutStart!.durationLabel).toBeNull();
  });

  it("degrades the parameters block to EMPTY on schema drift — every other section renders", async () => {
    registerPorts();
    const { getGenerationDetailView } = await import("../src/core/jobs/generation");

    // A provider id no registered module answers (deployment drift).
    getForUserMock.mockImplementation(async () => row({ provider: "drift-provider" }));

    const detail = await getGenerationDetailView("user-1", "gen-1");

    expect(detail!.parameters).toEqual([]);
    expect(detail!.prompt).toBe(FULL_PROMPT);
    expect(detail!.modelLabel).toBe("Test Image");
    expect(detail!.moneyLabel).toBe(formatUsd(microUsd(4_200_000)));
    expect(detail!.references).toHaveLength(2);
    expect(detail!.outputs).toHaveLength(1);
  });

  it("a failed signed-URL mint drops that reference thumbnail only — the dossier still renders", async () => {
    registerPorts();
    const { getGenerationDetailView } = await import("../src/core/jobs/generation");

    signedGetUrl.mockImplementation(async (key: string) => {
      if (key.includes("depart")) throw new Error("mint outage");
      return `https://signed/${key}`;
    });

    const detail = await getGenerationDetailView("user-1", "gen-1");

    expect(detail!.references).toEqual([
      {
        url: "https://signed/references/user-1/gen-1/fin.png",
        contentType: "image/png",
        slotLabel: "Fin",
      },
    ]);
    expect(detail!.outputs).toHaveLength(1);
  });

  it("returns null for an absent or foreign row (existence never leaked)", async () => {
    registerPorts();
    const { getGenerationDetailView } = await import("../src/core/jobs/generation");

    expect(await getGenerationDetailView("user-1", "gen-absent")).toBeNull();
    expect(await getGenerationDetailView("user-2", "gen-1")).toBeNull();
  });

  it("the pending determination and the estimate flow through the single money mapping", async () => {
    registerPorts();
    const { getGenerationDetailView, GENERATION_MONEY_PENDING_LABEL } = await import(
      "../src/core/jobs/generation"
    );

    getForUserMock.mockImplementation(async () =>
      row({ billed: null, costSource: null, realCost: null }),
    );
    const pending = await getGenerationDetailView("user-1", "gen-1");
    expect(pending!.moneyLabel).toBe(GENERATION_MONEY_PENDING_LABEL);
    expect(pending!.moneyEstimated).toBe(false);
    expect(pending!.realCost).toBeNull();

    getForUserMock.mockImplementation(async () =>
      row({ billed: false, costSource: "estimated", realCost: null }),
    );
    const estimated = await getGenerationDetailView("user-1", "gen-1");
    expect(estimated!.moneyLabel).toBe(formatUsd(microUsd(5_000_000)));
    expect(estimated!.moneyEstimated).toBe(true);
  });

  it("a non-completed row carries no signed outputs", async () => {
    registerPorts();
    const { getGenerationDetailView } = await import("../src/core/jobs/generation");

    getForUserMock.mockImplementation(async () =>
      row({ status: "failed", billed: false, costSource: "estimated", realCost: null }),
    );
    const detail = await getGenerationDetailView("user-1", "gen-1");
    expect(detail!.outputs).toEqual([]);
  });
});

describe("generationDurationLabel (pure)", () => {
  it("labels seconds under a minute and minutes beyond", async () => {
    const { generationDurationLabel } = await import("../src/core/jobs/generation");
    const start = "2026-10-04T10:00:00Z";
    expect(generationDurationLabel(start, "2026-10-04T10:00:42Z")).toBe("42 s");
    expect(generationDurationLabel(start, "2026-10-04T10:03:12Z")).toBe("3 min 12 s");
    expect(generationDurationLabel(null, "2026-10-04T10:00:42Z")).toBeNull();
    expect(generationDurationLabel(start, null)).toBeNull();
  });
});

describe("generationSeedValue (pure)", () => {
  it("stringifies a carried seed and refuses to fabricate one", async () => {
    const { generationSeedValue } = await import("../src/core/jobs/generation");
    expect(generationSeedValue({ seed: 42_123 })).toBe("42123");
    expect(generationSeedValue({ seed: "abc-123" })).toBe("abc-123");
    expect(generationSeedValue({ seed: "" })).toBeNull();
    expect(generationSeedValue({})).toBeNull();
    expect(generationSeedValue({ seed: null })).toBeNull();
  });
});
