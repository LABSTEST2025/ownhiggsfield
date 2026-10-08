/**
 * Story 2.1 — OpenRouter generation contract tests (AD-2/AD-6): image submit
 * (synchronous /api/v1/images → data: URL outputs, in-process handoff to poll,
 * BYOK capture via GET /api/v1/generation?id=), video submit/poll (closed
 * status vocabulary incl. expired→failed, unsigned_urls, usage.cost), cancel
 * best-effort, and the not_implemented billing stub. Pins the cost-capture
 * contract: usage.cost converted to MicroUsdInt exactly once, raw float
 * retained, isByok from the generation endpoint or null.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderError } from "../src/core/errors";
import type { GenerationRequest } from "../src/ports/provider.port";

function fixture(name: string): Promise<string> {
  return readFile(join(process.cwd(), "fixtures", name), "utf8");
}

// Key literals are concatenated so the source never matches the CI key-shaped
// grep; the runtime value is only exercised against the mock fetch.
const OPENROUTER_KEY = "sk-or-v1-" + "f".repeat(28);

const afterFetches: (() => void)[] = [];
afterEach(() => {
  while (afterFetches.length) afterFetches.pop()!();
});

function stubFetch(status: number, body: string) {
  const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    // 204 is a null-body status — the Response constructor rejects a body there.
    new Response(status === 204 ? null : body, { status }),
  );
  vi.stubGlobal("fetch", fetchMock);
  afterFetches.push(() => {
    vi.unstubAllGlobals();
  });
  return fetchMock;
}

interface Route {
  match: RegExp;
  status: number;
  body: string;
}

/** Routes fetches by URL pattern — the OpenRouter flows chain several calls. */
function stubFetchRoute(routes: Route[]) {
  const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const text = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    for (const route of routes) {
      if (route.match.test(text)) return new Response(route.status === 204 ? null : route.body, { status: route.status });
    }
    throw new Error(`unrouted fetch in test: ${text}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  afterFetches.push(() => {
    vi.unstubAllGlobals();
  });
  return fetchMock;
}

const IMAGES_URL = "https://openrouter.ai/api/v1/images";
const VIDEOS_URL = "https://openrouter.ai/api/v1/videos";
const GENERATION_URL = "https://openrouter.ai/api/v1/generation";

describe("openrouter adapter — image submit (synchronous, in-process handoff)", () => {
  it("images-200 → data-URL outputs, provider id as taskId, BYOK captured from the generation endpoint", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const fetchMock = stubFetchRoute([
      { match: new RegExp(`^${IMAGES_URL}$`), status: 200, body: await fixture(join("openrouter", "images-200.json")) },
      { match: new RegExp(`^${GENERATION_URL}\\?id=fixture-generation-id$`), status: 200, body: await fixture(join("openrouter", "generation-200.json")) },
    ]);
    const adapter = createOpenRouterAdapter();
    const taskId = await adapter.submit(
      { kind: "image", providerModelId: "openrouter/test-image-model", prompt: "un chat (fixture)", params: {} },
      OPENROUTER_KEY,
    );
    expect(taskId).toBe("fixture-generation-id");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(IMAGES_URL);
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ model: "openrouter/test-image-model", prompt: "un chat (fixture)" }));

    // Sync result handed to poll through the in-process map (same invocation).
    const result = await adapter.poll(taskId, OPENROUTER_KEY);
    expect(result.status).toBe("completed");
    expect(result.outputs).toEqual({
      outputs: [{ kind: "image", url: "data:image/png;base64,Zml4dHVyZS1pbWFnZS1ieXRlcy1zeW50aGV0aWM=" }],
    });
    // BYOK semantics (fixture generation-200): is_byok parsed once, total_cost
    // converted exactly once with the raw float retained (AD-6/F2).
    expect(result.usageCost).toEqual({ costMicroUsd: 4_200, rawCostUsd: 0.0042, isByok: true });
  });

  it("provider id present but generation endpoint 404 → fallback to response usage.cost, isByok null", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetchRoute([
      { match: new RegExp(`^${IMAGES_URL}$`), status: 200, body: await fixture(join("openrouter", "images-200.json")) },
      { match: new RegExp(`^${GENERATION_URL}\\?id=fixture-generation-id$`), status: 404, body: JSON.stringify({ error: { message: "Not found (fixture)", code: 404 } }) },
    ]);
    const adapter = createOpenRouterAdapter();
    const taskId = await adapter.submit(
      { kind: "image", providerModelId: "openrouter/test-image-model", prompt: "un chat (fixture)", params: {} },
      OPENROUTER_KEY,
    );
    expect(taskId).toBe("fixture-generation-id");
    const result = await adapter.poll(taskId, OPENROUTER_KEY);
    expect(result.status).toBe("completed");
    expect(result.usageCost).toEqual({ costMicroUsd: 3_100, rawCostUsd: 0.0031, isByok: null });
  });

  it("references ride the wire (5.5): request references compose the input_references image_url entries in order", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const fetchMock = stubFetch(200, await fixture(join("openrouter", "images-200.json")));
    const adapter = createOpenRouterAdapter();
    const pngBytes = Buffer.from("png-reference-bytes-1");
    const jpgBytes = Buffer.from("jpg-reference-bytes-2");
    const taskId = await adapter.submit(
      {
        kind: "image",
        providerModelId: "openrouter/test-image-model",
        prompt: "un chat (fixture)",
        params: {},
        references: [
          { slot: "depart", contentType: "image/png", bytes: pngBytes },
          { slot: "style", contentType: "image/jpeg", bytes: jpgBytes },
        ],
      },
      OPENROUTER_KEY,
    );
    expect(taskId).toBe("fixture-generation-id");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    // Story 5.5 (live-verified 2026-10-05): the attached references reach the
    // wire as `{type:"image_url", image_url:{url: data:}}` entries under the
    // top-level `input_references` key, in request order; the no-reference
    // bodies above stay byte-identical.
    expect(init.body).toBe(JSON.stringify({
      model: "openrouter/test-image-model",
      prompt: "un chat (fixture)",
      input_references: [
        { type: "image_url", image_url: { url: `data:image/png;base64,${pngBytes.toString("base64")}` } },
        { type: "image_url", image_url: { url: `data:image/jpeg;base64,${jpgBytes.toString("base64")}` } },
      ],
    }));
  });

  it("references compose WITH non-empty params (5.5): the exact body spreads params then appends input_references", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const fetchMock = stubFetch(200, await fixture(join("openrouter", "images-200.json")));
    const adapter = createOpenRouterAdapter();
    const pngBytes = Buffer.from("param-ref-bytes");
    const taskId = await adapter.submit(
      {
        kind: "image",
        providerModelId: "openrouter/test-image-model",
        prompt: "un chat (fixture)",
        params: { aspect_ratio: "16:9", n: 2 },
        references: [{ slot: "depart", contentType: "image/png", bytes: pngBytes }],
      },
      OPENROUTER_KEY,
    );
    expect(taskId).toBe("fixture-generation-id");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    // Pinned FULL body: the surface params spread first (never clobbered),
    // then model/prompt at transport level, then the input_references entries.
    expect(init.body).toBe(JSON.stringify({
      aspect_ratio: "16:9",
      n: 2,
      model: "openrouter/test-image-model",
      prompt: "un chat (fixture)",
      input_references: [
        { type: "image_url", image_url: { url: `data:image/png;base64,${pngBytes.toString("base64")}` } },
      ],
    }));
  });

  it("no provider id in the response → orimg- synthetic taskId, no follow-up fetch, usage.cost fallback (isByok null)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const fetchMock = stubFetch(200, JSON.stringify({
      data: [{ b64_json: "Zml4dHVyZS1pbWFnZS1ieXRlcy1zeW50aGV0aWM=" }],
      usage: { cost: 0.0031 },
    }));
    const adapter = createOpenRouterAdapter();
    const taskId = await adapter.submit(
      { kind: "image", providerModelId: "openrouter/test-image-model", prompt: "un chat (fixture)", params: {} },
      OPENROUTER_KEY,
    );
    expect(taskId.startsWith("orimg-")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const result = await adapter.poll(taskId, OPENROUTER_KEY);
    expect(result.status).toBe("completed");
    expect(result.usageCost).toEqual({ costMicroUsd: 3_100, rawCostUsd: 0.0031, isByok: null });
  });

  it("fetchGenerationMetadata failing via network throw → submit falls back to the response usage, isByok null", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    // Only /images is routed: the follow-up generation call throws (network
    // failure) — metadata is best-effort, the sync response usage stands.
    const fetchMock = stubFetchRoute([
      { match: new RegExp(`^${IMAGES_URL}$`), status: 200, body: await fixture(join("openrouter", "images-200.json")) },
    ]);
    const adapter = createOpenRouterAdapter();
    const taskId = await adapter.submit(
      { kind: "image", providerModelId: "openrouter/test-image-model", prompt: "un chat (fixture)", params: {} },
      OPENROUTER_KEY,
    );
    expect(taskId).toBe("fixture-generation-id");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const result = await adapter.poll(taskId, OPENROUTER_KEY);
    expect(result.usageCost).toEqual({ costMicroUsd: 3_100, rawCostUsd: 0.0031, isByok: null });
  });

  it("usage.cost absent → usageCost null; media_type propagates into the data URL; empty b64_json entries dropped", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(200, JSON.stringify({
      data: [{ b64_json: "Zml4dHVyZS1pbWFnZS1ieXRlcy1zeW50aGV0aWM=", media_type: "image/webp" }, { b64_json: "" }],
    }));
    const adapter = createOpenRouterAdapter();
    const taskId = await adapter.submit(
      { kind: "image", providerModelId: "openrouter/test-image-model", prompt: "un chat (fixture)", params: {} },
      OPENROUTER_KEY,
    );
    const result = await adapter.poll(taskId, OPENROUTER_KEY);
    expect(result.outputs).toEqual({
      outputs: [{ kind: "image", url: "data:image/webp;base64,Zml4dHVyZS1pbWFnZS1ieXRlcy1zeW50aGV0aWM=" }],
    });
    expect(result.usageCost).toBeNull();
  });

  it("error classification: 401 → key_invalid, 402 → insufficient_balance (money state, not a key problem), 500 → provider_error, timeout → timeout, network → network_error", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const request: GenerationRequest = { kind: "image", providerModelId: "m", prompt: "un chat (fixture)", params: {} };
    const adapter = createOpenRouterAdapter();

    stubFetch(401, JSON.stringify({ error: { message: "Invalid key (fixture)", code: 401 } }));
    await expect(adapter.submit(request, OPENROUTER_KEY)).rejects.toMatchObject({ code: "key_invalid" });

    stubFetch(402, JSON.stringify({ error: { message: "Insufficient credits (fixture)", code: 402 } }));
    const credits = (await adapter.submit(request, OPENROUTER_KEY).catch((e) => e)) as ProviderError;
    expect(credits.code).toBe("insufficient_balance");
    expect(credits.retryable).toBe(false);
    expect(credits.providerMessage).toBe("Insufficient credits (fixture)");

    stubFetch(500, JSON.stringify({ error: { message: "Upstream unavailable (fixture)", code: 503 } }));
    await expect(adapter.submit(request, OPENROUTER_KEY)).rejects.toMatchObject({ code: "provider_error", retryable: true });

    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    afterFetches.push(() => vi.unstubAllGlobals());
    await expect(adapter.submit(request, OPENROUTER_KEY)).rejects.toMatchObject({ code: "network_error" });

    // Story 2.7: a timeout-like rejection (AbortSignal.timeout) classifies as
    // `timeout` — not network_error.
    vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }); }));
    afterFetches.push(() => vi.unstubAllGlobals());
    await expect(adapter.submit(request, OPENROUTER_KEY)).rejects.toMatchObject({ code: "timeout" });
  });

  it("moderation-marker message → content_refused (AC copy, bounded message, no raw body); marker miss stays provider_error", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const request: GenerationRequest = { kind: "image", providerModelId: "m", prompt: "un chat (fixture)", params: {} };
    const adapter = createOpenRouterAdapter();

    stubFetch(400, JSON.stringify({ error: { message: "Input flagged by our moderation system (fixture)", code: 400 } }));
    const refused = (await adapter.submit(request, OPENROUTER_KEY).catch((e) => e)) as ProviderError;
    expect(refused.code).toBe("content_refused");
    expect(refused.retryable).toBe(false);
    expect(refused.plainMessage).toBe("Le prompt a été refusé par le fournisseur (politique de contenu).");
    expect(refused.providerMessage).toBe("Input flagged by our moderation system (fixture)");

    // Marker miss → provider_error (never a guessed refusal).
    stubFetch(400, JSON.stringify({ error: { message: "Something else went wrong (fixture)", code: 400 } }));
    await expect(adapter.submit(request, OPENROUTER_KEY)).rejects.toMatchObject({ code: "provider_error", retryable: true });
  });

  it("a 5xx body containing a moderation marker stays retryable provider_error; a refusal in a NON-JSON body is classified over the bounded raw text", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const request: GenerationRequest = { kind: "image", providerModelId: "m", prompt: "un chat (fixture)", params: {} };
    const adapter = createOpenRouterAdapter();

    // 5xx + marker → server problem, never a refusal verdict.
    stubFetch(500, JSON.stringify({ error: { message: "moderation service crashed (fixture)", code: 500 } }));
    await expect(adapter.submit(request, OPENROUTER_KEY)).rejects.toMatchObject({ code: "provider_error", retryable: true });

    // Refusal conveyed in a malformed (non-JSON) body → content_refused over
    // the bounded raw text; a malformed body without a marker stays generic.
    stubFetch(200, "not json — prompt flagged by moderation (fixture)");
    await expect(adapter.submit(request, OPENROUTER_KEY)).rejects.toMatchObject({
      code: "content_refused",
      retryable: false,
    });
    stubFetch(200, "not json — something else (fixture)");
    await expect(adapter.submit(request, OPENROUTER_KEY)).rejects.toMatchObject({ code: "provider_error", retryable: true });
  });
});

describe("openrouter adapter — video submit/poll (closed status vocabulary)", () => {
  it("videos 202 → id as taskId; body composed {…params, model, prompt} with duration coerced back to number; dedicated submit timeout applied", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const fetchMock = stubFetch(202, await fixture(join("openrouter", "videos-submit-202.json")));
    // Spec 5.3 timeout pin: the video submit applies its dedicated budget
    // (120 s — mirrors IMAGE_SUBMIT_TIMEOUT_MS, strictly under the pg-boss
    // job expiry of 2400 s), never the default 10 s network budget.
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const adapter = createOpenRouterAdapter();
    const taskId = await adapter.submit(
      { kind: "video", providerModelId: "openrouter/test-video-model", prompt: "vague (fixture)", params: { duration: "5", aspect_ratio: "16:9" } },
      OPENROUTER_KEY,
    );
    expect(taskId).toBe("fixture-video-id");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(VIDEOS_URL);
    expect(init.method).toBe("POST");
    // Story 5.3 (verified live 2026-10-05): the /videos contract needs model
    // + prompt at transport level; a stringified numeric surface param
    // (duration "5" — the schema seam stringifies select values) reaches the
    // wire as the number 5; the params-spread never clobbers model/prompt.
    expect(init.body).toBe(JSON.stringify({
      duration: 5,
      aspect_ratio: "16:9",
      model: "openrouter/test-video-model",
      prompt: "vague (fixture)",
    }));
    expect(timeoutSpy).toHaveBeenCalledWith(120_000);
    timeoutSpy.mockRestore();
  });

  it("params carrying hostile model/prompt keys → the transport values win (spread order)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const fetchMock = stubFetch(202, await fixture(join("openrouter", "videos-submit-202.json")));
    const adapter = createOpenRouterAdapter();
    await adapter.submit(
      {
        kind: "video",
        providerModelId: "openrouter/test-video-model",
        prompt: "vague (fixture)",
        params: { model: "openrouter/hostile-mis-recorded", prompt: "hostile (fixture)" },
      },
      OPENROUTER_KEY,
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBe(JSON.stringify({
      model: "openrouter/test-video-model",
      prompt: "vague (fixture)",
    }));
  });

  it("non-numeric string in a coerced param stays verbatim; poll keeps the default 10 s budget", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const fetchMock = stubFetch(202, await fixture(join("openrouter", "videos-submit-202.json")));
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const adapter = createOpenRouterAdapter();
    await adapter.submit(
      { kind: "video", providerModelId: "openrouter/test-video-model", prompt: "vague (fixture)", params: { duration: "pas-un-nombre (fixture)" } },
      OPENROUTER_KEY,
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBe(JSON.stringify({
      duration: "pas-un-nombre (fixture)",
      model: "openrouter/test-video-model",
      prompt: "vague (fixture)",
    }));
    expect(timeoutSpy).toHaveBeenCalledWith(120_000);
    // The poll path keeps the default 10 s network budget — the dedicated
    // 120 s budget is the submit's only.
    await adapter.poll("fixture-video-id", OPENROUTER_KEY);
    expect(timeoutSpy).toHaveBeenCalledWith(10_000);
    timeoutSpy.mockRestore();
  });

  it("video frame references ride the wire (5.5): depart/fin compose the top-level first_frame/last_frame image_url keys", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const fetchMock = stubFetch(202, await fixture(join("openrouter", "videos-submit-202.json")));
    const adapter = createOpenRouterAdapter();
    const firstBytes = Buffer.from("first-frame-bytes");
    const lastBytes = Buffer.from("last-frame-bytes");
    await adapter.submit(
      {
        kind: "video",
        providerModelId: "openrouter/test-video-model",
        prompt: "vague (fixture)",
        params: { duration: "5", aspect_ratio: "16:9" },
        references: [
          { slot: "depart", contentType: "image/png", bytes: firstBytes },
          { slot: "fin", contentType: "image/png", bytes: lastBytes },
        ],
      },
      OPENROUTER_KEY,
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    // Story 5.5 (202-accepted live 2026-10-05; provider consumption unproven —
    // the /videos endpoint tolerates the keys without validating them): video
    // frame references are top-level `first_frame`/`last_frame` keys each
    // carrying the image_url object; the duration coercion and the
    // params-spread are unchanged.
    expect(init.body).toBe(JSON.stringify({
      duration: 5,
      aspect_ratio: "16:9",
      model: "openrouter/test-video-model",
      prompt: "vague (fixture)",
      first_frame: { type: "image_url", image_url: { url: `data:image/png;base64,${firstBytes.toString("base64")}` } },
      last_frame: { type: "image_url", image_url: { url: `data:image/png;base64,${lastBytes.toString("base64")}` } },
    }));
  });

  it("video references other than depart/fin (personnage/style) never map to a wire key (5.5 defensive filter)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const fetchMock = stubFetch(202, await fixture(join("openrouter", "videos-submit-202.json")));
    const adapter = createOpenRouterAdapter();
    await adapter.submit(
      {
        kind: "video",
        providerModelId: "openrouter/test-video-model",
        prompt: "vague (fixture)",
        params: { duration: "5" },
        references: [{ slot: "personnage", contentType: "image/png", bytes: Buffer.from("png") }],
      },
      OPENROUTER_KEY,
    );
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    // The closed mapping (depart → first_frame, fin → last_frame) filters
    // every non-frame slot — no personnage key, no first/last key: the body
    // stays the no-reference wire shape (core validation rejects the vary).
    expect(init.body).toBe(JSON.stringify({
      duration: 5,
      model: "openrouter/test-video-model",
      prompt: "vague (fixture)",
    }));
  });

  it("videos 202 without an id → provider_error (retryable) — the no-id guard is unchanged (spec 5.3 matrix)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(202, JSON.stringify({ status: "pending" }));
    const adapter = createOpenRouterAdapter();
    await expect(
      adapter.submit(
        { kind: "video", providerModelId: "openrouter/test-video-model", prompt: "vague (fixture)", params: {} },
        OPENROUTER_KEY,
      ),
    ).rejects.toMatchObject({ code: "provider_error", retryable: true });
  });

  it.each([
    ["pending", "queued", "videos-poll-pending.json"],
    ["in_progress", "running", null],
    ["completed", "completed", "videos-poll-completed.json"],
    ["failed", "failed", "videos-poll-failed.json"],
    ["cancelled", "cancelled", null],
    ["expired", "failed", null],
  ])("video status %s → %s", async (providerStatus, expected, fixtureName) => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const body = fixtureName
      ? await fixture(join("openrouter", fixtureName))
      : JSON.stringify({ id: "fixture-video-id", status: providerStatus });
    stubFetch(200, body);
    const adapter = createOpenRouterAdapter();
    const result = await adapter.poll("fixture-video-id", OPENROUTER_KEY);
    expect(result.status).toBe(expected);
  });

  it("completed video poll → unsigned_urls as video-kind outputs flagged requiresKeyAuth (content URLs need the key), usage.cost converted exactly once (raw retained, isByok null)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(200, await fixture(join("openrouter", "videos-poll-completed.json")));
    const adapter = createOpenRouterAdapter();
    const result = await adapter.poll("fixture-video-id", OPENROUTER_KEY);
    expect(result.outputs).toEqual({
      outputs: [{ kind: "video", url: "https://fixture.invalid/outputs/fixture-video-0.mp4", requiresKeyAuth: true }],
    });
    expect(result.usageCost).toEqual({ costMicroUsd: 120_000, rawCostUsd: 0.12, isByok: null });
  });

  it("empty unsigned_urls entries are dropped", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(200, JSON.stringify({
      id: "fixture-video-id",
      status: "completed",
      unsigned_urls: ["https://fixture.invalid/outputs/fixture-video-0.mp4", ""],
      usage: { cost: 0.12 },
    }));
    const adapter = createOpenRouterAdapter();
    const result = await adapter.poll("fixture-video-id", OPENROUTER_KEY);
    expect(result.outputs).toEqual({
      outputs: [{ kind: "video", url: "https://fixture.invalid/outputs/fixture-video-0.mp4", requiresKeyAuth: true }],
    });
  });

  it("the auth flag is video-poll-only: image handoff outputs carry NO requiresKeyAuth (Story 5.4)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(200, await fixture(join("openrouter", "images-200.json")));
    const adapter = createOpenRouterAdapter();
    const taskId = await adapter.submit(
      { kind: "image", providerModelId: "openrouter/test-image-model", prompt: "un chat (fixture)", params: {} },
      OPENROUTER_KEY,
    );
    const result = await adapter.poll(taskId, OPENROUTER_KEY);
    // The data:-URL image outputs never set the flag — the worker must not
    // attach a key to them (no Authorization on data: paths).
    for (const output of result.outputs.outputs) {
      expect("requiresKeyAuth" in output).toBe(false);
    }
  });

  it("unknown video status → provider_error", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(200, JSON.stringify({ id: "fixture-video-id", status: "beamed_up" }));
    const adapter = createOpenRouterAdapter();
    await expect(adapter.poll("fixture-video-id", OPENROUTER_KEY)).rejects.toMatchObject({
      code: "provider_error",
      retryable: true,
    });
  });

  it("orimg- synthetic id lost with the process (empty handoff) → failed, no cost, no fetch", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const fetchMock = stubFetch(200, "{}");
    const adapter = createOpenRouterAdapter();
    const result = await adapter.poll("orimg-00000000-0000-4000-8000-000000000000", OPENROUTER_KEY);
    expect(result.status).toBe("failed");
    expect(result.outputs).toEqual({ outputs: [] });
    expect(result.usageCost).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("map miss on a real provider id → /videos 404 → generation-endpoint fallback captures BYOK cost, row-sweepable failed", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetchRoute([
      { match: /\/videos\/fixture-lost-generation-id$/, status: 404, body: JSON.stringify({ error: { message: "Not found (fixture)", code: 404 } }) },
      { match: new RegExp(`^${GENERATION_URL}\\?id=fixture-lost-generation-id$`), status: 200, body: await fixture(join("openrouter", "generation-200.json")) },
    ]);
    const adapter = createOpenRouterAdapter();
    const result = await adapter.poll("fixture-lost-generation-id", OPENROUTER_KEY);
    // Crash between submit and poll: failed status (Story 2.5 sweeps the row)
    // with the real cost recovered — money never silently unrecorded (AD-4).
    expect(result.status).toBe("failed");
    expect(result.usageCost).toEqual({ costMicroUsd: 4_200, rawCostUsd: 0.0042, isByok: true });
  });
});

describe("openrouter adapter — malformed success responses (contract anomalies)", () => {
  it("200 with an unparseable body through image submit → provider_error (retryable)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(200, "<html>");
    const adapter = createOpenRouterAdapter();
    await expect(
      adapter.submit({ kind: "image", providerModelId: "m", prompt: "un chat (fixture)", params: {} }, OPENROUTER_KEY),
    ).rejects.toMatchObject({ code: "provider_error", retryable: true });
  });

  it("200 with an unparseable body through video poll → provider_error (retryable)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(200, "<html>");
    const adapter = createOpenRouterAdapter();
    await expect(adapter.poll("fixture-video-id", OPENROUTER_KEY)).rejects.toMatchObject({
      code: "provider_error",
      retryable: true,
    });
  });
});

describe("openrouter adapter — cancel (best-effort, ASSUMPTION-pinned)", () => {
  it.each([
    [200, "ok"],
    [204, "no content"],
    [404, "already gone"],
    [405, "cancel unsupported"],
  ])("HTTP %s → resolves (best-effort no-op)", async (status) => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const fetchMock = stubFetch(status, "{}");
    const adapter = createOpenRouterAdapter();
    await expect(adapter.cancel("fixture-video-id", OPENROUTER_KEY)).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${VIDEOS_URL}/fixture-video-id`);
    expect(init.method).toBe("DELETE");
  });

  it("other errors classified: 401 → key_invalid, 500 → provider_error, network → network_error", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const adapter = createOpenRouterAdapter();
    stubFetch(401, JSON.stringify({ error: { message: "Invalid key (fixture)", code: 401 } }));
    await expect(adapter.cancel("t", OPENROUTER_KEY)).rejects.toMatchObject({ code: "key_invalid" });
    stubFetch(500, JSON.stringify({ error: { message: "boom (fixture)", code: 500 } }));
    await expect(adapter.cancel("t", OPENROUTER_KEY)).rejects.toMatchObject({ code: "provider_error", retryable: true });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    afterFetches.push(() => vi.unstubAllGlobals());
    await expect(adapter.cancel("t", OPENROUTER_KEY)).rejects.toMatchObject({ code: "network_error" });
  });
});

describe("openrouter adapter — getBillingRecords stays a documented stub (Story 2.7 recorded decision: the response usage path governs; no list endpoint)", () => {
  it("not_implemented ProviderError", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const adapter = createOpenRouterAdapter();
    await expect(
      adapter.getBillingRecords({ from: "2026-01-01", to: "2026-01-02" }, OPENROUTER_KEY),
    ).rejects.toMatchObject({ code: "not_implemented" });
  });
});
