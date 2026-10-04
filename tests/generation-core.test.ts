/**
 * Story 2.5 — generation core policy (closed machine, money rules, launch
 * validation, display mappings) and the core launch path over fake ports:
 * server-side estimate recompute (AD-5), reference recording with bucket keys,
 * key resolution, and the French rejections of the I/O matrix.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { microUsd } from "../src/core/shared/micro-usd";
import type { CatalogModelRow, ParameterSchema } from "../src/ports/catalog.port";
import type { StoragePort } from "../src/ports/storage.port";
import type {
  GenerationLaunchCommand,
  GenerationTransitionEvent,
  GenerationsPort,
} from "../src/ports/generations.port";
import type { GenerationRow } from "../src/core/jobs/generation";

const MODEL: CatalogModelRow = {
  provider: "openrouter",
  providerModelId: "openrouter/test-image",
  label: "Test Image",
  modality: "image",
  priceMicroUsd: microUsd(5_000_000),
};

const SCHEMA: ParameterSchema = {
  fields: [
    { id: "ratio", label: "Ratio", kind: "select", options: ["1:1", "16:9"], default: "1:1" },
    { id: "output_count", label: "Nombre d'images", kind: "number", min: 1, max: 4, default: 1 },
  ],
};

function pngReference(slot: "depart" | "fin" = "depart") {
  return {
    slot,
    fileName: "ref.png",
    contentType: "image/png",
    bytes: new Uint8Array([1, 2, 3]),
  };
}

const {
  canTransition,
  statusesThatCanTransitionTo,
  isTerminalStatus,
  moneyFromUsage,
  estimatedMoneyFields,
  validateLaunchInput,
  LaunchValidationError,
  LaunchParametersError,
  promptExcerpt,
  generationStateLabel,
  generationStateIcon,
  generationMoneyLabel,
  generationBilledFlagLabel,
  extensionFor,
  launchGeneration,
  cancelGeneration,
  relaunchGeneration,
  sweepStaleGenerations,
  STALE_RUNNING_MESSAGE,
  STALE_QUEUED_MESSAGE,
  LAUNCH_UNPRICED_MESSAGE,
  LAUNCH_REFERENCE_DUPLICATE_MESSAGE,
  LAUNCH_REFERENCE_COUNT_MESSAGE,
  UI_POLL_INTERVAL_MS,
  JOB_STRIP_MAX_ROWS,
  CARD_HIGHLIGHT_MS,
  runningElapsedLabel,
  kindLabel,
  generationCardAnchorId,
  paramsSummary,
  listGenerationViews,
  mergeActiveGenerationRows,
  GENERATIONS_LIST_LIMIT,
  GENERATION_MONEY_PENDING_LABEL,
  GENERATION_MONEY_NOT_BILLED_LABEL,
  RELAUNCH_NOT_TERMINAL_MESSAGE,
  RECONCILIATION_INTERVAL_MS,
  RECONCILIATION_MAX_AGE_MS,
  RECONCILIATION_WINDOW_DELTA_MS,
  RECONCILIATION_LIST_LIMIT,
} = await import("../src/core/jobs/generation");

const { registerProvider } = await import("../src/core/providers/registry");
const { registerCatalogStore } = await import("../src/core/providers/catalog-registry");
const { registerKeyStore } = await import("../src/core/keys/registry");
const { registerGenerations } = await import("../src/core/jobs/registry");
const { registerStorage } = await import("../src/core/storage/registry");
const { registerJobs } = await import("../src/core/jobs/registry");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the closed status machine (ONE encoding)", () => {
  it("allows the happy path and the cancel/failed branches — including queued → failed", () => {
    expect(canTransition("queued", "running")).toBe(true);
    expect(canTransition("queued", "cancelled")).toBe(true);
    // A submit that never reached `running` (ProviderError, key_invalid,
    // internal crash) and the stuck-queued sweep land the row failed — the
    // I/O matrix pins "row queued → submit ProviderError → row failed".
    expect(canTransition("queued", "failed")).toBe(true);
    expect(canTransition("running", "completed")).toBe(true);
    expect(canTransition("running", "failed")).toBe(true);
    expect(canTransition("running", "cancelled")).toBe(true);
  });

  it("forbids queued → completed and every terminal escape", () => {
    expect(canTransition("queued", "completed")).toBe(false);
    expect(canTransition("completed", "failed")).toBe(false);
    expect(canTransition("failed", "running")).toBe(false);
    expect(canTransition("cancelled", "running")).toBe(false);
    for (const terminal of ["completed", "failed", "cancelled"] as const) {
      expect(isTerminalStatus(terminal)).toBe(true);
    }
    expect(isTerminalStatus("running")).toBe(false);
  });

  it("derives the adapter guard sources from the table (never a hand-copied list)", () => {
    expect(statusesThatCanTransitionTo("running")).toEqual(["queued"]);
    expect(statusesThatCanTransitionTo("completed")).toEqual(["running"]);
    expect(statusesThatCanTransitionTo("failed")).toEqual(["queued", "running"]);
    expect(statusesThatCanTransitionTo("cancelled")).toEqual(["queued", "running"]);
  });
});

describe("the money mapping (AD-5/AD-6 — the single billed/costSource writer)", () => {
  it("usage present → provider-confirmed real cost, billed true", () => {
    expect(
      moneyFromUsage({ costMicroUsd: microUsd(12_400_000), rawCostUsd: 12.4, isByok: true }),
    ).toEqual({
      realCost: microUsd(12_400_000),
      rawCostUsd: 12.4,
      isByok: true,
      costSource: "provider",
      billed: true,
    });
  });

  it("usage absent → the determination stays PENDING (billed null) — reconciliation owns the truth (Story 2.7)", () => {
    expect(moneyFromUsage(null)).toEqual({
      realCost: null,
      rawCostUsd: null,
      isByok: null,
      costSource: null,
      billed: null,
    });
  });

  it("resolve-without-figure → estimated + unbilled (the money question answered, never silent)", () => {
    expect(estimatedMoneyFields()).toEqual({
      realCost: null,
      rawCostUsd: null,
      isByok: null,
      costSource: "estimated",
      billed: false,
    });
  });

  it("reconciliation constants are NAMED in core", () => {
    expect(RECONCILIATION_INTERVAL_MS).toBeGreaterThan(0);
    expect(RECONCILIATION_MAX_AGE_MS).toBeGreaterThan(RECONCILIATION_INTERVAL_MS);
    expect(RECONCILIATION_WINDOW_DELTA_MS).toBeGreaterThan(0);
    expect(RECONCILIATION_LIST_LIMIT).toBeGreaterThan(0);
  });
});

describe("launch validation (French, pre-write)", () => {
  it("rejects an unknown/inactive model", () => {
    expect(() => validateLaunchInput({ prompt: "x", params: {}, references: [] }, null, null)).toThrow(
      new LaunchValidationError("Modèle inconnu ou inactif. Choisissez un modèle dans la liste."),
    );
  });

  it("rejects an empty prompt and an over-long prompt", () => {
    expect(() =>
      validateLaunchInput({ prompt: "   ", params: {}, references: [] }, MODEL, SCHEMA),
    ).toThrow(LaunchValidationError);
    expect(() =>
      validateLaunchInput({ prompt: "   ", params: {}, references: [] }, MODEL, SCHEMA),
    ).toThrow("le prompt est vide");
    const long = "a".repeat(8001);
    expect(() => validateLaunchInput({ prompt: long, params: {}, references: [] }, MODEL, SCHEMA)).toThrow(
      "8000 caractères maximum",
    );
  });

  it("rejects an unknown field and an out-of-range value with per-parameter French messages", () => {
    const unknown = () =>
      validateLaunchInput({ prompt: "x", params: { surprise: 1 }, references: [] }, MODEL, SCHEMA);
    expect(unknown).toThrow(LaunchParametersError);
    expect(unknown).toThrow("« surprise » n'est pas un paramètre de ce modèle");

    const outOfRange = () =>
      validateLaunchInput({ prompt: "x", params: { output_count: 9 }, references: [] }, MODEL, SCHEMA);
    expect(outOfRange).toThrow(LaunchParametersError);
    expect(outOfRange).toThrow("entre 1 et 4");
  });

  it.each([
    { label: "wrong type", reference: { slot: "depart", fileName: "x.txt", contentType: "text/plain", bytes: new Uint8Array([1]) }, message: "Seules les images sont acceptées" },
    { label: "too many", references: [pngReference("depart"), pngReference("fin"), { ...pngReference(), slot: "personnage" as const }, { ...pngReference(), slot: "style" as const }, pngReference()], message: LAUNCH_REFERENCE_COUNT_MESSAGE },
  ])("rejects $label references in French", ({ reference, references, message }) => {
    const input = {
      prompt: "x",
      params: {},
      references: (references ?? [reference]) as never,
    };
    expect(() => validateLaunchInput(input, MODEL, SCHEMA)).toThrow(message);
  });

  it("rejects a duplicate slot with the DEDICATED copy (distinct from the count copy)", () => {
    const run = () =>
      validateLaunchInput(
        { prompt: "x", params: {}, references: [pngReference("depart"), pngReference("depart")] },
        MODEL,
        SCHEMA,
      );
    expect(run).toThrow(LAUNCH_REFERENCE_DUPLICATE_MESSAGE);
    expect(LAUNCH_REFERENCE_DUPLICATE_MESSAGE).not.toBe(LAUNCH_REFERENCE_COUNT_MESSAGE);
  });

  it("rejects a reference over the named byte cap", () => {
    const heavy = { slot: "depart" as const, fileName: "big.png", contentType: "image/png", bytes: new Uint8Array(10 * 1024 * 1024 + 1) };
    expect(() => validateLaunchInput({ prompt: "x", params: {}, references: [heavy] }, MODEL, SCHEMA)).toThrow(
      "10 Mo maximum",
    );
  });
});

describe("display mappings", () => {
  it("promptExcerpt caps at ~80 chars with an ellipsis", () => {
    expect(promptExcerpt("  court ")).toBe("court");
    const long = "b".repeat(200);
    const excerpt = promptExcerpt(long);
    expect(excerpt.length).toBe(80);
    expect(excerpt.endsWith("…")).toBe(true);
  });

  it("state labels and icons are French, per closed status", () => {
    expect(generationStateLabel("queued")).toBe("File d'attente");
    expect(generationStateLabel("running")).toBe("En cours");
    expect(generationStateLabel("completed")).toBe("Terminé");
    expect(generationStateLabel("failed")).toBe("Échoué");
    expect(generationStateLabel("cancelled")).toBe("Annulé");
    for (const status of ["queued", "running", "completed", "failed", "cancelled"] as const) {
      expect(generationStateIcon(status).length).toBeGreaterThan(0);
    }
  });

  it("generationMoneyLabel: real cost, estimate + estimé chip, Remboursé iff unbilled cancel", () => {
    const row = {
      status: "completed" as const,
      billed: true,
      realCost: microUsd(4_000_000),
      estimatedCost: microUsd(5_000_000),
    };
    expect(generationMoneyLabel(row).label).toMatch(/^4\s\$$/);
    expect(generationMoneyLabel(row).estimated).toBe(false);
    expect(
      generationMoneyLabel({ ...row, realCost: null, billed: false }),
    ).toEqual({ label: expect.stringMatching(/^5\s\$$/), estimated: true });
    expect(
      generationMoneyLabel({ ...row, status: "cancelled" as const, billed: false }),
    ).toEqual({ label: "Remboursé", estimated: false });
    // A billed cancel is NOT « Remboursé » — the cost stays the displayed truth.
    expect(
      generationMoneyLabel({ ...row, status: "cancelled" as const, billed: true, realCost: microUsd(4_000_000) }),
    ).toEqual({ label: expect.stringMatching(/^4\s\$$/), estimated: false });
  });

  it("extensionFor maps content types with a bin fallback", () => {
    expect(extensionFor("image/png")).toBe("png");
    expect(extensionFor("video/mp4")).toBe("mp4");
    expect(extensionFor("image/unknown")).toBe("bin");
  });
});

// ---------------------------------------------------------------------------
// launchGeneration / cancelGeneration / sweepStaleGenerations over fake ports
// ---------------------------------------------------------------------------

function makeGenerationsPort(): GenerationsPort & {
  commands: GenerationLaunchCommand[];
  events: { id: string; event: GenerationTransitionEvent }[];
  rows: Map<string, GenerationRow>;
} {
  const rows = new Map<string, GenerationRow>();
  return {
    commands: [],
    events: [],
    rows,
    async launch(command) {
      this.commands.push(command);
      return { id: command.id };
    },
    async transition(id, event) {
      // Records only — the real adapter writes a DB row; tests drive `get`
      // state explicitly.
      this.events.push({ id, event });
    },
    async get(id) {
      return rows.get(id) ?? null;
    },
    async getForUser(id, userId) {
      const row = rows.get(id);
      return row && row.userId === userId ? row : null;
    },
    async listForUser() {
      return [...rows.values()];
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
    async reconcileGenerationCost() {
      return false;
    },
  };
}

function makeStorage() {
  const puts: { key: string; body: Uint8Array; contentType: string }[] = [];
  const storage: StoragePort = {
    async put(key, body, contentType) {
      puts.push({ key, body, contentType });
      return { bytes: body.byteLength };
    },
    async signedGetUrl(key) {
      return `https://signed/${key}`;
    },
  };
  return { storage, puts };
}

function registerCatalog() {
  registerCatalogStore({
    async replaceProviderCatalog() {},
    async listActiveModels(modality) {
      return modality === "image" ? [MODEL] : [];
    },
    async isCatalogStale() {
      return false;
    },
  });
}

function registerProviderModule() {
  registerProvider("openrouter", {
    port: {
      id: "openrouter",
      getBalance: async () => ({ balanceMicroUsd: null }),
      submit: async () => "task-1",
      poll: async () => ({ status: "queued", outputs: { outputs: [] }, usageCost: null }),
      cancel: async () => {},
      getBillingRecords: async () => [],
    },
    fetchCatalog: async () => ({ provider: "openrouter", models: [], fetchedAt: new Date() }),
    getParameterSchema: () => SCHEMA,
  });
}

function row(overrides: Partial<GenerationRow> = {}): GenerationRow {
  return {
    id: "gen-1",
    userId: "user-1",
    provider: "openrouter",
    providerModelId: MODEL.providerModelId,
    modelLabel: MODEL.label,
    kind: "image",
    prompt: "un chat",
    params: {},
    references: [],
    keyId: "key-1",
    providerTaskId: "task-1",
    status: "queued",
    billed: false,
    stale: false,
    costSource: null,
    estimatedCost: microUsd(5_000_000),
    pricedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    realCost: null,
    rawCostUsd: null,
    isByok: null,
    outputs: null,
    errorCode: null,
    errorMessage: null,
    createdAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    startedAt: null,
    completedAt: null,
    updatedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    ...overrides,
  };
}

describe("launchGeneration (core launch path)", () => {
  it("rejects with the no-active-key French copy before any write", async () => {
    registerCatalog();
    registerProviderModule();
    registerKeyStore({
      async findActiveKeyIdByProvider() {
        return null;
      },
    } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    registerGenerations(port);

    await expect(
      launchGeneration("user-1", { prompt: "un chat", modelId: MODEL.providerModelId, params: {}, references: [] }),
    ).rejects.toThrow("Ajoutez une clé OpenRouter pour générer.");
    expect(port.commands).toHaveLength(0);
  });

  it("freezes the RECOMPUTED estimate and records the uploaded references (happy path)", async () => {
    registerCatalog();
    registerProviderModule();
    registerKeyStore({
      async findActiveKeyIdByProvider() {
        return "key-1";
      },
    } as never);
    const { storage, puts } = makeStorage();
    registerStorage(storage);
    const port = makeGenerationsPort();
    registerGenerations(port);

    const { id } = await launchGeneration("user-1", {
      prompt: "  un chat  ",
      modelId: MODEL.providerModelId,
      // The client's (never-persisted) values: defaults fill the rest server-side.
      params: { output_count: 2 },
      references: [pngReference()],
    });

    expect(port.commands).toHaveLength(1);
    const command = port.commands[0]!;
    expect(command.id).toBe(id);
    expect(command.estimatedCost).toBe(microUsd(10_000_000)); // 2 × 5,00 $ — server recompute
    expect(command.pricedAt).toBeInstanceOf(Date);
    expect(command.prompt).toBe("un chat");
    expect(command.params).toEqual({ ratio: "1:1", output_count: 2 });
    expect(command.keyId).toBe("key-1");
    expect(command.kind).toBe("image");
    expect(command.references).toEqual([
      { slot: "depart", key: `references/user-1/${id}/depart.png`, contentType: "image/png", bytes: 3 },
    ]);
    expect(puts).toHaveLength(1);
    expect(puts[0]!.key).toBe(`references/user-1/${id}/depart.png`);
  });

  it("rejects an unpriced model (estimate tolerance, never a free generation)", async () => {
    registerCatalog();
    registerProviderModule();
    const unpricedModel = { ...MODEL, priceMicroUsd: null };
    registerCatalogStore({
      async replaceProviderCatalog() {},
      async listActiveModels(modality) {
        return modality === "image" ? [unpricedModel] : [];
      },
      async isCatalogStale() {
        return false;
      },
    });
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    registerGenerations(port);

    await expect(
      launchGeneration("user-1", { prompt: "x", modelId: MODEL.providerModelId, params: {}, references: [] }),
    ).rejects.toThrow("prix connu");
    expect(port.commands).toHaveLength(0);
  });
});

describe("cancelGeneration", () => {
  it("maps a foreign/vanished row to GenerationAccessError", async () => {
    const port = makeGenerationsPort();
    registerGenerations(port);
    await expect(cancelGeneration("user-1", "gone")).rejects.toThrow("Génération introuvable.");
  });

  it("a terminal row is an idempotent no-op (no cancel job, no transition)", async () => {
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "completed" }));
    registerGenerations(port);
    const jobs = {
      enqueueGenerationCancel: vi.fn(async () => {}),
      cancelGenerationJobs: vi.fn(async () => {}),
      getGenerationJobState: vi.fn(async () => "absent" as const),
    };
    registerJobs(jobs as never);

    await cancelGeneration("user-1", "gen-1");
    expect(port.events).toHaveLength(0);
    expect(jobs.enqueueGenerationCancel).not.toHaveBeenCalled();
    expect(jobs.cancelGenerationJobs).not.toHaveBeenCalled();
  });

  it("a queued row transitions cancelled then cancels the matching pg-boss job", async () => {
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "queued" }));
    registerGenerations(port);
    const jobs = {
      enqueueGenerationCancel: vi.fn(async () => {}),
      cancelGenerationJobs: vi.fn(async () => {}),
      getGenerationJobState: vi.fn(async () => "absent" as const),
    };
    registerJobs(jobs as never);

    await cancelGeneration("user-1", "gen-1");
    expect(port.events).toEqual([{ id: "gen-1", event: { kind: "cancelled" } }]);
    expect(jobs.cancelGenerationJobs).toHaveBeenCalledWith("gen-1");
    expect(jobs.enqueueGenerationCancel).not.toHaveBeenCalled();
  });

  it("a running row transitions cancelled FIRST, then enqueues the keyId-only stop", async () => {
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "running", providerTaskId: "task-1" }));
    registerGenerations(port);
    const jobs = {
      enqueueGenerationCancel: vi.fn(async () => {}),
      cancelGenerationJobs: vi.fn(async () => {}),
      getGenerationJobState: vi.fn(async () => "absent" as const),
    };
    registerJobs(jobs as never);

    await cancelGeneration("user-1", "gen-1");
    expect(port.events[0]).toEqual({ id: "gen-1", event: { kind: "cancelled" } });
    expect(jobs.enqueueGenerationCancel).toHaveBeenCalledTimes(1);
    expect(jobs.enqueueGenerationCancel).toHaveBeenCalledWith({
      generationId: "gen-1",
      keyId: "key-1",
      providerTaskId: "task-1",
    });
  });
});

describe("sweepStaleGenerations (crash recovery)", () => {
  it("moves a stuck running row to failed + stale + estimated", async () => {
    const port = makeGenerationsPort();
    port.listStaleRunning = async () => [row({ status: "running" })];
    registerGenerations(port);

    await sweepStaleGenerations(new Date("2026-10-04T12:00:00Z"));

    expect(port.events).toHaveLength(1);
    const event = port.events[0]!.event as Extract<GenerationTransitionEvent, { kind: "failed" }>;
    expect(event.kind).toBe("failed");
    expect(event.stale).toBe(true);
    expect(event.usage).toBeNull();
    expect(event.plainMessage).toBe(STALE_RUNNING_MESSAGE);
    expect(event.code).toBeNull();
  });

  it.each([
    { jobState: "terminal" as const, spared: false },
    { jobState: "absent" as const, spared: false },
    { jobState: "live" as const, spared: true },
  ])("stuck queued with a $jobState pg-boss job → $spared ? spared : swept", async ({ jobState, spared }) => {
    const port = makeGenerationsPort();
    port.listStaleQueued = async () => [row({ status: "queued" })];
    registerGenerations(port);
    const jobs = {
      enqueueGenerationCancel: vi.fn(async () => {}),
      cancelGenerationJobs: vi.fn(async () => {}),
      getGenerationJobState: vi.fn(async () => jobState),
    };
    registerJobs(jobs as never);

    await sweepStaleGenerations(new Date("2026-10-04T12:00:00Z"));

    if (spared) {
      expect(port.events).toHaveLength(0);
    } else {
      expect(port.events).toHaveLength(1);
      const event = port.events[0]!.event as Extract<GenerationTransitionEvent, { kind: "failed" }>;
      expect(event.stale).toBe(true);
      expect(event.plainMessage).toBe(STALE_QUEUED_MESSAGE);
      expect(event.usage).toBeNull();
    }
  });

  it("never throws when the sweep itself fails (degrades to the next tick)", async () => {
    const port = makeGenerationsPort();
    port.listStaleRunning = async () => {
      throw new Error("db down");
    };
    port.listStaleQueued = async () => {
      throw new Error("db down");
    };
    registerGenerations(port);
    await expect(sweepStaleGenerations()).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Story 2.6 — view extensions, named timing constants and display helpers
// ---------------------------------------------------------------------------

describe("Story 2.6 named constants (every new timing constant lives in core)", () => {
  it("pins the UI poll cadence, the strip cap and the highlight duration", () => {
    expect(UI_POLL_INTERVAL_MS).toBe(3_000);
    expect(JOB_STRIP_MAX_ROWS).toBe(3);
    expect(CARD_HIGHLIGHT_MS).toBe(1_600);
  });
});

describe("runningElapsedLabel (display-only elapsed, floor to seconds)", () => {
  it("renders « En cours · N s » under a minute", () => {
    const startedAt = new Date("2026-10-04T10:00:00Z").toISOString();
    expect(runningElapsedLabel(startedAt, Date.parse("2026-10-04T10:00:42Z"))).toBe("En cours · 42 s");
    expect(runningElapsedLabel(startedAt, Date.parse("2026-10-04T10:00:00Z"))).toBe("En cours · 0 s");
  });

  it("renders « X min Y s » from a minute on (floored, never rounded)", () => {
    const startedAt = new Date("2026-10-04T10:00:00Z").toISOString();
    expect(runningElapsedLabel(startedAt, Date.parse("2026-10-04T10:03:12Z"))).toBe("En cours · 3 min 12 s");
    expect(runningElapsedLabel(startedAt, Date.parse("2026-10-04T10:01:59Z"))).toBe("En cours · 1 min 59 s");
  });

  it("a null startedAt degrades to « En cours » (row not yet running)", () => {
    expect(runningElapsedLabel(null, Date.now())).toBe("En cours");
  });
});

describe("kindLabel (one French spelling per kind)", () => {
  it("maps the closed GenerationKind vocabulary", () => {
    expect(kindLabel("image")).toBe("image");
    expect(kindLabel("video")).toBe("vidéo");
    expect(kindLabel("audio")).toBe("audio");
  });
});

describe("generationCardAnchorId (THE one anchor literal)", () => {
  it("is the single generation-{id} spelling both the grid and the strip use", () => {
    expect(generationCardAnchorId("gen-1")).toBe("generation-gen-1");
  });
});

describe("paramsSummary (schema-labeled, bounded, empty on drift)", () => {
  it("renders the schema's French labels in row-params order (the three closed fields fill the bound)", () => {
    expect(paramsSummary({ ratio: "9:16", output_count: 2 }, SCHEMA)).toBe(
      "Ratio 9:16 · Nombre d'images 2",
    );
    expect(
      paramsSummary(
        { ratio: "9:16", duration: "5", output_count: 2 },
        {
          fields: [
            { id: "ratio", label: "Format", kind: "select", options: ["9:16"], default: "9:16" },
            { id: "duration", label: "Durée", kind: "select", options: ["5"], default: "5" },
            { id: "output_count", label: "Nombre d'images", kind: "number", min: 1, max: 4, default: 1 },
          ],
        },
      ),
    ).toBe("Format 9:16 · Durée 5 · Nombre d'images 2");
  });

  it("schema drift (a param key the schema no longer declares) renders empty", () => {
    expect(paramsSummary({ ratio: "9:16", rogue: 1 }, SCHEMA)).toBe("");
  });

  it("no schema at all renders empty", () => {
    expect(paramsSummary({ ratio: "9:16" }, null)).toBe("");
  });
});

describe("listGenerationViews (Story 2.6 view extensions)", () => {
  it("populates startedAt, errorCode and the schema-labeled paramsSummary on every view", async () => {
    registerCatalog();
    registerProviderModule();
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({
      status: "running",
      startedAt: new Date("2026-10-04T10:00:00Z").toISOString(),
      params: { ratio: "9:16", output_count: 2 },
    }));
    port.rows.set("gen-2", row({
      id: "gen-2",
      status: "failed",
      errorCode: "key_invalid",
      errorMessage: "La clé a été révoquée.",
    }));
    registerGenerations(port);

    const views = await listGenerationViews("user-1");
    expect(views).toHaveLength(2);
    const running = views.find((view) => view.id === "gen-1")!;
    expect(running.startedAt).toBe(new Date("2026-10-04T10:00:00Z").toISOString());
    expect(running.errorCode).toBeNull();
    expect(running.paramsSummary).toBe("Ratio 9:16 · Nombre d'images 2");
    const failed = views.find((view) => view.id === "gen-2")!;
    expect(failed.errorCode).toBe("key_invalid");
    expect(failed.startedAt).toBeNull();
  });

  it("an unregistered provider module degrades the summary to empty (no 500)", async () => {
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    // wavespeed is a valid catalog id but no module is registered in this file.
    port.rows.set("gen-1", row({ provider: "wavespeed", params: { ratio: "9:16" } }));
    registerGenerations(port);

    const views = await listGenerationViews("user-1");
    expect(views[0]!.paramsSummary).toBe("");
  });

  it("the bounded read NEVER drops an active row behind 50+ newer terminal rows", async () => {
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    // 60 terminal rows, each NEWER than the single active (oldest) row — the
    // newest-50 bound alone would hide the running job from strip/grid and
    // its completion would never announce (no baseline entry).
    for (let index = 0; index < 60; index += 1) {
      port.rows.set(`gen-done-${index}`, row({
        id: `gen-done-${index}`,
        status: "completed",
        createdAt: new Date(Date.parse("2026-10-04T10:00:00Z") + index * 60_000).toISOString(),
      }));
    }
    port.rows.set("gen-active", row({
      id: "gen-active",
      status: "running",
      startedAt: new Date("2026-10-01T10:00:00Z").toISOString(),
      createdAt: "2026-10-01T10:00:00Z",
    }));
    registerGenerations(port);

    const views = await listGenerationViews("user-1");
    // The active (oldest) row survives the bound...
    const active = views.find((view) => view.id === "gen-active");
    expect(active?.status).toBe("running");
    // ...the newest-first order is kept, and the terminal history stays bounded.
    expect(views[0]!.id).toBe("gen-done-59");
    expect(views.filter((view) => view.status === "completed")).toHaveLength(GENERATIONS_LIST_LIMIT);
    expect(views).toHaveLength(GENERATIONS_LIST_LIMIT + 1);
  });

  it("mergeActiveGenerationRows dedupes the adapter's active+recent reads", () => {
    const newest = row({ id: "gen-1", status: "completed", createdAt: "2026-10-04T10:00:00Z" });
    const merged = mergeActiveGenerationRows([
      newest,
      newest, // the active read can overlap the newest-50 read
      row({ id: "gen-2", status: "running", createdAt: "2026-10-03T10:00:00Z" }),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.map((view) => view.id)).toEqual(["gen-1", "gen-2"]);
  });
});

// ---------------------------------------------------------------------------
// Story 2.7 — tri-state money display, billed-flag matrix, relaunch path
// ---------------------------------------------------------------------------

describe("generationMoneyLabel — the pending determination (Story 2.7)", () => {
  it("a terminal row with billed null shows the pending copy and NO figure", () => {
    expect(
      generationMoneyLabel({ status: "failed", billed: null, realCost: null, estimatedCost: microUsd(5_000_000) }),
    ).toEqual({ label: GENERATION_MONEY_PENDING_LABEL, estimated: false });
    expect(
      generationMoneyLabel({ status: "cancelled", billed: null, realCost: null, estimatedCost: microUsd(5_000_000) }),
    ).toEqual({ label: GENERATION_MONEY_PENDING_LABEL, estimated: false });
    expect(
      generationMoneyLabel({ status: "completed", billed: null, realCost: null, estimatedCost: microUsd(5_000_000) }),
    ).toEqual({ label: GENERATION_MONEY_PENDING_LABEL, estimated: false });
  });

  it("a non-terminal row (queued/running) keeps the live estimate — billed null is no pending signal there", () => {
    expect(
      generationMoneyLabel({ status: "running", billed: null, realCost: null, estimatedCost: microUsd(5_000_000) }),
    ).toEqual({ label: expect.stringMatching(/^5\s\$$/), estimated: true });
  });

  it("resolved unbilled keeps the shipped mapping: estimate+estimé (failed), Remboursé (cancelled)", () => {
    expect(
      generationMoneyLabel({ status: "failed", billed: false, realCost: null, estimatedCost: microUsd(5_000_000) }),
    ).toEqual({ label: expect.stringMatching(/^5\s\$$/), estimated: true });
    expect(
      generationMoneyLabel({ status: "cancelled", billed: false, realCost: null, estimatedCost: microUsd(5_000_000) }),
    ).toEqual({ label: "Remboursé", estimated: false });
  });

  it("a determined billed row shows the real-cost figure — the money truth (no flag)", () => {
    expect(
      generationMoneyLabel({ status: "failed", billed: true, realCost: microUsd(4_200_000), estimatedCost: microUsd(5_000_000) }),
    ).toEqual({ label: expect.stringMatching(/^4,20\s\$$/), estimated: false });
  });

  it("a determined billed CANCELLED row shows the real-cost figure — never « Remboursé » (the charge happened)", () => {
    expect(
      generationMoneyLabel({ status: "cancelled", billed: true, realCost: microUsd(21_500), estimatedCost: microUsd(5_000_000) }),
    ).toEqual({ label: expect.stringMatching(/^0,022\s\$$/), estimated: false });
  });
});

describe("generationBilledFlagLabel matrix (Story 2.7)", () => {
  it("pending terminal → the pending copy; non-terminal → null", () => {
    expect(generationBilledFlagLabel("failed", null)).toBe(GENERATION_MONEY_PENDING_LABEL);
    expect(generationBilledFlagLabel("cancelled", null)).toBe(GENERATION_MONEY_PENDING_LABEL);
    expect(generationBilledFlagLabel("completed", null)).toBe(GENERATION_MONEY_PENDING_LABEL);
    expect(generationBilledFlagLabel("queued", null)).toBeNull();
    expect(generationBilledFlagLabel("running", null)).toBeNull();
  });

  it("billed true → null (the figure is the truth); billed false → non débité / Remboursé", () => {
    expect(generationBilledFlagLabel("failed", true)).toBeNull();
    expect(generationBilledFlagLabel("cancelled", true)).toBeNull();
    expect(generationBilledFlagLabel("completed", true)).toBeNull();
    expect(generationBilledFlagLabel("failed", false)).toBe(GENERATION_MONEY_NOT_BILLED_LABEL);
    expect(generationBilledFlagLabel("cancelled", false)).toBe("Remboursé");
    expect(generationBilledFlagLabel("completed", false)).toBeNull();
  });
});

describe("relaunchGeneration (Story 2.7 — new row, references verbatim, fresh estimate)", () => {
  it("maps a foreign/vanished row to GenerationAccessError", async () => {
    const port = makeGenerationsPort();
    registerGenerations(port);
    await expect(relaunchGeneration("user-1", "gone")).rejects.toThrow("Génération introuvable.");
  });

  it("rejects a non-terminal row with the French terminal-only copy, no write", async () => {
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "running" }));
    registerGenerations(port);
    await expect(relaunchGeneration("user-1", "gen-1")).rejects.toThrow(RELAUNCH_NOT_TERMINAL_MESSAGE);
    expect(port.commands).toHaveLength(0);
  });

  it("creates a NEW queued row: same prompt/model/params, references verbatim, NO re-upload, fresh frozen estimate", async () => {
    registerCatalog();
    registerProviderModule();
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    const { puts } = makeStorage();
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({
      id: "gen-1",
      status: "failed",
      params: { output_count: 2 },
      references: [{ slot: "depart", key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 3 }],
    }));
    registerGenerations(port);

    const { id } = await relaunchGeneration("user-1", "gen-1");

    expect(port.commands).toHaveLength(1);
    const command = port.commands[0]!;
    expect(command.id).toBe(id);
    expect(command.id).not.toBe("gen-1"); // a NEW row — never a resurrection
    expect(command.prompt).toBe("un chat");
    expect(command.provider).toBe("openrouter");
    expect(command.providerModelId).toBe(MODEL.providerModelId);
    expect(command.kind).toBe("image");
    // AD-5 re-freeze: effective params (defaults filled) recomputed server-side.
    expect(command.params).toEqual({ ratio: "1:1", output_count: 2 });
    expect(command.estimatedCost).toBe(microUsd(10_000_000));
    expect(command.pricedAt).toBeInstanceOf(Date);
    expect(command.keyId).toBe("key-1");
    // The recorded references ride VERBATIM — no re-upload, no download.
    expect(command.references).toEqual([
      { slot: "depart", key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 3 },
    ]);
    expect(puts).toHaveLength(0);
  });

  it("works from a cancelled row too (the AC's failed AND cancelled cards)", async () => {
    registerCatalog();
    registerProviderModule();
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "cancelled" }));
    registerGenerations(port);

    await relaunchGeneration("user-1", "gen-1");
    expect(port.commands).toHaveLength(1);
  });

  it("rejects an unpriced model (the fresh estimate recompute) before any write", async () => {
    registerProviderModule();
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    registerCatalogStore({
      async replaceProviderCatalog() {},
      async listActiveModels(modality) {
        return modality === "image" ? [{ ...MODEL, priceMicroUsd: null }] : [];
      },
      async isCatalogStale() {
        return false;
      },
    });
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "failed" }));
    registerGenerations(port);

    await expect(relaunchGeneration("user-1", "gen-1")).rejects.toThrow(LAUNCH_UNPRICED_MESSAGE);
    expect(port.commands).toHaveLength(0);
  });

  it("rejects when the provider has no active key (French copy), no write", async () => {
    registerCatalog();
    registerProviderModule();
    registerKeyStore({ async findActiveKeyIdByProvider() { return null; } } as never);
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "failed" }));
    registerGenerations(port);

    await expect(relaunchGeneration("user-1", "gen-1")).rejects.toThrow(
      "Ajoutez une clé OpenRouter pour générer.",
    );
    expect(port.commands).toHaveLength(0);
  });
});
