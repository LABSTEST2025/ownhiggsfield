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
  parameterSurface: null,
};

const SCHEMA: ParameterSchema = {
  fields: [
    { id: "ratio", label: "Ratio", kind: "select", options: ["1:1", "16:9"], default: "1:1" },
    { id: "output_count", label: "Nombre d'images", kind: "number", min: 1, max: 4, default: 1 },
    // Story 5.5: the reference capacity rides the schema — the slot set and
    // the count bound derive from THIS descriptor (model-driven authority).
    { id: "input_references", label: "Références", kind: "reference_capacity", min: 0, max: 4 },
  ],
};

/** A schema WITHOUT the reference capacity — the model accepts no reference. */
const SCHEMA_WITHOUT_REFS: ParameterSchema = {
  fields: [
    { id: "ratio", label: "Ratio", kind: "select", options: ["1:1", "16:9"], default: "1:1" },
    { id: "output_count", label: "Nombre d'images", kind: "number", min: 1, max: 4, default: 1 },
  ],
};

function pngReference(slot: "depart" | "fin" | "personnage" | "style" = "depart") {
  return {
    kind: "upload" as const,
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
  varyGeneration,
  getGenerationReusePrefill,
  getGenerationReferencePrefill,
  sweepStaleGenerations,
  STALE_RUNNING_MESSAGE,
  STALE_QUEUED_MESSAGE,
  LAUNCH_UNPRICED_MESSAGE,
  LAUNCH_REFERENCE_DUPLICATE_MESSAGE,
  launchReferenceCountMessage,
  LAUNCH_REFERENCE_MODEL_NONE_MESSAGE,
  launchReferenceSlotModelMessage,
  LAUNCH_REFERENCE_SIZE_MESSAGE,
  UI_POLL_INTERVAL_MS,
  JOB_STRIP_MAX_ROWS,
  CARD_HIGHLIGHT_MS,
  runningElapsedLabel,
  kindLabel,
  generationCardAnchorId,
  paramsSummary,
  listGenerationViews,
  listGenerationModelOptions,
  setGenerationFavorite,
  setGenerationProject,
  deleteGeneration,
  applyGenerationListFilters,
  mergeActiveGenerationRows,
  GENERATIONS_LIST_LIMIT,
  GENERATION_MONEY_PENDING_LABEL,
  GENERATION_MONEY_NOT_BILLED_LABEL,
  GENERATION_UNKNOWN_MESSAGE,
  GENERATION_NOT_DELETABLE_MESSAGE,
  RELAUNCH_NOT_TERMINAL_MESSAGE,
  VARY_NOT_COMPLETED_MESSAGE,
  LAUNCH_REFERENCE_REUSE_UNKNOWN_MESSAGE,
  LAUNCH_REFERENCE_REUSE_MISMATCH_MESSAGE,
  RECONCILIATION_INTERVAL_MS,
  RECONCILIATION_MAX_AGE_MS,
  RECONCILIATION_WINDOW_DELTA_MS,
  RECONCILIATION_LIST_LIMIT,
} = await import("../src/core/jobs/generation");

const { registerProvider } = await import("../src/core/providers/registry");
const { registerCatalogStore } = await import("../src/core/providers/catalog-registry");
const { registerKeyStore } = await import("../src/core/keys/registry");
const { registerGenerations } = await import("../src/core/jobs/registry");
const { registerProjects } = await import("../src/core/projects/registry");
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
    { label: "too many", references: [pngReference("depart"), pngReference("fin"), { ...pngReference(), slot: "personnage" as const }, { ...pngReference(), slot: "style" as const }, pngReference()], message: launchReferenceCountMessage(4) },
  ])("rejects $label references in French", ({ reference, references, message }) => {
    const input = {
      prompt: "x",
      params: {},
      references: (references ?? [reference]) as never,
    };
    expect(() => validateLaunchInput(input, MODEL, SCHEMA)).toThrow(message);
  });

  it("the count copy names the MODEL max (Story 5.5 — not the legacy bar bound)", () => {
    const max2: ParameterSchema = {
      fields: [
        ...SCHEMA.fields.filter((field) => field.id !== "input_references"),
        { id: "input_references", label: "Références", kind: "reference_capacity", min: 0, max: 2 },
      ],
    };
    const input = {
      prompt: "x",
      params: {},
      references: [pngReference("depart"), pngReference("fin"), pngReference("personnage")] as never,
    };
    expect(() => validateLaunchInput(input, MODEL, max2)).toThrow(
      "Trop de références : 2 maximum pour ce modèle.",
    );
  });

  it("rejects a carried reference on a slot the model does not expose — with the slot named", () => {
    // input_references max 2 → Départ·Fin only; Personnage is a valid
    // vocabulary slot the MODEL refuses (French, slot named).
    const max2: ParameterSchema = {
      fields: [
        ...SCHEMA.fields.filter((field) => field.id !== "input_references"),
        { id: "input_references", label: "Références", kind: "reference_capacity", min: 0, max: 2 },
      ],
    };
    const input = { prompt: "x", params: {}, references: [pngReference("personnage")] as never };
    expect(() => validateLaunchInput(input, MODEL, max2)).toThrow(
      launchReferenceSlotModelMessage("Personnage"),
    );
  });

  it("a model without reference capacity accepts NO reference — the model-none copy (AC 3)", () => {
    const input = { prompt: "x", params: {}, references: [pngReference()] as never };
    expect(() => validateLaunchInput(input, MODEL, SCHEMA_WITHOUT_REFS)).toThrow(
      LAUNCH_REFERENCE_MODEL_NONE_MESSAGE,
    );
    // The capacity descriptor is NOT a user param — a stray client value is
    // silently ignored (no unknown-param error, never emitted into params).
    const stray = { prompt: "x", params: { input_references: 5 }, references: [] as never };
    expect(() => validateLaunchInput(stray, MODEL, SCHEMA)).not.toThrow();
  });

  it("rejects a duplicate slot with the DEDICATED copy (distinct from the count copy)", () => {
    const run = () =>
      validateLaunchInput(
        { prompt: "x", params: {}, references: [pngReference("depart"), pngReference("depart")] },
        MODEL,
        SCHEMA,
      );
    expect(run).toThrow(LAUNCH_REFERENCE_DUPLICATE_MESSAGE);
    expect(LAUNCH_REFERENCE_DUPLICATE_MESSAGE).not.toBe(launchReferenceCountMessage(4));
  });

  it("rejects a ZERO-byte upload with the size copy — an empty data: URL never reaches the provider", () => {
    const empty = {
      kind: "upload" as const,
      slot: "depart" as const,
      fileName: "empty.png",
      contentType: "image/png",
      bytes: new Uint8Array(0),
    };
    expect(() => validateLaunchInput({ prompt: "x", params: {}, references: [empty] }, MODEL, SCHEMA)).toThrow(
      LAUNCH_REFERENCE_SIZE_MESSAGE,
    );
  });

  it("rejects a reference over the named byte cap", () => {
    const heavy = { kind: "upload" as const, slot: "depart" as const, fileName: "big.png", contentType: "image/png", bytes: new Uint8Array(10 * 1024 * 1024 + 1) };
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
    async setProject() { return null; },
    async remove() { return false; },
    async setFavorite() { return null; },
    async reconcileGenerationCost() {
      return false;
    },
    async listSpendRowsForUser() { return []; }
  };
}

function makeStorage() {
  const puts: { key: string; body: Uint8Array; contentType: string }[] = [];
  const deletes: string[] = [];
  const storage: StoragePort = {
    async put(key, body, contentType) {
      puts.push({ key, body, contentType });
      return { bytes: body.byteLength };
    },
    async deleteObject(key) {
      deletes.push(key);
    },
    async get() { return null; },
    async signedGetUrl(key) {
      return `https://signed/${key}`;
    },
  };
  return { storage, puts, deletes };
}

function registerCatalog() {
  registerCatalogStore({
    async replaceProviderCatalog() {},
    async listActiveModels(modality) {
      return modality === "image" ? [MODEL] : [];
    },
    // Story 5.2 point read: rows without a stored surface fall back to the
    // static schema — default is "no row" (static path).
    async getActiveModel() {
      return null;
    },
    async isCatalogStale() {
      return false;
    },
  });
}

function registerProviderModule(
  schemaFromSurface: (surface: unknown) => ParameterSchema | null = () => null,
) {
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
    schemaFromSurface,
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
    favorite: false,
    projectId: null,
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
      async getActiveModel() {
        return null;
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
// Story 3.5 — Bibliothèque filters, prompt search, model options, favorites
// ---------------------------------------------------------------------------

describe("listGenerationViews filters (Story 3.5)", () => {
  /** Two image rows + two video rows (one favorite), mintable outputs on all. */
  function registerFilteredRows() {
    const mintSpy = vi.fn(async (key: string) => `https://signed/${key}`);
    registerStorage({
      async put() {
        throw new Error("not used");
      },
      async deleteObject() {},
      async get() { return null; },
      signedGetUrl: mintSpy as unknown as StoragePort["signedGetUrl"],
    });
    const port = makeGenerationsPort();
    const outputsFor = (id: string) => [
      { key: `generations/user-1/${id}/0.png`, contentType: "image/png", bytes: 8 },
    ];
    port.rows.set("gen-img", row({
      id: "gen-img",
      status: "completed",
      kind: "image",
      prompt: "un chat astronaute",
      outputs: outputsFor("gen-img"),
      createdAt: "2026-10-04T10:00:00Z",
    }));
    port.rows.set("gen-img-2", row({
      id: "gen-img-2",
      status: "completed",
      kind: "image",
      prompt: "  un chien pixel  ",
      outputs: outputsFor("gen-img-2"),
      createdAt: "2026-10-04T09:00:00Z",
    }));
    port.rows.set("gen-vid", row({
      id: "gen-vid",
      status: "completed",
      kind: "video",
      prompt: "un chat qui code",
      outputs: outputsFor("gen-vid"),
      createdAt: "2026-10-04T10:05:00Z",
    }));
    port.rows.set("gen-vid-fav", row({
      id: "gen-vid-fav",
      status: "completed",
      kind: "video",
      favorite: true,
      projectId: null,
      prompt: "le chat dans l'espace",
      outputs: outputsFor("gen-vid-fav"),
      createdAt: "2026-10-04T10:10:00Z",
    }));
    registerGenerations(port);
    return { port, mintSpy };
  }

  it("each filter narrows independently — kind, model, favorites-only", async () => {
    registerFilteredRows();

    const videos = await listGenerationViews("user-1", { kind: "video" });
    expect(videos.map((view) => view.id)).toEqual(["gen-vid-fav", "gen-vid"]);

    const images = await listGenerationViews("user-1", { kind: "image" });
    expect(images.map((view) => view.id)).toEqual(["gen-img", "gen-img-2"]);

    const favorites = await listGenerationViews("user-1", { favoritesOnly: true });
    expect(favorites.map((view) => view.id)).toEqual(["gen-vid-fav"]);
    expect(favorites[0]!.favorite).toBe(true);
    // The unfiltered views carry the row's favorite state too.
    const all = await listGenerationViews("user-1");
    expect(all.find((view) => view.id === "gen-vid-fav")!.favorite).toBe(true);
    expect(all.find((view) => view.id === "gen-img")!.favorite).toBe(false);
  });

  it("the combined filters narrow conjunctively", async () => {
    registerFilteredRows();
    const combined = await listGenerationViews("user-1", {
      kind: "video",
      favoritesOnly: true,
      query: "ESPACE",
    });
    expect(combined.map((view) => view.id)).toEqual(["gen-vid-fav"]);
    // A combination matching nothing is an EMPTY list — never a throw.
    const none = await listGenerationViews("user-1", { kind: "video", query: "inexistant" });
    expect(none).toEqual([]);
  });

  it("the prompt search is a case-insensitive substring over the STORED (trimmed) prompt", async () => {
    registerFilteredRows();
    const chat = await listGenerationViews("user-1", { query: "CHAT" });
    expect(chat.map((view) => view.id)).toEqual(["gen-vid-fav", "gen-vid", "gen-img"]);
    // The trimmed stored prompt matches: «  un chien pixel  » contains "chien".
    const chien = await listGenerationViews("user-1", { query: "chien pixel" });
    expect(chien.map((view) => view.id)).toEqual(["gen-img-2"]);
    // A whitespace-only query degrades to NO search (every row survives).
    const blank = await listGenerationViews("user-1", { query: "   " });
    expect(blank).toHaveLength(4);
  });

  it("filtered-out rows NEVER mint signed URLs (the mint rides the filtered set)", async () => {
    const { mintSpy } = registerFilteredRows();
    await listGenerationViews("user-1", { kind: "video" });
    // Only the two video rows' outputs were minted — the filtered-out images
    // never reached the storage port.
    expect(mintSpy).toHaveBeenCalledTimes(2);
    expect(mintSpy.mock.calls.every((call) => String(call[0]).includes("gen-vid"))).toBe(true);
  });

  it("filters apply AFTER the bounded merge (the same bounded rows the unfiltered gallery reads)", async () => {
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    // 60 terminal completed rows + one running row, same shape as the merge pin.
    for (let index = 0; index < 60; index += 1) {
      port.rows.set(`gen-done-${index}`, row({
        id: `gen-done-${index}`,
        status: "completed",
        favorite: index === 59,
        projectId: null,
        createdAt: new Date(Date.parse("2026-10-04T10:00:00Z") + index * 60_000).toISOString(),
      }));
    }
    port.rows.set("gen-active", row({
      id: "gen-active",
      status: "running",
      createdAt: "2026-10-01T10:00:00Z",
    }));
    registerGenerations(port);
    // The favorites-only filter sees the bounded window's rows: the newest
    // 50 terminal rows + the active one — the row OUTSIDE the window (the
    // oldest of the 60, not a favorite anyway) is outside the gallery's
    // world in BOTH views.
    const favorites = await listGenerationViews("user-1", { favoritesOnly: true });
    expect(favorites.map((view) => view.id)).toEqual(["gen-done-59"]);
    const all = await listGenerationViews("user-1");
    expect(all).toHaveLength(51);
  });

  it("listGenerationModelOptions derives DISTINCT, label-sorted pairs from the SAME bounded rows", async () => {
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set("gen-a", row({
      id: "gen-a",
      providerModelId: "openrouter/b-model",
      modelLabel: "Bêta",
      createdAt: "2026-10-04T10:00:00Z",
    }));
    // A duplicate pair collapses (same id, same label).
    port.rows.set("gen-b", row({
      id: "gen-b",
      providerModelId: "openrouter/b-model",
      modelLabel: "Bêta",
      createdAt: "2026-10-04T09:00:00Z",
    }));
    port.rows.set("gen-c", row({
      id: "gen-c",
      providerModelId: "openrouter/a-model",
      modelLabel: "Alpha",
      createdAt: "2026-10-04T08:00:00Z",
    }));
    registerGenerations(port);

    const options = await listGenerationModelOptions("user-1");
    expect(options).toEqual([
      { id: "openrouter/a-model", label: "Alpha" },
      { id: "openrouter/b-model", label: "Bêta" },
    ]);
  });

  it("setGenerationFavorite: an absent or foreign id resolves FALSE and never writes", async () => {
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ id: "gen-1", status: "completed" }));
    const writes: { id: string; userId: string; favorite: boolean }[] = [];
    port.setFavorite = async (id, userId, favorite) => {
      writes.push({ id, userId, favorite });
      const target = port.rows.get(id);
      return target && target.userId === userId ? { ...target, favorite } : null;
    };
    registerGenerations(port);

    await expect(setGenerationFavorite("user-1", "gone", true)).resolves.toBe(false);
    // A foreign id (another operator's row) is not found either — existence
    // is never leaked.
    await expect(setGenerationFavorite("user-2", "gen-1", true)).resolves.toBe(false);
    expect(writes).toEqual([]);
  });

  it("setGenerationFavorite persists the flip through the port's guarded write", async () => {
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ id: "gen-1", status: "completed", favorite: false }));
    const writes: { id: string; userId: string; favorite: boolean }[] = [];
    port.setFavorite = async (id, userId, favorite) => {
      writes.push({ id, userId, favorite });
      const target = port.rows.get(id);
      return target && target.userId === userId ? { ...target, favorite } : null;
    };
    registerGenerations(port);

    await expect(setGenerationFavorite("user-1", "gen-1", true)).resolves.toBe(true);
    expect(writes).toEqual([{ id: "gen-1", userId: "user-1", favorite: true }]);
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
      async getActiveModel() {
        return null;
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

// ---------------------------------------------------------------------------
// Story 3.4 — reproducibility: relaunch seed preservation, varyGeneration,
// reused-reference resolution and the two Créer prefill reads
// ---------------------------------------------------------------------------

describe("relaunchGeneration seed preservation (Story 3.4)", () => {
  it("re-attaches a carried seed VERBATIM after effectiveParams (same parameters re-enqueued)", async () => {
    registerCatalog();
    registerProviderModule();
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "failed", params: { output_count: 2, seed: "42123" } }));
    registerGenerations(port);

    await relaunchGeneration("user-1", "gen-1");

    expect(port.commands).toHaveLength(1);
    // The effective recompute fills the defaults; the carried seed rides along.
    expect(port.commands[0]!.params).toEqual({ ratio: "1:1", output_count: 2, seed: "42123" });
  });

  it("a row without a carried seed relaunches without one (never fabricated)", async () => {
    registerCatalog();
    registerProviderModule();
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "failed", params: { output_count: 2 } }));
    registerGenerations(port);

    await relaunchGeneration("user-1", "gen-1");

    expect(port.commands[0]!.params).toEqual({ ratio: "1:1", output_count: 2 });
    expect(port.commands[0]!.params.seed).toBeUndefined();
  });
});

describe("varyGeneration (Story 3.4 — same parameters, NEW core seed)", () => {
  it("maps a foreign/vanished row to GenerationAccessError", async () => {
    const port = makeGenerationsPort();
    registerGenerations(port);
    await expect(varyGeneration("user-1", "gone")).rejects.toThrow("Génération introuvable.");
  });

  it("rejects a non-completed row with the French completed-only copy, no write", async () => {
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "failed" }));
    registerGenerations(port);
    await expect(varyGeneration("user-1", "gen-1")).rejects.toThrow(VARY_NOT_COMPLETED_MESSAGE);
    expect(VARY_NOT_COMPLETED_MESSAGE).not.toBe(RELAUNCH_NOT_TERMINAL_MESSAGE);
    expect(port.commands).toHaveLength(0);
  });

  it("creates a NEW queued row: same prompt/model/effective params, a NEW uuidv7 seed, references verbatim, fresh estimate", async () => {
    registerCatalog();
    registerProviderModule();
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    const { puts } = makeStorage();
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({
      id: "gen-1",
      status: "completed",
      params: { output_count: 2, seed: "old-seed" },
      references: [{ slot: "depart", key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 3 }],
      outputs: [{ key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 42 }],
    }));
    registerGenerations(port);

    const { id } = await varyGeneration("user-1", "gen-1");

    expect(port.commands).toHaveLength(1);
    const command = port.commands[0]!;
    expect(command.id).toBe(id);
    expect(command.id).not.toBe("gen-1"); // a NEW row — the variation card
    expect(command.prompt).toBe("un chat");
    expect(command.provider).toBe("openrouter");
    expect(command.providerModelId).toBe(MODEL.providerModelId);
    expect(command.kind).toBe("image");
    // The parameters are otherwise IDENTICAL to the source row's effective
    // ones — only the seed differs.
    expect(command.params).toEqual({
      ratio: "1:1",
      output_count: 2,
      seed: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    });
    expect(command.params.seed).not.toBe("old-seed");
    // AD-5 re-freeze: a FRESH estimate for the new row (the old one is never
    // rewritten), same recompute as relaunch.
    expect(command.estimatedCost).toBe(microUsd(10_000_000));
    expect(command.pricedAt).toBeInstanceOf(Date);
    expect(command.keyId).toBe("key-1");
    // The recorded references ride VERBATIM — no re-upload, no download.
    expect(command.references).toEqual([
      { slot: "depart", key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 3 },
    ]);
    expect(puts).toHaveLength(0);
  });

  it("rejects an unpriced model and a missing active key in French, no write", async () => {
    registerCatalog();
    registerProviderModule();
    registerKeyStore({ async findActiveKeyIdByProvider() { return null; } } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "completed" }));
    registerGenerations(port);

    await expect(varyGeneration("user-1", "gen-1")).rejects.toThrow(
      "Ajoutez une clé OpenRouter pour générer.",
    );
    expect(port.commands).toHaveLength(0);
  });
});

describe("launchGeneration reused references (Story 3.4 — keys, not bytes)", () => {
  function registerLaunchPorts() {
    registerCatalog();
    registerProviderModule();
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    const { storage, puts } = makeStorage();
    registerStorage(storage);
    const port = makeGenerationsPort();
    registerGenerations(port);
    return { port, puts };
  }

  const SOURCE_REFERENCES = [
    { slot: "depart" as const, key: "references/user-1/gen-src/depart.png", contentType: "image/png", bytes: 3 },
  ];
  const SOURCE_OUTPUTS = [
    { key: "generations/user-1/gen-src/0.png", contentType: "image/png", bytes: 42 },
  ];

  it("records a reused entry claimed from the source row's references VERBATIM — no upload, no copy", async () => {
    const { port, puts } = registerLaunchPorts();
    port.rows.set("gen-src", row({
      id: "gen-src",
      status: "completed",
      references: SOURCE_REFERENCES,
      outputs: SOURCE_OUTPUTS,
    }));

    await launchGeneration("user-1", {
      prompt: "un chat",
      modelId: MODEL.providerModelId,
      params: {},
      references: [
        { kind: "reuse", slot: "fin", sourceGenerationId: "gen-src", sourceKey: SOURCE_REFERENCES[0]!.key, contentType: "image/png" },
      ],
    });

    expect(port.commands).toHaveLength(1);
    expect(port.commands[0]!.references).toEqual([
      { slot: "fin", key: "references/user-1/gen-src/depart.png", contentType: "image/png", bytes: 3 },
    ]);
    expect(puts).toHaveLength(0);
  });

  it("records a reused entry claimed from the source row's OUTPUTS verbatim (the « Utiliser comme référence » launch)", async () => {
    const { port, puts } = registerLaunchPorts();
    port.rows.set("gen-src", row({
      id: "gen-src",
      status: "completed",
      references: SOURCE_REFERENCES,
      outputs: SOURCE_OUTPUTS,
    }));

    await launchGeneration("user-1", {
      prompt: "un chat",
      modelId: MODEL.providerModelId,
      params: {},
      references: [
        { kind: "reuse", slot: "depart", sourceGenerationId: "gen-src", sourceKey: SOURCE_OUTPUTS[0]!.key, contentType: "image/png" },
      ],
    });

    expect(port.commands[0]!.references).toEqual([
      { slot: "depart", key: "generations/user-1/gen-src/0.png", contentType: "image/png", bytes: 42 },
    ]);
    expect(puts).toHaveLength(0);
  });

  it("accepts a MIXED launch: the upload rides base64, the reuse rides the claimed key", async () => {
    const { port, puts } = registerLaunchPorts();
    port.rows.set("gen-src", row({
      id: "gen-src",
      status: "completed",
      references: SOURCE_REFERENCES,
      outputs: null,
    }));

    await launchGeneration("user-1", {
      prompt: "un chat",
      modelId: MODEL.providerModelId,
      params: {},
      references: [
        { kind: "reuse", slot: "depart", sourceGenerationId: "gen-src", sourceKey: SOURCE_REFERENCES[0]!.key, contentType: "image/png" },
        pngReference("fin"),
      ],
    });

    const [reference, upload] = port.commands[0]!.references;
    expect(reference).toEqual({
      slot: "depart",
      key: "references/user-1/gen-src/depart.png",
      contentType: "image/png",
      bytes: 3,
    });
    expect(upload!.key).toMatch(/^references\/user-1\/[0-9a-f-]{36}\/fin\.png$/);
    expect(puts).toHaveLength(1);
  });

  it("rejects a foreign/absent source row in French — nothing enqueued", async () => {
    const { port, puts } = registerLaunchPorts();

    await expect(
      launchGeneration("user-1", {
        prompt: "un chat",
        modelId: MODEL.providerModelId,
        params: {},
        references: [
          { kind: "reuse", slot: "depart", sourceGenerationId: "gen-foreign", sourceKey: "references/x/y.png", contentType: "image/png" },
        ],
      }),
    ).rejects.toThrow(LAUNCH_REFERENCE_REUSE_UNKNOWN_MESSAGE);
    expect(port.commands).toHaveLength(0);
    expect(puts).toHaveLength(0);
  });

  it("rejects a key/contentType mismatch against the owned source row in French", async () => {
    const { port, puts } = registerLaunchPorts();
    port.rows.set("gen-src", row({
      id: "gen-src",
      status: "completed",
      references: SOURCE_REFERENCES,
      outputs: SOURCE_OUTPUTS,
    }));

    // A smuggled bucket key that belongs to no recorded object of the row.
    await expect(
      launchGeneration("user-1", {
        prompt: "un chat",
        modelId: MODEL.providerModelId,
        params: {},
        references: [
          { kind: "reuse", slot: "depart", sourceGenerationId: "gen-src", sourceKey: "references/other/rogue.png", contentType: "image/png" },
        ],
      }),
    ).rejects.toThrow(LAUNCH_REFERENCE_REUSE_MISMATCH_MESSAGE);
    // The right key but the WRONG content type is the same mismatch.
    await expect(
      launchGeneration("user-1", {
        prompt: "un chat",
        modelId: MODEL.providerModelId,
        params: {},
        references: [
          { kind: "reuse", slot: "depart", sourceGenerationId: "gen-src", sourceKey: SOURCE_OUTPUTS[0]!.key, contentType: "image/jpeg" },
        ],
      }),
    ).rejects.toThrow(LAUNCH_REFERENCE_REUSE_MISMATCH_MESSAGE);
    expect(port.commands).toHaveLength(0);
    expect(puts).toHaveLength(0);
  });

  it("rejects a non-image reuse payload with the shared type copy (kind-agnostic validation)", async () => {
    const { port } = registerLaunchPorts();
    port.rows.set("gen-src", row({ id: "gen-src", status: "completed", outputs: SOURCE_OUTPUTS }));

    await expect(
      launchGeneration("user-1", {
        prompt: "un chat",
        modelId: MODEL.providerModelId,
        params: {},
        references: [
          { kind: "reuse", slot: "depart", sourceGenerationId: "gen-src", sourceKey: SOURCE_OUTPUTS[0]!.key, contentType: "video/mp4" },
        ],
      }),
    ).rejects.toThrow("Seules les images sont acceptées");
    expect(port.commands).toHaveLength(0);
  });

  it("rejects a reused object over the byte cap with the size copy", async () => {
    const { port } = registerLaunchPorts();
    port.rows.set("gen-src", row({
      id: "gen-src",
      status: "completed",
      outputs: [{ key: "generations/user-1/gen-src/0.png", contentType: "image/png", bytes: 10 * 1024 * 1024 + 1 }],
    }));

    await expect(
      launchGeneration("user-1", {
        prompt: "un chat",
        modelId: MODEL.providerModelId,
        params: {},
        references: [
          { kind: "reuse", slot: "depart", sourceGenerationId: "gen-src", sourceKey: "generations/user-1/gen-src/0.png", contentType: "image/png" },
        ],
      }),
    ).rejects.toThrow("10 Mo maximum");
    expect(port.commands).toHaveLength(0);
  });
});

describe("getGenerationReusePrefill / getGenerationReferencePrefill (Story 3.4)", () => {
  function registerPrefillPorts(signed: (key: string) => string = (key) => `https://signed/${key}`) {
    registerStorage({
      async put() {
        throw new Error("not used");
      },
      async deleteObject() {},
      async get() { return null; },
      async signedGetUrl(key: string) {
        return signed(key);
      },
    } as never);
    const port = makeGenerationsPort();
    registerGenerations(port);
    return port;
  }

  it("an absent/foreign id degrades BOTH reads to null (existence never leaked)", async () => {
    registerPrefillPorts();
    expect(await getGenerationReusePrefill("user-1", "gone")).toBeNull();
    expect(await getGenerationReferencePrefill("user-1", "gone")).toBeNull();
  });

  it("the reuse prefill restores prompt, model, carried params and minted reference entries", async () => {
    const port = registerPrefillPorts();
    port.rows.set("gen-1", row({
      id: "gen-1",
      status: "completed",
      params: { output_count: 2 },
      references: [{ slot: "depart", key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 3 }],
    }));

    const prefill = await getGenerationReusePrefill("user-1", "gen-1");
    expect(prefill).toEqual({
      prompt: "un chat",
      modelId: MODEL.providerModelId,
      params: { output_count: 2 },
      references: [
        {
          slot: "depart",
          url: "https://signed/references/user-1/gen-1/depart.png",
          contentType: "image/png",
          sourceGenerationId: "gen-1",
          sourceKey: "references/user-1/gen-1/depart.png",
        },
      ],
    });
  });

  it("a failed mint drops that reuse-prefill entry only — the rest of the prefill stands", async () => {
    const port = registerPrefillPorts((key) => {
      if (key.includes("depart")) throw new Error("bucket down");
      return `https://signed/${key}`;
    });
    port.rows.set("gen-1", row({
      id: "gen-1",
      status: "completed",
      references: [
        { slot: "depart", key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 3 },
        { slot: "style", key: "references/user-1/gen-1/style.png", contentType: "image/png", bytes: 3 },
      ],
    }));

    const prefill = await getGenerationReusePrefill("user-1", "gen-1");
    expect(prefill).not.toBeNull();
    expect(prefill!.references).toEqual([
      {
        slot: "style",
        url: "https://signed/references/user-1/gen-1/style.png",
        contentType: "image/png",
        sourceGenerationId: "gen-1",
        sourceKey: "references/user-1/gen-1/style.png",
      },
    ]);
  });

  it("the reference prefill targets the FIRST output into the « Départ » slot with the launch triple", async () => {
    const port = registerPrefillPorts();
    port.rows.set("gen-1", row({
      id: "gen-1",
      status: "completed",
      outputs: [
        { key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 42 },
        { key: "generations/user-1/gen-1/1.png", contentType: "image/png", bytes: 42 },
      ],
    }));

    expect(await getGenerationReferencePrefill("user-1", "gen-1")).toEqual({
      slot: "depart",
      url: "https://signed/generations/user-1/gen-1/0.png",
      contentType: "image/png",
      sourceGenerationId: "gen-1",
      sourceKey: "generations/user-1/gen-1/0.png",
    });
  });

  it("a video-only row (or a row without outputs) degrades the reference prefill to null", async () => {
    const port = registerPrefillPorts();
    port.rows.set("gen-video", row({
      id: "gen-video",
      status: "completed",
      outputs: [{ key: "generations/user-1/gen-video/0.mp4", contentType: "video/mp4", bytes: 42 }],
    }));
    port.rows.set("gen-empty", row({ id: "gen-empty", status: "completed", outputs: null }));

    expect(await getGenerationReferencePrefill("user-1", "gen-video")).toBeNull();
    expect(await getGenerationReferencePrefill("user-1", "gen-empty")).toBeNull();
  });

  it("a MIXED (video-first) row targets the FIRST image/* output, not the first output", async () => {
    const port = registerPrefillPorts();
    port.rows.set("gen-mixed", row({
      id: "gen-mixed",
      status: "completed",
      outputs: [
        { key: "generations/user-1/gen-mixed/0.mp4", contentType: "video/mp4", bytes: 42 },
        { key: "generations/user-1/gen-mixed/1.png", contentType: "image/png", bytes: 42 },
      ],
    }));

    const prefill = await getGenerationReferencePrefill("user-1", "gen-mixed");
    // The image rides — never the leading video.
    expect(prefill).not.toBeNull();
    expect(prefill!.sourceKey).toBe("generations/user-1/gen-mixed/1.png");
    expect(prefill!.contentType).toBe("image/png");
  });

  it("a failed mint drops the whole reference prefill (exactly one entry)", async () => {
    const port = registerPrefillPorts(() => {
      throw new Error("bucket down");
    });
    port.rows.set("gen-1", row({
      id: "gen-1",
      status: "completed",
      outputs: [{ key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 42 }],
    }));

    expect(await getGenerationReferencePrefill("user-1", "gen-1")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Story 3.6 — one-level projects: the project filter over the SAME bounded
// rows + the guarded assignment (generation guard first, then project guard)
// ---------------------------------------------------------------------------

describe("applyGenerationListFilters — projectId (Story 3.6)", () => {
  it("narrows the SAME bounded rows to the project's generations; null rows drop out", async () => {
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set("gen-in", row({ id: "gen-in", status: "completed", projectId: "proj-1" }));
    port.rows.set("gen-out", row({ id: "gen-out", status: "completed" }));
    registerGenerations(port);

    const views = await listGenerationViews("user-1", { projectId: "proj-1" });
    expect(views.map((view) => view.id)).toEqual(["gen-in"]);
    // The view carries the row's project (the card select's value).
    expect(views[0]!.projectId).toBe("proj-1");

    // The unfiltered read is untouched: BOTH rows stay visible.
    const all = await listGenerationViews("user-1");
    expect(all.map((view) => view.id)).toEqual(["gen-in", "gen-out"]);
  });
});

describe("setGenerationProject (Story 3.6)", () => {
  function registerAssignmentPort() {
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.setProject = async (id, userId, projectId) => {
      const target = port.rows.get(id);
      if (!target || target.userId !== userId) return null;
      const updated = { ...target, projectId };
      port.rows.set(id, updated);
      return updated;
    };
    return port;
  }

  function registerOwnedProject(id = "proj-1", userId = "user-1") {
    registerProjects({
      async create() {
        throw new Error("not used");
      },
      async list() {
        return [];
      },
      async get(projectId, ownerId) {
        return projectId === id && ownerId === userId
          ? { id, userId: ownerId, name: "Série TikTok printemps", createdAt: new Date().toISOString() }
          : null;
      },
      async rename() {
        return null;
      },
      async remove() {
        return false;
      },
    });
  }

  it("an absent or foreign GENERATION resolves generation_unknown — nothing written", async () => {
    registerProjects({
      async create() { throw new Error("not used"); },
      async list() { return []; },
      async get() { throw new Error("project guard must not run"); },
      async rename() { return null; },
      async remove() { return false; },
    });
    const port = registerAssignmentPort();
    port.rows.set("gen-1", row({ id: "gen-1", status: "completed" }));
    registerGenerations(port);

    await expect(setGenerationProject("user-1", "gone", "proj-1")).resolves.toBe("generation_unknown");
    await expect(setGenerationProject("user-2", "gen-1", "proj-1")).resolves.toBe("generation_unknown");
    expect(port.rows.get("gen-1")!.projectId).toBeNull();
  });

  it("an unknown or FOREIGN PROJECT resolves project_unknown — the generation untouched", async () => {
    registerOwnedProject("proj-1", "user-1");
    const port = registerAssignmentPort();
    port.rows.set("gen-1", row({ id: "gen-1", status: "completed" }));
    registerGenerations(port);

    await expect(setGenerationProject("user-1", "gen-1", "ghost")).resolves.toBe("project_unknown");
    await expect(setGenerationProject("user-1", "gen-1", "proj-1")).resolves.toBe("assigned");
    expect(port.rows.get("gen-1")!.projectId).toBe("proj-1");
    // A FOREIGN project id (another operator's project) resolves
    // project_unknown too — the generation guard already passed (user-1 owns
    // gen-1), the project guard fails (the project belongs to user-2).
    const port2 = registerAssignmentPort();
    port2.rows.set("gen-1", row({ id: "gen-1", status: "completed" }));
    registerGenerations(port2);
    registerProjects({
      async create() { throw new Error("not used"); },
      async list() { return []; },
      async get(projectId, ownerId) {
        return projectId === "proj-foreign" && ownerId === "user-2"
          ? { id: "proj-foreign", userId: "user-2", name: "étranger", createdAt: new Date().toISOString() }
          : null;
      },
      async rename() { return null; },
      async remove() { return false; },
    });
    await expect(setGenerationProject("user-1", "gen-1", "proj-foreign")).resolves.toBe("project_unknown");
    expect(port2.rows.get("gen-1")!.projectId).toBeNull();
  });

  it("assigning MOVES the row (replaces the previous project); null DETACHES it", async () => {
    registerOwnedProject();
    const port = registerAssignmentPort();
    port.rows.set("gen-1", row({ id: "gen-1", status: "completed", projectId: "proj-old" }));
    registerGenerations(port);

    await expect(setGenerationProject("user-1", "gen-1", "proj-1")).resolves.toBe("assigned");
    // At most ONE project — the move replaced the old membership.
    expect(port.rows.get("gen-1")!.projectId).toBe("proj-1");

    await expect(setGenerationProject("user-1", "gen-1", null)).resolves.toBe("assigned");
    expect(port.rows.get("gen-1")!.projectId).toBeNull();
  });

  it("a lost race between the guards and the write (setProject resolves null) resolves generation_unknown", async () => {
    // Review pin: the row deleted underneath between the `getForUser` guard
    // and the guarded write — the same existence-never-leaked stance as the
    // first guard, documented on the core function.
    registerOwnedProject();
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.setProject = async () => null;
    port.rows.set("gen-1", row({ id: "gen-1", status: "completed" }));
    registerGenerations(port);

    await expect(setGenerationProject("user-1", "gen-1", "proj-1")).resolves.toBe(
      "generation_unknown",
    );
  });
});

// ---------------------------------------------------------------------------
// deleteGeneration (Story 3.7 — terminal gate, ownership guard, row first,
// best-effort object deletes)
// ---------------------------------------------------------------------------

describe("deleteGeneration (Story 3.7)", () => {
  function registerDeletionPort() {
    const port = makeGenerationsPort();
    const removed: { id: string; userId: string }[] = [];
    port.remove = async (id, userId) => {
      removed.push({ id, userId });
      const target = port.rows.get(id);
      if (!target || target.userId !== userId) return false;
      port.rows.delete(id);
      return true;
    };
    registerGenerations(port);
    return { port, removed };
  }

  it("an ABSENT id resolves generation_unknown — no write, no storage delete", async () => {
    const { port, removed } = registerDeletionPort();
    const { storage, deletes } = makeStorage();
    registerStorage(storage);

    await expect(deleteGeneration("user-1", "gone")).resolves.toBe("generation_unknown");
    expect(removed).toHaveLength(0);
    expect(deletes).toHaveLength(0);
    expect(port.rows.size).toBe(0);
  });

  it("a FOREIGN id resolves generation_unknown — existence never leaked", async () => {
    const { port, removed } = registerDeletionPort();
    const { storage } = makeStorage();
    registerStorage(storage);
    port.rows.set("gen-1", row({ id: "gen-1", status: "completed", userId: "user-2" }));

    await expect(deleteGeneration("user-1", "gen-1")).resolves.toBe("generation_unknown");
    expect(removed).toHaveLength(0);
    // The foreign row survives.
    expect(port.rows.get("gen-1")).not.toBeNull();
  });

  it.each(["queued", "running"] as const)(
    "a %s row resolves not_deletable with the French copy — NO write, NO storage delete",
    async (status) => {
      const { port, removed } = registerDeletionPort();
      const { storage, deletes } = makeStorage();
      registerStorage(storage);
      port.rows.set("gen-1", row({ id: "gen-1", status }));

      await expect(deleteGeneration("user-1", "gen-1")).resolves.toBe("not_deletable");
      expect(removed).toHaveLength(0);
      expect(deletes).toHaveLength(0);
      expect(port.rows.get("gen-1")!.status).toBe(status);
    },
  );

  it("the two rejection copies are DISTINCT French messages", () => {
    expect(GENERATION_NOT_DELETABLE_MESSAGE).toContain("encore en cours");
    expect(GENERATION_NOT_DELETABLE_MESSAGE).not.toBe(GENERATION_UNKNOWN_MESSAGE);
  });

  it("a terminal row resolves deleted: port.remove FIRST, one deleteObject per output key", async () => {
    const { port, removed } = registerDeletionPort();
    port.rows.set("gen-1", row({
      id: "gen-1",
      status: "completed",
      outputs: [
        { key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 8 },
        { key: "generations/user-1/gen-1/1.png", contentType: "image/png", bytes: 9 },
      ],
    }));
    const { storage, deletes } = makeStorage();
    registerStorage(storage);

    await expect(deleteGeneration("user-1", "gen-1")).resolves.toBe("deleted");
    // The guarded write rode the ownership pair.
    expect(removed).toEqual([{ id: "gen-1", userId: "user-1" }]);
    // Row-first: the row is gone…
    expect(port.rows.get("gen-1")).toBeUndefined();
    // …then ONE object delete per recorded OUTPUT key.
    expect(deletes).toEqual([
      "generations/user-1/gen-1/0.png",
      "generations/user-1/gen-1/1.png",
    ]);
  });

  it.each(["failed", "cancelled"] as const)(
    "every terminal status is deletable (%s)",
    async (status) => {
      const { port } = registerDeletionPort();
      const { storage } = makeStorage();
      registerStorage(storage);
      port.rows.set("gen-1", row({ id: "gen-1", status }));

      await expect(deleteGeneration("user-1", "gen-1")).resolves.toBe("deleted");
      expect(port.rows.get("gen-1")).toBeUndefined();
    },
  );

  it("a failed object delete is NON-FATAL: the row stays removed and the result is deleted", async () => {
    const { port } = registerDeletionPort();
    port.rows.set("gen-1", row({
      id: "gen-1",
      status: "completed",
      outputs: [
        { key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 8 },
      ],
    }));
    // The bucket is down: every delete rejects — the documented orphan residual.
    registerStorage({
      async put() {
        throw new Error("not used");
      },
      async deleteObject() {
        throw new Error("bucket down");
      },
      async get() { return null; },
      async signedGetUrl() {
        return "https://signed/unused";
      },
    });

    await expect(deleteGeneration("user-1", "gen-1")).resolves.toBe("deleted");
    // The row removal is NEVER blocked by a storage failure.
    expect(port.rows.get("gen-1")).toBeUndefined();
  });

  it("a lost race (remove resolves false — row deleted underneath) resolves generation_unknown", async () => {
    const { storage } = makeStorage();
    registerStorage(storage);
    const port = makeGenerationsPort();
    port.remove = async () => false;
    port.rows.set("gen-1", row({ id: "gen-1", status: "completed" }));
    registerGenerations(port);

    await expect(deleteGeneration("user-1", "gen-1")).resolves.toBe("generation_unknown");
  });

  it("a references-carrying row deletes ONLY its output keys — operator-uploaded sources are never deleted", async () => {
    const { port } = registerDeletionPort();
    port.rows.set("gen-1", row({
      id: "gen-1",
      status: "completed",
      references: [
        {
          slot: "depart",
          key: "references/user-1/uploaded-source.png",
          contentType: "image/png",
          bytes: 7,
        },
      ],
      outputs: [
        { key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 8 },
      ],
    }));
    const { storage, deletes } = makeStorage();
    registerStorage(storage);

    await expect(deleteGeneration("user-1", "gen-1")).resolves.toBe("deleted");
    // THE never boundary: the uploaded reference source survives — only the
    // recorded OUTPUT keys ride the bucket delete.
    expect(deletes).toEqual(["generations/user-1/gen-1/0.png"]);
  });
});


// ---------------------------------------------------------------------------
// Story 5.2 — the stored parameter surface is THE schema source
// (launch/relaunch/vary resolve through `resolveParameterSchema`: surface
// first, static conservative fallback; row views label params from the same
// surface-driven schema via the store's `getActiveModel` point read).
// ---------------------------------------------------------------------------

const { LAUNCH_MODEL_UNKNOWN_MESSAGE } = await import("../src/core/jobs/generation");
const { schemaFromOpenRouterSurface } = await import("../src/adapters/openrouter/parameters");

const SURFACE = {
  supported_parameters: {
    aspect_ratio: { type: "string", enum: ["1:1", "16:9", "9:16"], default: "1:1" },
    resolution: { type: "string", enum: ["1K", "2K"], default: "1K" },
    n: { type: "integer", minimum: 1, maximum: 10, default: 1 },
  },
};

const SURFACE_MODEL: CatalogModelRow = { ...MODEL, parameterSurface: SURFACE };

/** The catalog carries a surface row; the module interprets it like the real adapter. */
function registerSurfaceCatalog() {
  registerCatalogStore({
    async replaceProviderCatalog() {},
    async listActiveModels(modality) {
      return modality === "image" ? [SURFACE_MODEL] : [];
    },
    async getActiveModel() {
      return SURFACE_MODEL;
    },
    async isCatalogStale() {
      return false;
    },
  });
  registerProviderModule(schemaFromOpenRouterSurface);
}

describe("Story 5.2 — launch/relaunch/vary consume the surface-driven schema", () => {
  it("launch accepts n beyond 1 under a surface schema and freezes the estimate over the surface params", async () => {
    registerSurfaceCatalog();
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    registerGenerations(port);

    const { id } = await launchGeneration("user-1", {
      prompt: "un chat",
      modelId: SURFACE_MODEL.providerModelId,
      // Beyond the static conservative n=1 — the surface says max 10.
      params: { n: 4, resolution: "2K" },
      references: [],
    });

    expect(port.commands).toHaveLength(1);
    const command = port.commands[0]!;
    expect(command.id).toBe(id);
    // Schema defaults filled server-side from the SURFACE (aspect_ratio "1:1",
    // resolution kept at the submitted "2K", n kept at 4).
    expect(command.params).toEqual({ aspect_ratio: "1:1", resolution: "2K", n: 4 });
    expect(command.estimatedCost).toBe(microUsd(20_000_000)); // 4 × 5,00 $ — estimator reads n
  });

  it("relaunch accepts the recorded surface params (n beyond 1) and re-freezes the estimate", async () => {
    registerSurfaceCatalog();
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "failed", params: { n: 4, resolution: "2K" } }));
    registerGenerations(port);

    await relaunchGeneration("user-1", "gen-1");

    expect(port.commands).toHaveLength(1);
    expect(port.commands[0]!.params).toEqual({ aspect_ratio: "1:1", resolution: "2K", n: 4 });
    expect(port.commands[0]!.estimatedCost).toBe(microUsd(20_000_000));
  });

  it("vary keeps the surface params and swaps ONLY the seed", async () => {
    registerSurfaceCatalog();
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "completed", params: { n: 4, resolution: "2K" } }));
    registerGenerations(port);

    await varyGeneration("user-1", "gen-1");

    expect(port.commands).toHaveLength(1);
    const params = port.commands[0]!.params;
    expect(params).toEqual({
      aspect_ratio: "1:1",
      resolution: "2K",
      n: 4,
      seed: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    expect(port.commands[0]!.estimatedCost).toBe(microUsd(20_000_000));
  });

  it("relaunch with carried references onto a model whose surface lacks the capacity is REFUSED in French — nothing enqueued (Story 5.5, matrix row 8)", async () => {
    registerSurfaceCatalog(); // SURFACE carries no input_references → no slot authority
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set(
      "gen-1",
      row({
        status: "failed",
        references: [
          { slot: "depart", key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 3 },
        ],
      }),
    );
    registerGenerations(port);

    await expect(relaunchGeneration("user-1", "gen-1")).rejects.toThrow(
      "Ce modèle n'accepte pas de référence.",
    );
    expect(port.commands).toHaveLength(0);
  });

  it("vary with carried references over the model's slot max is REFUSED with the model max named — nothing enqueued (Story 5.5, matrix row 8)", async () => {
    const capped = {
      supported_parameters: {
        ...SURFACE.supported_parameters,
        input_references: { type: "integer", minimum: 0, maximum: 1 },
      },
    };
    registerCatalogStore({
      async replaceProviderCatalog() {},
      async listActiveModels(modality) {
        return modality === "image" ? [{ ...MODEL, parameterSurface: capped }] : [];
      },
      async getActiveModel() {
        return { ...MODEL, parameterSurface: capped };
      },
      async isCatalogStale() {
        return false;
      },
    });
    registerProviderModule(schemaFromOpenRouterSurface);
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set(
      "gen-1",
      row({
        status: "completed",
        references: [
          { slot: "depart", key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 3 },
          { slot: "fin", key: "references/user-1/gen-1/fin.png", contentType: "image/png", bytes: 3 },
        ],
      }),
    );
    registerGenerations(port);

    await expect(varyGeneration("user-1", "gen-1")).rejects.toThrow(
      "Trop de références : 1 maximum pour ce modèle.",
    );
    expect(port.commands).toHaveLength(0);
  });

  it("a null surface keeps the STATIC fallback: n stays unknown and a static param still launches", async () => {
    registerCatalog(); // MODEL carries parameterSurface: null
    registerProviderModule(); // schemaFromSurface: () => null → static SCHEMA
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    registerGenerations(port);

    // The surface-only param is NOT silently accepted by the fallback.
    await expect(
      launchGeneration("user-1", {
        prompt: "un chat",
        modelId: MODEL.providerModelId,
        params: { n: 4 },
        references: [],
      }),
    ).rejects.toThrow("« n » n'est pas un paramètre de ce modèle");
    expect(port.commands).toHaveLength(0);

    // …and the static path still launches exactly as before Story 5.2.
    const { id } = await launchGeneration("user-1", {
      prompt: "un chat",
      modelId: MODEL.providerModelId,
      params: { output_count: 2 },
      references: [],
    });
    expect(port.commands[0]!.id).toBe(id);
    expect(port.commands[0]!.params).toEqual({ ratio: "1:1", output_count: 2 });
  });

  it("row views label resolution/n rows from the SAME surface-driven schema (getActiveModel point read)", async () => {
    registerSurfaceCatalog();
    registerProviderModule(schemaFromOpenRouterSurface);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({
      status: "completed",
      params: { aspect_ratio: "9:16", resolution: "2K", n: 4 },
    }));
    registerGenerations(port);

    const views = await listGenerationViews("user-1");
    expect(views[0]!.paramsSummary).toBe("Format 9:16 · Résolution 2K · Nombre d'images 4");
  });

  it("a row whose model row is GONE from the catalog falls back to the static schema labels", async () => {
    registerCatalogStore({
      async replaceProviderCatalog() {},
      async listActiveModels() {
        return [];
      },
      async getActiveModel() {
        return null; // soft-deactivated / drifted out of the catalog
      },
      async isCatalogStale() {
        return false;
      },
    });
    registerProviderModule(); // static SCHEMA (ratio/output_count labels)
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    port.rows.set("gen-1", row({ status: "completed", params: { ratio: "9:16", output_count: 2 } }));
    registerGenerations(port);

    const views = await listGenerationViews("user-1");
    expect(views[0]!.paramsSummary).toBe("Ratio 9:16 · Nombre d'images 2");
  });

  it("launch still rejects a model with NO schema authority at all (stance unchanged)", async () => {
    registerCatalog();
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
      getParameterSchema: () => null,
      schemaFromSurface: () => null,
    });
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    registerGenerations(port);

    await expect(
      launchGeneration("user-1", { prompt: "x", modelId: MODEL.providerModelId, params: {}, references: [] }),
    ).rejects.toThrow(LAUNCH_MODEL_UNKNOWN_MESSAGE);
    expect(port.commands).toHaveLength(0);
  });
});

describe("Story 5.2 — the resolve seam's drift tolerance (never a raw throw)", () => {
  /** Port/stub plumbing shared by the three tolerance pins. */
  function registerLaunchPlumbing() {
    registerKeyStore({ async findActiveKeyIdByProvider() { return "key-1"; } } as never);
    registerStorage(makeStorage().storage);
    const port = makeGenerationsPort();
    registerGenerations(port);
    return port;
  }

  function registerOpenRouterModule(schemaFromSurface: (surface: unknown) => ParameterSchema | null) {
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
      schemaFromSurface,
    });
  }

  it("a THROWING schemaFromSurface degrades to the static fallback — the launch still succeeds", async () => {
    // Surface row + a module whose interpreter crashes on any payload.
    registerCatalogStore({
      async replaceProviderCatalog() {},
      async listActiveModels(modality) {
        return modality === "image" ? [SURFACE_MODEL] : [];
      },
      async getActiveModel() {
        return SURFACE_MODEL;
      },
      async isCatalogStale() {
        return false;
      },
    });
    registerOpenRouterModule(() => {
      throw new Error("interpreter crash (malformed jsonb payload)");
    });
    const port = registerLaunchPlumbing();

    // The static SCHEMA (ratio/output_count) governs: surface params are
    // unknown to it and rejected with the French message — but the resolve
    // seam itself never propagates the interpreter crash.
    await expect(
      launchGeneration("user-1", {
        prompt: "un chat",
        modelId: SURFACE_MODEL.providerModelId,
        params: { output_count: 2 },
        references: [],
      }),
    ).resolves.toEqual({ id: expect.any(String) });
    expect(port.commands).toHaveLength(1);
    expect(port.commands[0]!.params).toEqual({ ratio: "1:1", output_count: 2 });
  });

  it("a valid provider id with NO registered module degrades to the French LaunchValidationError — never a raw throw", async () => {
    registerCatalog(); // active row exists
    const port = registerLaunchPlumbing();
    // The provider registry is a globalThis map that persists across tests —
    // CLEAR it so the openrouter module is genuinely unregistered here.
    const registryKey = "__nova_providerRegistry__";
    const savedRegistry = (globalThis as Record<string, unknown>)[registryKey];
    delete (globalThis as Record<string, unknown>)[registryKey];
    try {
      await expect(
        launchGeneration("user-1", {
          prompt: "un chat",
          modelId: MODEL.providerModelId,
          params: {},
          references: [],
        }),
      ).rejects.toThrow(LAUNCH_MODEL_UNKNOWN_MESSAGE);
      expect(port.commands).toHaveLength(0);
    } finally {
      (globalThis as Record<string, unknown>)[registryKey] = savedRegistry;
    }
  });

  it("a module returning an EMPTY-FIELDS surface schema falls back to the static schema", async () => {
    registerCatalog(); // MODEL carries parameterSurface: null
    registerOpenRouterModule(() => ({ fields: [] })); // contract-violating empty authority
    const port = registerLaunchPlumbing();

    await launchGeneration("user-1", {
      prompt: "un chat",
      modelId: MODEL.providerModelId,
      params: { output_count: 2 },
      references: [],
    });
    expect(port.commands).toHaveLength(1);
    expect(port.commands[0]!.params).toEqual({ ratio: "1:1", output_count: 2 });
  });
});
