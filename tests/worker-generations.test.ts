/**
 * Story 2.5 — worker generation handlers over fake ports (the worker-handlers
 * idiom): vault idiom (unwrap → decrypt → zeroize), never-throw posture, the
 * bounded poll loop, outputs uploaded BEFORE `succeeded`, money rules carried
 * through the events, the cancel-during-submit race, and the cancel handler.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { decodeMasterKey, encryptSecret, generateDataKey, wrapKey } from "../src/core/vault";
import { providerError } from "../src/core/errors";
import { microUsd } from "../src/core/shared/micro-usd";
import type { ProviderPort, ProviderPollResult } from "../src/ports/provider.port";
import type { StoragePort } from "../src/ports/storage.port";
import type {
  GenerationTransitionEvent,
  GenerationsPort,
} from "../src/ports/generations.port";
import type { GenerationRow } from "../src/core/jobs/generation";
import type { KeyStore, EncryptedKeyRecord } from "../src/ports/key-store.port";

const FAKE_KEY = "sk-or-" + "f".repeat(30);
const MASTER_KEY = decodeMasterKey(Buffer.from(new Uint8Array(32).fill(7)).toString("base64"));

const { createGenerationHandler, createGenerationCancelHandler, GENERATION_INTERNAL_FAILURE_MESSAGE } = await import(
  "../src/worker/handlers"
);
const { GENERATION_OUTPUT_SAVE_FAILURE_MESSAGE, GENERATION_REFERENCE_RESOLVE_FAILURE_MESSAGE, GENERATION_TIMEOUT_MESSAGE } = await import(
  "../src/core/jobs/generation"
);
const { registerProvider } = await import("../src/core/providers/registry");
const { registerKeyStore } = await import("../src/core/keys/registry");
const { registerGenerations } = await import("../src/core/jobs/registry");
const { registerStorage } = await import("../src/core/storage/registry");

function makeKeyRecord(): EncryptedKeyRecord {
  const dataKey = generateDataKey();
  return {
    id: "key-1",
    userId: "user-1",
    provider: "openrouter",
    label: "Ma clé",
    last4: FAKE_KEY.slice(-4),
    status: "active",
    lastTestCode: null,
    createdAt: new Date("2026-10-04T10:00:00Z").toISOString(),
    ciphertext: encryptSecret(dataKey, FAKE_KEY),
    wrappedDataKey: wrapKey(MASTER_KEY, dataKey),
  };
}

function row(overrides: Partial<GenerationRow> = {}): GenerationRow {
  return {
    id: "gen-1",
    userId: "user-1",
    provider: "openrouter",
    providerModelId: "openrouter/test-image",
    modelLabel: "Test Image",
    kind: "image",
    prompt: "un chat",
    params: { ratio: "1:1" },
    references: [],
    keyId: "key-1",
    providerTaskId: null,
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

function makePort(initial: GenerationRow | null): GenerationsPort & {
  events: { id: string; event: GenerationTransitionEvent }[];
  touched: number;
  rows: Map<string, GenerationRow>;
} {
  const rows = new Map<string, GenerationRow>();
  if (initial) rows.set(initial.id, initial);
  return {
    events: [],
    touched: 0,
    rows,
    async launch() {
      throw new Error("not used");
    },
    async transition(id, event) {
      this.events.push({ id, event });
      // Simulates the DB write: the stored row reflects the transition (the
      // cancel-during-submit test overrides this to no-op the guard).
      const stored = this.rows.get(id);
      if (stored) {
        (stored as { status: string }).status =
          event.kind === "succeeded" ? "completed" : event.kind;
      }
    },
    async get(id) {
      return rows.get(id) ?? null;
    },
    async getForUser(id, userId) {
      const found = rows.get(id);
      return found && found.userId === userId ? found : null;
    },
    async listForUser() {
      return [...rows.values()];
    },
    async touch(id) {
      this.touched += 1;
      return rows.get(id) ?? null;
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

function makeStorage(overrides: Partial<StoragePort> = {}): StoragePort & {
  puts: { key: string; body: Uint8Array; contentType: string }[];
} {
  const puts: { key: string; body: Uint8Array; contentType: string }[] = [];
  return {
    puts,
    async put(key, body, contentType) {
      puts.push({ key, body, contentType });
      return { bytes: body.byteLength };
    },
    async deleteObject() {},
    async get() { return null; },
    async signedGetUrl(key) {
      return `https://signed/${key}`;
    },
    ...overrides,
  };
}

/** Registers a fake openrouter module whose port/submit/poll/cancel are scripted. */
function registerFakeProvider(scripted: Partial<ProviderPort>) {
  registerProvider("openrouter", {
    port: {
      id: "openrouter",
      getBalance: async () => ({ balanceMicroUsd: null, unlimited: false, usage: null }),
      submit: async () => "task-1",
      poll: async (): Promise<ProviderPollResult> => ({
        status: "queued",
        outputs: { outputs: [] },
        usageCost: null,
      }),
      cancel: async () => {},
      getBillingRecords: async () => [],
      ...scripted,
    },
    fetchCatalog: async () => ({ provider: "openrouter", models: [], modalities: [], fetchedAt: new Date() }),
    getParameterSchema: () => null,
    schemaFromSurface: () => null,
  });
}

async function makeStore(record: EncryptedKeyRecord | null): Promise<KeyStore> {
  return {
    async createPending() {
      throw new Error("not used");
    },
    async getEncryptedRecord() {
      return record;
    },
    async finalizeIngest() {},
    async setTestResult() {},
    async listForUser() {
      return [];
    },
    async getOwned() {
      return null;
    },
    async rename() {
      return null;
    },
    async delete() {
      return true;
    },
    async findAnyActiveKeyByProvider() {
      return null;
    },
    async findActiveKeyIdByProvider() {
      return record ? record.id : null;
    },
  };
}

const USAGE = { costMicroUsd: microUsd(4_000_000), rawCostUsd: 4, isByok: true };
const DATA_URL_OUTPUT = {
  kind: "image" as const,
  url: `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`,
};

afterEach(() => {
  vi.restoreAllMocks();
});

function message(generationId = "gen-1") {
  return [{ jobId: "job-1", payload: { generationId, keyId: "key-1" } }];
}

describe("createGenerationHandler", () => {
  it("happy path: submit → running → outputs uploaded BEFORE succeeded, money in the event", async () => {
    const record = makeKeyRecord();
    registerKeyStore(await makeStore(record));
    const port = makePort(row());
    registerGenerations(port);
    const storage = makeStorage();
    registerStorage(storage);
    registerFakeProvider({
      submit: async () => "task-42",
      poll: async () => ({
        status: "completed",
        outputs: { outputs: [DATA_URL_OUTPUT] },
        usageCost: USAGE,
      }),
    });
    const handler = createGenerationHandler({
      masterKey: MASTER_KEY,
      pollIntervalImageMs: 1,
      timeBoundMs: 5_000,
    });

    await handler(message());

    const kinds = port.events.map((entry) => entry.event.kind);
    expect(kinds).toEqual(["running", "succeeded"]);
    expect(port.events[0]!.event).toMatchObject({ kind: "running", providerTaskId: "task-42" });
    // Outputs exist durably (recorded on the event) before the row reads completed.
    const succeeded = port.events[1]!.event as Extract<GenerationTransitionEvent, { kind: "succeeded" }>;
    expect(succeeded.outputs).toEqual([
      { key: "generations/user-1/gen-1/0.png", contentType: "image/png", bytes: 9 },
    ]);
    expect(succeeded.usage).toEqual(USAGE);
    expect(storage.puts[0]!.key).toBe("generations/user-1/gen-1/0.png");
    // The plaintext key never lands in a recorded surface.
    expect(JSON.stringify(port.events)).not.toContain(FAKE_KEY);
  });

  it("submits the row's kind + params; video rows poll at the video cadence", async () => {
    const record = makeKeyRecord();
    registerKeyStore(await makeStore(record));
    const port = makePort(row({ kind: "video" }));
    registerGenerations(port);
    registerStorage(makeStorage());
    const submit = vi.fn(async () => "task-9");
    registerFakeProvider({ submit });
    const handler = createGenerationHandler({
      masterKey: MASTER_KEY,
      pollIntervalVideoMs: 1,
      timeBoundMs: 50,
    });

    await handler(message());

    expect(submit).toHaveBeenCalledWith(
      { kind: "video", providerModelId: "openrouter/test-image", prompt: "un chat", params: { ratio: "1:1" } },
      FAKE_KEY,
    );
    // Every pending poll touches the row (the stale sweeper's alive contract).
    expect(port.touched).toBeGreaterThan(0);
  });

  it("references resolve BEFORE submit (5.5): the submit request carries the storage bytes, in row order", async () => {
    const record = makeKeyRecord();
    registerKeyStore(await makeStore(record));
    const port = makePort(
      row({
        references: [
          { slot: "depart", key: "references/user-1/gen-1/depart.png", contentType: "image/png", bytes: 3 },
        ],
      }),
    );
    registerGenerations(port);
    const storedBytes = new Uint8Array([9, 8, 7]);
    const storage = makeStorage({
      async get(key) {
        return key === "references/user-1/gen-1/depart.png"
          ? { contentType: "image/png", bytes: storedBytes }
          : null;
      },
    });
    registerStorage(storage);
    const submit = vi.fn(async () => "task-refs-1");
    registerFakeProvider({
      submit,
      // Completed immediately — the pin ends at the submit boundary.
      poll: async () => ({ status: "completed", outputs: { outputs: [] }, usageCost: null }),
    });
    const handler = createGenerationHandler({
      masterKey: MASTER_KEY,
      pollIntervalImageMs: 1,
      timeBoundMs: 50,
    });

    await handler(message());

    expect(submit).toHaveBeenCalledTimes(1);
    // The neutral carriage (5.5): {slot, contentType, bytes} resolved from
    // storage — never a key, never the row's recorded byte COUNT.
    expect(submit).toHaveBeenCalledWith(
      {
        kind: "image",
        providerModelId: "openrouter/test-image",
        prompt: "un chat",
        params: { ratio: "1:1" },
        references: [{ slot: "depart", contentType: "image/png", bytes: storedBytes }],
      },
      FAKE_KEY,
    );
    // The normal lifecycle continues after the resolved submit.
    expect(port.events.map((entry) => entry.event.kind)).toEqual(["running", "succeeded"]);
  });

  it("a reference missing from storage fails the row with the French copy — the provider is never called (5.5)", async () => {
    const record = makeKeyRecord();
    registerKeyStore(await makeStore(record));
    const port = makePort(
      row({
        references: [
          { slot: "depart", key: "references/user-1/gen-1/gone.png", contentType: "image/png", bytes: 3 },
        ],
      }),
    );
    registerGenerations(port);
    const storage = makeStorage(); // get() → null (default fake)
    registerStorage(storage);
    const submit = vi.fn(async () => "task-never");
    registerFakeProvider({ submit });
    const handler = createGenerationHandler({ masterKey: MASTER_KEY });

    await handler(message());

    // The storage miss is an internal failure — code null, the dedicated
    // French copy, no usage; submit is never reached (never a partial set).
    expect(port.events).toHaveLength(1);
    expect(port.events[0]!.event).toEqual({
      kind: "failed",
      code: null,
      plainMessage: GENERATION_REFERENCE_RESOLVE_FAILURE_MESSAGE,
      usage: null,
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it("a queued/running poll touches the row, then the next poll completes", async () => {
    const record = makeKeyRecord();
    registerKeyStore(await makeStore(record));
    const port = makePort(row());
    registerGenerations(port);
    registerStorage(makeStorage());
    const polls: ProviderPollResult[] = [
      { status: "running", outputs: { outputs: [] }, usageCost: null },
      { status: "completed", outputs: { outputs: [DATA_URL_OUTPUT] }, usageCost: null },
    ];
    registerFakeProvider({
      poll: async () => polls.shift() ?? ({ status: "queued", outputs: { outputs: [] }, usageCost: null } as ProviderPollResult),
    });
    const handler = createGenerationHandler({
      masterKey: MASTER_KEY,
      pollIntervalImageMs: 1,
      timeBoundMs: 5_000,
    });

    await handler(message());

    expect(port.touched).toBe(1);
    expect(port.events.map((entry) => entry.event.kind)).toEqual(["running", "succeeded"]);
  });

  it("submit ProviderError → failed with the classified code + plain-French message, no usage", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const port = makePort(row());
    registerGenerations(port);
    registerStorage(makeStorage());
    registerFakeProvider({
      submit: async () => {
        throw providerError({ code: "key_invalid", provider: "openrouter" });
      },
    });
    const handler = createGenerationHandler({ masterKey: MASTER_KEY });

    await handler(message());

    expect(port.events).toHaveLength(1);
    const event = port.events[0]!.event as Extract<GenerationTransitionEvent, { kind: "failed" }>;
    expect(event.code).toBe("key_invalid");
    expect(event.plainMessage).toBe("La clé a été révoquée.");
    expect(event.usage).toBeNull();
  });

  it("submit internal crash → failed with code null (never provider_error)", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const port = makePort(row());
    registerGenerations(port);
    registerStorage(makeStorage());
    registerFakeProvider({
      submit: async () => {
        throw new Error("boom");
      },
    });
    const handler = createGenerationHandler({ masterKey: MASTER_KEY });

    await handler(message());

    const event = port.events[0]!.event as Extract<GenerationTransitionEvent, { kind: "failed" }>;
    expect(event.code).toBeNull();
    expect(event.plainMessage).toBe(GENERATION_INTERNAL_FAILURE_MESSAGE);
  });

  it("poll ProviderError → failed with the classified code", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const port = makePort(row());
    registerGenerations(port);
    registerStorage(makeStorage());
    registerFakeProvider({
      poll: async () => {
        throw providerError({ code: "provider_error", provider: "openrouter" });
      },
    });
    const handler = createGenerationHandler({
      masterKey: MASTER_KEY,
      pollIntervalImageMs: 1,
      timeBoundMs: 5_000,
    });

    await handler(message());

    const event = port.events[1]!.event as Extract<GenerationTransitionEvent, { kind: "failed" }>;
    expect(event.code).toBe("provider_error");
  });

  it("keyed download (Story 5.4): Authorization attached ONLY for requiresKeyAuth outputs; unflagged URLs byte-identical (no header)", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const port = makePort(row({ kind: "video" }));
    registerGenerations(port);
    const storage = makeStorage();
    registerStorage(storage);
    const FLAGGED = { kind: "video" as const, url: "https://fixture.invalid/outputs/a.mp4", requiresKeyAuth: true as const };
    const UNFLAGGED = { kind: "video" as const, url: "https://fixture.invalid/outputs/b.mp4" };
    registerFakeProvider({
      poll: async () => ({
        status: "completed",
        outputs: { outputs: [FLAGGED, UNFLAGGED] },
        usageCost: null,
      }),
    });
    const fetchCalls: { url: string; init?: RequestInit }[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      fetchCalls.push({ url: typeof url === "string" ? url : url.toString(), init });
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "video/mp4" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const handler = createGenerationHandler({
        masterKey: MASTER_KEY,
        pollIntervalVideoMs: 1,
        timeBoundMs: 5_000,
      });
      await handler(message());

      expect(port.events.map((entry) => entry.event.kind)).toEqual(["running", "succeeded"]);
      expect(fetchCalls).toHaveLength(2);
      const headersOf = (call: { init?: RequestInit }): Headers => new Headers(call.init?.headers);
      // Flagged output → the polled key rides as Bearer.
      expect(fetchCalls[0]!.url).toBe(FLAGGED.url);
      expect(headersOf(fetchCalls[0]!).get("authorization")).toBe(`Bearer ${FAKE_KEY}`);
      // Unflagged output → NO auth header (WaveSpeed path byte-identical).
      expect(fetchCalls[1]!.url).toBe(UNFLAGGED.url);
      expect(headersOf(fetchCalls[1]!).get("authorization")).toBeNull();
      // Both outputs land in the generic by-kind storage path.
      expect(storage.puts.map((entry) => entry.key)).toEqual([
        "generations/user-1/gen-1/0.mp4",
        "generations/user-1/gen-1/1.mp4",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("upload failure → failed with the save copy, money rules still applied (usage carried)", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const port = makePort(row());
    registerGenerations(port);
    registerStorage(makeStorage({ put: async () => { throw new Error("bucket down"); } }));
    registerFakeProvider({
      poll: async () => ({
        status: "completed",
        outputs: { outputs: [DATA_URL_OUTPUT] },
        usageCost: USAGE,
      }),
    });
    const handler = createGenerationHandler({
      masterKey: MASTER_KEY,
      pollIntervalImageMs: 1,
      timeBoundMs: 5_000,
    });

    await handler(message());

    expect(port.events).toHaveLength(2);
    const event = port.events[1]!.event as Extract<GenerationTransitionEvent, { kind: "failed" }>;
    expect(event.plainMessage).toBe(GENERATION_OUTPUT_SAVE_FAILURE_MESSAGE);
    expect(event.usage).toEqual(USAGE); // money possibly spent is never unrecorded
  });

  it("in-handler time bound exceeded → failed (not hung), no usage", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const port = makePort(row());
    registerGenerations(port);
    registerStorage(makeStorage());
    registerFakeProvider({
      poll: async () => ({ status: "running", outputs: { outputs: [] }, usageCost: null }),
    });
    const handler = createGenerationHandler({
      masterKey: MASTER_KEY,
      pollIntervalImageMs: 1,
      timeBoundMs: 1,
    });

    await handler(message());

    const event = port.events[1]!.event as Extract<GenerationTransitionEvent, { kind: "failed" }>;
    expect(event.plainMessage).toBe(GENERATION_TIMEOUT_MESSAGE);
    expect(event.usage).toBeNull();
  });

  it("provider-declared failed status → failed provider_error with the response usage", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const port = makePort(row());
    registerGenerations(port);
    registerStorage(makeStorage());
    registerFakeProvider({
      poll: async () => ({ status: "failed", outputs: { outputs: [] }, usageCost: USAGE }),
    });
    const handler = createGenerationHandler({
      masterKey: MASTER_KEY,
      pollIntervalImageMs: 1,
      timeBoundMs: 5_000,
    });

    await handler(message());

    const event = port.events[1]!.event as Extract<GenerationTransitionEvent, { kind: "failed" }>;
    expect(event.code).toBe("provider_error");
    expect(event.usage).toEqual(USAGE);
  });

  it("provider-declared cancelled status → cancelled event (no money write)", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const port = makePort(row());
    registerGenerations(port);
    registerStorage(makeStorage());
    registerFakeProvider({
      poll: async () => ({ status: "cancelled", outputs: { outputs: [] }, usageCost: null }),
    });
    const handler = createGenerationHandler({
      masterKey: MASTER_KEY,
      pollIntervalImageMs: 1,
      timeBoundMs: 5_000,
    });

    await handler(message());

    expect(port.events[1]!.event).toEqual({ kind: "cancelled" });
  });

  it("cancel-during-submit race: the row is no longer running after submit → best-effort provider stop, no further transitions", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const port = makePort(row());
    registerGenerations(port);
    registerStorage(makeStorage());
    const cancel = vi.fn(async () => {});
    registerFakeProvider({ submit: async () => "task-5", cancel });
    const handler = createGenerationHandler({ masterKey: MASTER_KEY });

    // Simulate the operator's cancel landing while the submit was in flight:
    // the guarded transition no-ops and only the POST-submit row read observes
    // the cancelled row (the initial read still sees the queued row).
    const guardedNoop = vi.fn(async () => {});
    port.transition = guardedNoop; // the guarded transition no-ops
    let reads = 0;
    port.get = async () => {
      reads += 1;
      return reads === 1 ? row() : row({ status: "cancelled", providerTaskId: "task-5" });
    };

    await handler(message());

    expect(cancel).toHaveBeenCalledWith("task-5", FAKE_KEY);
    // Only the (no-op) running attempt — the poll loop never starts.
    expect(guardedNoop).toHaveBeenCalledTimes(1);
    expect(port.events).toHaveLength(0);
  });

  it("a missing row aborts silently; a non-queued row aborts silently", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const missing = makePort(null);
    registerGenerations(missing);
    registerStorage(makeStorage());
    registerFakeProvider({});
    const submit = vi.fn(async () => "task-1");
    registerFakeProvider({ submit });

    const handler = createGenerationHandler({ masterKey: MASTER_KEY });
    await handler(message());
    expect(submit).not.toHaveBeenCalled();

    const done = makePort(row({ status: "completed" }));
    registerGenerations(done);
    await handler(message());
    expect(done.events).toHaveLength(0);
  });

  it("a missing key record fails the row as key_invalid", async () => {
    registerKeyStore(await makeStore(null));
    const port = makePort(row());
    registerGenerations(port);
    registerStorage(makeStorage());
    const submit = vi.fn(async () => "task-1");
    registerFakeProvider({ submit });
    const handler = createGenerationHandler({ masterKey: MASTER_KEY });

    await handler(message());

    const event = port.events[0]!.event as Extract<GenerationTransitionEvent, { kind: "failed" }>;
    expect(event.code).toBe("key_invalid");
    expect(submit).not.toHaveBeenCalled();
  });
});

describe("createGenerationCancelHandler", () => {
  function cancelMessage() {
    return [{ jobId: "job-c-1", payload: { generationId: "gen-1", keyId: "key-1", providerTaskId: "task-1" } }];
  }

  it("decrypts and stops the provider task on a cancelled row", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const port = makePort(row({ status: "cancelled", providerTaskId: "task-1" }));
    registerGenerations(port);
    const cancel = vi.fn(async () => {});
    registerFakeProvider({ cancel });

    const handler = createGenerationCancelHandler({ masterKey: MASTER_KEY });
    await handler(cancelMessage());

    expect(cancel).toHaveBeenCalledWith("task-1", FAKE_KEY);
  });

  it("a provider cancel failure never throws (the row is already terminal)", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const port = makePort(row({ status: "cancelled", providerTaskId: "task-1" }));
    registerGenerations(port);
    registerFakeProvider({
      cancel: async () => {
        throw new Error("provider down");
      },
    });

    const handler = createGenerationCancelHandler({ masterKey: MASTER_KEY });
    await expect(handler(cancelMessage())).resolves.toBeUndefined();
  });

  it("a row that is not cancelled aborts without a provider call", async () => {
    registerKeyStore(await makeStore(makeKeyRecord()));
    const port = makePort(row({ status: "completed" }));
    registerGenerations(port);
    const cancel = vi.fn(async () => {});
    registerFakeProvider({ cancel });

    const handler = createGenerationCancelHandler({ masterKey: MASTER_KEY });
    await handler(cancelMessage());
    expect(cancel).not.toHaveBeenCalled();
  });
});
