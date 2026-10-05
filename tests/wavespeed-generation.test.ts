/**
 * Story 2.1 — WaveSpeedAI generation contract tests (AD-2/AD-6): submit/poll/
 * cancel/getBillingRecords pinned against the synthetic fixtures in
 * fixtures/wavespeed/*.json. Pins the closed status-vocabulary mapping, the
 * envelope-first classification, micros conversion exactly once, the bounded
 * billings pagination, and the "the /result payload carries NO cost field"
 * contract (AD-6/F1 — Story 2.7's reconciliation depends on it).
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
const WAVESPEED_KEY = "ws" + "x".repeat(30);

const afterFetches: (() => void)[] = [];
function stubFetch(status: number, body: string) {
  const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(body, { status }));
  vi.stubGlobal("fetch", fetchMock);
  afterFetches.push(() => {
    vi.unstubAllGlobals();
  });
  return fetchMock;
}

afterEach(() => {
  while (afterFetches.length) afterFetches.pop()!();
});

function imageRequest(): GenerationRequest {
  return {
    kind: "image",
    providerModelId: "wavespeed-ai/z-image/turbo",
    prompt: "un chat (fixture)",
    params: { prompt: "un chat (fixture)" },
  };
}

describe("wavespeed adapter — submit", () => {
  it("200 envelope → data.id as taskId, params as JSON body, Bearer key", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const fetchMock = stubFetch(200, await fixture(join("wavespeed", "prediction-submit-200.json")));
    const adapter = createWaveSpeedAdapter();
    const taskId = await adapter.submit(imageRequest(), WAVESPEED_KEY);
    expect(taskId).toBe("fixture-prediction-uuid");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.wavespeed.ai/api/v3/wavespeed-ai/z-image/turbo");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ prompt: "un chat (fixture)" }));
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${WAVESPEED_KEY}` });
  });

  it("non-image kind → not_implemented (WaveSpeed serves image at P0; caller decides modality)", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const adapter = createWaveSpeedAdapter();
    await expect(
      adapter.submit({ ...imageRequest(), kind: "video" }, WAVESPEED_KEY),
    ).rejects.toMatchObject({ code: "not_implemented" });
  });

  it("HTTP 401 and in-body 401 envelope code → key_invalid", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const adapter = createWaveSpeedAdapter();
    stubFetch(401, JSON.stringify({ code: 401, message: "bad key (fixture)" }));
    await expect(adapter.submit(imageRequest(), WAVESPEED_KEY)).rejects.toMatchObject({ code: "key_invalid" });
    stubFetch(200, JSON.stringify({ code: 401, message: "bad key (fixture)" }));
    await expect(adapter.submit(imageRequest(), WAVESPEED_KEY)).rejects.toMatchObject({ code: "key_invalid" });
  });

  it("non-OK envelope code → provider_error (retryable); network throw → network_error", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const adapter = createWaveSpeedAdapter();
    stubFetch(200, JSON.stringify({ code: 429, message: "Rate limited (fixture)" }));
    const error = (await adapter.submit(imageRequest(), WAVESPEED_KEY).catch((e) => e)) as ProviderError;
    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBe(true);
    // Bounded extraction only — never the raw body.
    expect(error.providerMessage).toBe("Rate limited (fixture)");

    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    afterFetches.push(() => vi.unstubAllGlobals());
    await expect(adapter.submit(imageRequest(), WAVESPEED_KEY)).rejects.toMatchObject({ code: "network_error" });
  });

  it("200 with an unparseable body → provider_error (retryable), never a silent empty envelope", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    stubFetch(200, "<html>");
    const adapter = createWaveSpeedAdapter();
    await expect(adapter.submit(imageRequest(), WAVESPEED_KEY)).rejects.toMatchObject({
      code: "provider_error",
      retryable: true,
    });
  });
});

describe("wavespeed adapter — poll (closed status vocabulary, AD-6/F1)", () => {
  it("completed fixture → completed, image-kind outputs, usageCost null, and the fixture has NO cost-shaped field", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const raw = await fixture(join("wavespeed", "prediction-result-completed.json"));
    // AD-6/F1: the /result payload carries no cost field — the fixture is the
    // pin; Story 2.7 reconciles WaveSpeed cost via billings search instead.
    expect(raw.toLowerCase()).not.toMatch(/cost|price|charge/);
    stubFetch(200, raw);
    const adapter = createWaveSpeedAdapter();
    const result = await adapter.poll("fixture-prediction-uuid", WAVESPEED_KEY);
    expect(result.status).toBe("completed");
    expect(result.outputs).toEqual({
      outputs: [{ kind: "image", url: "https://fixture.invalid/outputs/fixture-image-0.png" }],
    });
    expect(result.usageCost).toBeNull();
  });

  it.each([
    ["created", "queued"],
    ["processing", "running"],
    ["failed", "failed"],
    ["cancelled", "cancelled"],
    ["timeout", "failed"],
  ])("status %s → %s", async (providerStatus, expected) => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const fixtureName = join("wavespeed", `prediction-result-${providerStatus}.json`);
    const body = ["created", "timeout"].includes(providerStatus)
      ? JSON.stringify({ code: 200, message: "success", data: { id: "fixture-prediction-uuid", status: providerStatus, outputs: [] } })
      : await fixture(fixtureName);
    stubFetch(200, body);
    const adapter = createWaveSpeedAdapter();
    const result = await adapter.poll("fixture-prediction-uuid", WAVESPEED_KEY);
    expect(result.status).toBe(expected);
    expect(result.usageCost).toBeNull();
  });

  it("unknown status → provider_error (closed vocabulary, never a guessed terminal state)", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    stubFetch(200, JSON.stringify({ code: 200, message: "success", data: { id: "t", status: "deleted" } }));
    const adapter = createWaveSpeedAdapter();
    await expect(adapter.poll("fixture-prediction-uuid", WAVESPEED_KEY)).rejects.toMatchObject({
      code: "provider_error",
      retryable: true,
    });
  });
});

describe("wavespeed adapter — cancel", () => {
  it("POST predictions/delete with ids:[taskId]; provider ignores unknown ids → idempotent success", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const fetchMock = stubFetch(200, await fixture(join("wavespeed", "prediction-delete-200.json")));
    const adapter = createWaveSpeedAdapter();
    await expect(adapter.cancel("fixture-prediction-uuid", WAVESPEED_KEY)).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.wavespeed.ai/api/v3/predictions/delete");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ ids: ["fixture-prediction-uuid"] }));
    // Idempotent: the same call again still resolves (provider ignores unknown ids).
    stubFetch(200, await fixture(join("wavespeed", "prediction-delete-200.json")));
    await expect(adapter.cancel("unknown-id", WAVESPEED_KEY)).resolves.toBeUndefined();
  });

  it("errors classified per the shared mapping", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const adapter = createWaveSpeedAdapter();
    stubFetch(403, JSON.stringify({ code: 403, message: "forbidden (fixture)" }));
    await expect(adapter.cancel("t", WAVESPEED_KEY)).rejects.toMatchObject({ code: "key_invalid" });
    stubFetch(500, JSON.stringify({ code: 500, message: "boom (fixture)" }));
    await expect(adapter.cancel("t", WAVESPEED_KEY)).rejects.toMatchObject({ code: "provider_error", retryable: true });
  });
});

describe("wavespeed adapter — getBillingRecords (Story 2.7 reconciliation source)", () => {
  const RANGE = { from: "2026-10-01T00:00:00.000Z", to: "2026-10-02T00:00:00.000Z" };

  it("maps fixture items: taskId = prediction.uuid, recordedAt = created_at, micros converted once + raw price", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const fetchMock = stubFetch(200, await fixture(join("wavespeed", "billings-search-200.json")));
    const adapter = createWaveSpeedAdapter();
    const records = await adapter.getBillingRecords(RANGE, WAVESPEED_KEY);
    expect(records).toHaveLength(2);
    expect(records[0]).toEqual({
      taskId: "fixture-prediction-uuid-1",
      recordedAt: "2026-10-01T08:00:00.000Z",
      costMicroUsd: 21_500, // 0.0215 USD → 21 500 micro-USD (round half-even)
      rawCostUsd: 0.0215,
    });
    expect(records[1]).toEqual({
      taskId: "fixture-prediction-uuid-2",
      recordedAt: "2026-10-01T09:30:00.000Z",
      costMicroUsd: 7_500,
      rawCostUsd: 0.0075,
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.wavespeed.ai/api/v3/billings/search");
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    // epoch-ms range, charges only, plain range query (prediction_uuids omitted)
    expect(body).toEqual({
      start_time: Date.parse(RANGE.from),
      end_time: Date.parse(RANGE.to),
      billing_type: "deduct",
      page: 1,
      page_size: 100,
    });
  });

  it("negative price → costMicroUsd null with the raw value retained", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    stubFetch(200, JSON.stringify({
      code: 200,
      message: "success",
      data: {
        items: [{ prediction: { uuid: "u-neg" }, created_at: "2026-10-01T08:00:00.000Z", price: -1.5 }],
        total: 1,
      },
    }));
    const adapter = createWaveSpeedAdapter();
    const records = await adapter.getBillingRecords(RANGE, WAVESPEED_KEY);
    expect(records[0]?.costMicroUsd).toBeNull();
    expect(records[0]?.rawCostUsd).toBe(-1.5);
  });

  it("bounded pagination: at most 10 pages × 100 records", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const page = {
      code: 200,
      message: "success",
      data: {
        items: Array.from({ length: 100 }, (_, i) => ({
          prediction: { uuid: `fixture-billing-${i}` },
          created_at: "2026-10-01T08:00:00.000Z",
          price: 0.01,
        })),
        total: 2500,
      },
    };
    const fetchMock = stubFetch(200, JSON.stringify(page));
    const adapter = createWaveSpeedAdapter();
    const records = await adapter.getBillingRecords(RANGE, WAVESPEED_KEY);
    expect(records).toHaveLength(1000);
    expect(fetchMock).toHaveBeenCalledTimes(10);
    const pages = fetchMock.mock.calls.map((call) => (JSON.parse((call[1] as RequestInit).body as string) as { page: number }).page);
    expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("item missing its prediction identity → provider_error (a charge is never silently dropped)", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    stubFetch(200, JSON.stringify({
      code: 200,
      message: "success",
      data: { items: [{ created_at: "2026-10-01T08:00:00.000Z", price: 0.01 }], total: 1 },
    }));
    const adapter = createWaveSpeedAdapter();
    await expect(adapter.getBillingRecords(RANGE, WAVESPEED_KEY)).rejects.toMatchObject({
      code: "provider_error",
      retryable: false,
    });
  });

  it("inverted range (from after to) → provider_error (retryable false) instead of zero records", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const fetchMock = stubFetch(200, await fixture(join("wavespeed", "billings-search-200.json")));
    const adapter = createWaveSpeedAdapter();
    await expect(
      adapter.getBillingRecords({ from: RANGE.to, to: RANGE.from }, WAVESPEED_KEY),
    ).rejects.toMatchObject({ code: "provider_error", retryable: false });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("non-OK envelope → provider_error; invalid ISO range → provider_error", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const adapter = createWaveSpeedAdapter();
    stubFetch(500, JSON.stringify({ code: 500, message: "boom (fixture)" }));
    await expect(adapter.getBillingRecords(RANGE, WAVESPEED_KEY)).rejects.toMatchObject({ code: "provider_error" });
    await expect(adapter.getBillingRecords({ from: "not-a-date", to: RANGE.to }, WAVESPEED_KEY)).rejects.toMatchObject({
      code: "provider_error",
      retryable: false,
    });
  });
});

describe("wavespeed adapter — Story 2.7 classification additions", () => {
  it("moderation-marker message (in-body code) → content_refused with the AC copy; marker miss stays provider_error", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const adapter = createWaveSpeedAdapter();

    stubFetch(200, JSON.stringify({ code: 400, message: "prompt flagged by moderation (fixture)" }));
    const refused = (await adapter.submit(imageRequest(), WAVESPEED_KEY).catch((e) => e)) as ProviderError;
    expect(refused.code).toBe("content_refused");
    expect(refused.retryable).toBe(false);
    expect(refused.plainMessage).toBe("Le prompt a été refusé par le fournisseur (politique de contenu).");
    expect(refused.providerMessage).toBe("prompt flagged by moderation (fixture)");

    stubFetch(200, JSON.stringify({ code: 400, message: "something else (fixture)" }));
    await expect(adapter.submit(imageRequest(), WAVESPEED_KEY)).rejects.toMatchObject({
      code: "provider_error",
      retryable: true,
    });
  });

  it("timeout-like fetch rejection → timeout; other network failures stay network_error", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const adapter = createWaveSpeedAdapter();

    vi.stubGlobal("fetch", vi.fn(async () => {
      throw Object.assign(new Error("aborted due to timeout"), { name: "TimeoutError" });
    }));
    afterFetches.push(() => vi.unstubAllGlobals());
    await expect(adapter.submit(imageRequest(), WAVESPEED_KEY)).rejects.toMatchObject({ code: "timeout" });

    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    afterFetches.push(() => vi.unstubAllGlobals());
    await expect(adapter.submit(imageRequest(), WAVESPEED_KEY)).rejects.toMatchObject({ code: "network_error" });
  });

  it("402 (HTTP and in-body code) → insufficient_balance with the AC copy (retryable false)", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const adapter = createWaveSpeedAdapter();

    stubFetch(402, JSON.stringify({ code: 402, message: "Insufficient balance (fixture)" }));
    const http402 = (await adapter.submit(imageRequest(), WAVESPEED_KEY).catch((e) => e)) as ProviderError;
    expect(http402.code).toBe("insufficient_balance");
    expect(http402.retryable).toBe(false);
    expect(http402.plainMessage).toBe("Solde de la clé insuffisant chez le fournisseur.");

    stubFetch(200, JSON.stringify({ code: 402, message: "Insufficient balance (fixture)" }));
    await expect(adapter.submit(imageRequest(), WAVESPEED_KEY)).rejects.toMatchObject({
      code: "insufficient_balance",
      retryable: false,
    });
  });

  it("a 5xx body containing a moderation marker stays retryable provider_error (never a refusal verdict)", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const adapter = createWaveSpeedAdapter();

    stubFetch(500, JSON.stringify({ code: 500, message: "moderation service crashed (fixture)" }));
    await expect(adapter.submit(imageRequest(), WAVESPEED_KEY)).rejects.toMatchObject({
      code: "provider_error",
      retryable: true,
    });

    stubFetch(200, JSON.stringify({ code: 503, message: "moderation service unavailable (fixture)" }));
    await expect(adapter.submit(imageRequest(), WAVESPEED_KEY)).rejects.toMatchObject({
      code: "provider_error",
      retryable: true,
    });
  });

  it("getBillingRecords reconciliation behavior untouched (contract unchanged by Story 2.7)", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const fetchMock = stubFetch(200, await fixture(join("wavespeed", "billings-search-200.json")));
    const adapter = createWaveSpeedAdapter();
    const records = await adapter.getBillingRecords(
      { from: "2026-10-01T00:00:00.000Z", to: "2026-10-02T00:00:00.000Z" },
      WAVESPEED_KEY,
    );
    expect(records).toHaveLength(2);
    expect(records[0]?.taskId).toBe("fixture-prediction-uuid-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
