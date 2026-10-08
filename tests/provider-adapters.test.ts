/**
 * Story 1.3 — provider adapter contract fixtures (AD-2): getBalance() classifies
 * 200/401/403/5xx/network per the fixtures in fixtures/ (synthetic, sanitized),
 * converts USD → branded MicroUsdInt exactly once (round half-even), and stubs
 * the non-key-test port methods with the core notImplemented ProviderError.
 * Raw response bodies never reach the error surface.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderError } from "../src/core/errors";
import { microsFromUsd, microsToUsd } from "../src/core/shared/micro-usd";
import type { LlmPort, LlmRequest, LlmResponse } from "../src/ports/llm.port";
import type {
  BalanceReport,
  BillingRecord,
  GenerationRequest,
  ProviderOutputs,
  ProviderPollResult,
  ProviderPort,
  ProviderStatus,
  UsageCostReport,
} from "../src/ports/provider.port";

function fixture(name: string): Promise<string> {
  return readFile(join(process.cwd(), "fixtures", name), "utf8");
}

// Key literals are concatenated so the source never matches the CI key-shaped
// grep; the runtime value is only exercised against the mock fetch.
const OPENROUTER_KEY = "sk-or-v1-" + "f".repeat(28);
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

describe("openrouter adapter (key-test primitive)", () => {
  it("200 with a capped key → the EXACT limit_remaining (7,50 $), never limit − usage (Story 6.1)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const body = await fixture(join("openrouter", "key-test-200.json"));
    const fetchMock = stubFetch(200, body);
    const adapter = createOpenRouterAdapter();
    const report = await adapter.getBalance(OPENROUTER_KEY);
    // limit_remaining 7.5 USD read AS-IS → 7,500,000 micro-USD (the fixture
    // keeps limit 10 / usage 2.5 — no recomputation may occur on the path).
    expect(report.balanceMicroUsd).toBe(7_500_000);
    expect(microsToUsd(report.balanceMicroUsd!)).toBe(7.5);
    expect(report.unlimited).toBe(false);
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({ Authorization: `Bearer ${OPENROUTER_KEY}` });
  });

  it("pins the DIRECT limit_remaining read: balance ≠ limit − usage when they disagree (Story 6.1)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    // limit − usage would give 7.5; limit_remaining is 9 — the read must
    // carry 9 (the retired computation is gone from the read path).
    stubFetch(200, JSON.stringify({ data: { label: "nova-fixture-key", limit: 10, usage: 2.5, limit_remaining: 9, disabled: false } }));
    const adapter = createOpenRouterAdapter();
    const report = await adapter.getBalance(OPENROUTER_KEY);
    expect(report.balanceMicroUsd).toBe(9_000_000);
    expect(report.unlimited).toBe(false);
  });

  it("200 with limit_remaining: null (uncapped) → unlimited: true, no balance value (new fixture)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(200, await fixture(join("openrouter", "key-balance-unlimited-200.json")));
    const adapter = createOpenRouterAdapter();
    const report = await adapter.getBalance(OPENROUTER_KEY);
    expect(report.balanceMicroUsd).toBe(null);
    expect(report.unlimited).toBe(true);
  });

  it("200 without limit_remaining (absent/not-finite/negative) → unlimited: false, null balance (not-exposed upstream)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(200, JSON.stringify({ data: { label: "nova-fixture-key", limit: 10, usage: 2.5, disabled: false } }));
    const adapter = createOpenRouterAdapter();
    const absent = await adapter.getBalance(OPENROUTER_KEY);
    expect(absent.balanceMicroUsd).toBe(null);
    expect(absent.unlimited).toBe(false);

    stubFetch(200, JSON.stringify({ data: { limit: 10, usage: 2.5, limit_remaining: -1 } }));
    const negative = await adapter.getBalance(OPENROUTER_KEY);
    expect(negative.balanceMicroUsd).toBe(null);
    expect(negative.unlimited).toBe(false);
  });

  it("200 with limit_remaining: 0 → the real zero value (never absence)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(200, JSON.stringify({ data: { label: "nova-fixture-key", limit_remaining: 0 } }));
    const adapter = createOpenRouterAdapter();
    const report = await adapter.getBalance(OPENROUTER_KEY);
    expect(report.balanceMicroUsd).toBe(0);
    expect(report.unlimited).toBe(false);
  });

  it("carries the usage counters converted exactly once; absent fields stay null (never 0)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(200, await fixture(join("openrouter", "key-test-200.json")));
    const adapter = createOpenRouterAdapter();
    const report = await adapter.getBalance(OPENROUTER_KEY);
    expect(report.usage).toEqual({
      allTime: 2_500_000,
      daily: 800_000,
      weekly: 1_900_000,
      monthly: 2_500_000,
    });

    stubFetch(200, JSON.stringify({ data: { label: "nova-fixture-key", limit_remaining: 7.5 } }));
    const bare = await adapter.getBalance(OPENROUTER_KEY);
    expect(bare.usage).toEqual({ allTime: null, daily: null, weekly: null, monthly: null });
  });

  it("401 → classified key_invalid with the French copy, no raw body", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(401, await fixture(join("openrouter", "key-test-401.json")));
    const adapter = createOpenRouterAdapter();
    await expect(adapter.getBalance(OPENROUTER_KEY)).rejects.toMatchObject({
      code: "key_invalid",
      plainMessage: "La clé a été révoquée.",
    });
  });

  it("5xx → provider_error (retryable), not a key problem (fixture)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(503, await fixture(join("openrouter", "key-test-503.json")));
    const adapter = createOpenRouterAdapter();
    const error = await adapter.getBalance(OPENROUTER_KEY).catch((e) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as ProviderError).code).toBe("provider_error");
    expect((error as ProviderError).retryable).toBe(true);
    expect(JSON.stringify(error)).not.toContain("Upstream unavailable");
  });

  it("200 with disabled: true → key_invalid (disabled key is not connected)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    stubFetch(200, JSON.stringify({ data: { label: "nova-fixture-key", limit: 10, usage: 1, disabled: true, disabled_reason: "user (fixture)" } }));
    const adapter = createOpenRouterAdapter();
    await expect(adapter.getBalance(OPENROUTER_KEY)).rejects.toMatchObject({ code: "key_invalid" });
  });

  it("network failure → network_error", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    afterFetches.push(() => vi.unstubAllGlobals());
    const adapter = createOpenRouterAdapter();
    await expect(adapter.getBalance(OPENROUTER_KEY)).rejects.toMatchObject({ code: "network_error" });
  });

  it("getBillingRecords stays a documented not_implemented stub (Story 2.7 recorded decision: the response usage path governs; no list endpoint)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const adapter: ProviderPort = createOpenRouterAdapter();
    await expect(
      adapter.getBillingRecords({ from: "2026-01-01", to: "2026-01-02" }, OPENROUTER_KEY),
    ).rejects.toMatchObject({ code: "not_implemented" });
  });

  it("satisfies the ProviderPort + LlmPort contracts with identical DTO instantiations (AD-2 type-level pin)", async () => {
    const { createOpenRouterAdapter } = await import("../src/adapters/openrouter/adapter");
    const { createOpenRouterLlmAdapter } = await import("../src/adapters/openrouter/chat");
    const port: ProviderPort = createOpenRouterAdapter();
    const llm: LlmPort = createOpenRouterLlmAdapter();
    expect(port.id).toBe("openrouter");
    expect(llm.id).toBe("openrouter");
    // Compile-time pins: the adapters satisfy the ports exactly as written.
    void (createOpenRouterAdapter() satisfies ProviderPort);
    void (createOpenRouterLlmAdapter() satisfies LlmPort);
    // Identical DTO instantiations from the single port definition.
    const request: GenerationRequest = { kind: "image", providerModelId: "openrouter/test-model", prompt: "un chat (fixture)", params: {} };
    const pollResult: ProviderPollResult = { status: "completed", outputs: { outputs: [] }, usageCost: null };
    const usage: UsageCostReport = { costMicroUsd: microsFromUsd(0.5), rawCostUsd: 0.5, isByok: null };
    const billing: BillingRecord = { taskId: "t", recordedAt: "2026-10-01", costMicroUsd: usage.costMicroUsd, rawCostUsd: 0.5 };
    const outputs: ProviderOutputs = { outputs: [] };
    const status: ProviderStatus = "completed";
    const llmRequest: LlmRequest = { model: "m", messages: [{ role: "user", content: "c" }] };
    const llmResponse: LlmResponse = { text: "t", usageCost: null };
    expect([request, pollResult, usage, billing, outputs, status, llmRequest, llmResponse]).toBeDefined();
    // Estimation is NOT on the port (AD-2) — runtime + compile-time pin.
    expect("estimateCost" in port).toBe(false);
    // @ts-expect-error — estimation is deliberately absent from ProviderPort (Story 2.3).
    void port.estimateCost;
  });
});

describe("wavespeed adapter (key-test primitive)", () => {
  it("200 envelope with a balance → valid, converted once to micro-USD, closed Story 6.1 fields", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    stubFetch(200, await fixture(join("wavespeed", "balance-200.json")));
    const adapter = createWaveSpeedAdapter();
    const report = await adapter.getBalance(WAVESPEED_KEY);
    // 42.5 USD → 42,500,000 micro-USD (round half-even)
    expect(report.balanceMicroUsd).toBe(42_500_000);
    // The closed DTO (Story 6.1) is stated explicitly — WaveSpeed exposes no
    // uncapped-key state and no usage counters (never fabricated).
    expect(report.unlimited).toBe(false);
    expect(report.usage).toBeNull();
  });

  it("200 without a balance value → valid, balance null", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    stubFetch(200, JSON.stringify({ code: 200, message: "OK", data: {} }));
    const adapter = createWaveSpeedAdapter();
    expect((await adapter.getBalance(WAVESPEED_KEY)).balanceMicroUsd).toBeNull();
  });

  it("401 status and in-body 401 envelope code → key_invalid", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const body = await fixture(join("wavespeed", "balance-401.json"));
    stubFetch(401, body);
    const adapter = createWaveSpeedAdapter();
    await expect(adapter.getBalance(WAVESPEED_KEY)).rejects.toMatchObject({ code: "key_invalid" });

    stubFetch(200, body);
    await expect(adapter.getBalance(WAVESPEED_KEY)).rejects.toMatchObject({ code: "key_invalid" });
  });

  it("5xx → provider_error with a bounded message, never the raw body (fixture)", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    stubFetch(500, await fixture(join("wavespeed", "balance-500.json")));
    const adapter = createWaveSpeedAdapter();
    const error = (await adapter.getBalance(WAVESPEED_KEY).catch((e) => e)) as ProviderError;
    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBe(true);
    expect(error.providerMessage).not.toBeNull();
    expect(error.providerMessage!.length).toBeLessThanOrEqual(201);
  });

  it("200 with a non-OK envelope code → provider_error (retryable)", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    stubFetch(200, JSON.stringify({ code: 429, message: "Rate limited (fixture)" }));
    const adapter = createWaveSpeedAdapter();
    const error = (await adapter.getBalance(WAVESPEED_KEY).catch((e) => e)) as ProviderError;
    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBe(true);
  });

  it("200 with a negative balance → valid, balance null (never reaches microsFromUsd)", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    stubFetch(200, JSON.stringify({ code: 200, message: "OK", data: { currency: "USD", balance: -1.5 } }));
    const adapter = createWaveSpeedAdapter();
    const report = await adapter.getBalance(WAVESPEED_KEY);
    expect(report.balanceMicroUsd).toBeNull();
  });

  it("satisfies the ProviderPort contract with identical DTO instantiations (AD-2 type-level pin)", async () => {
    const { createWaveSpeedAdapter } = await import("../src/adapters/wavespeed/adapter");
    const port: ProviderPort = createWaveSpeedAdapter();
    expect(port.id).toBe("wavespeed");
    // Compile-time pin: the adapter satisfies the port exactly as written.
    void (createWaveSpeedAdapter() satisfies ProviderPort);
    // Identical DTO instantiations from the single port definition.
    const request: GenerationRequest = { kind: "image", providerModelId: "wavespeed-ai/z-image/turbo", prompt: "un chat (fixture)", params: {} };
    const pollResult: ProviderPollResult = { status: "completed", outputs: { outputs: [] }, usageCost: null };
    const report: BalanceReport = { balanceMicroUsd: null, unlimited: false, usage: null };
    const billing: BillingRecord = { taskId: "t", recordedAt: "2026-10-01", costMicroUsd: null, rawCostUsd: null };
    expect([request, pollResult, report, billing]).toBeDefined();
  });
});

describe("microsFromUsd (round half-even, AD-2)", () => {
  it("converts once at the adapter edge", () => {
    expect(microsFromUsd(7.5)).toBe(7_500_000);
    expect(microsFromUsd(0.0000005)).toBe(0); // exactly half → even neighbour (0)
    expect(microsFromUsd(0.0000015)).toBe(2); // exactly half → even neighbour (2)
    expect(() => microsFromUsd(-1)).toThrow(RangeError);
    expect(() => microsFromUsd(Number.NaN)).toThrow(RangeError);
  });
});

describe("provider modules (Story 2.2)", () => {
  it("pins the module shape: port + fetchCatalog + adapter-exported parameter schema (AD-10)", async () => {
    const { createOpenRouterModule } = await import("../src/adapters/openrouter/module");
    const { createWaveSpeedModule } = await import("../src/adapters/wavespeed/module");
    const openRouter = createOpenRouterModule();
    const waveSpeed = createWaveSpeedModule();
    // Compile-time pins: the module factories satisfy ProviderModule exactly.
    void (openRouter satisfies import("../src/core/providers/registry").ProviderModule);
    void (waveSpeed satisfies import("../src/core/providers/registry").ProviderModule);
    expect(openRouter.port.id).toBe("openrouter");
    expect(waveSpeed.port.id).toBe("wavespeed");
    expect(typeof openRouter.fetchCatalog).toBe("function");
    expect(typeof waveSpeed.fetchCatalog).toBe("function");
    // The schema authority is exported from the adapter (AD-10) — a closed
    // schema for the synced ids, never derived from catalog rows.
    expect(openRouter.getParameterSchema("openrouter/any-fixture")).not.toBeNull();
    expect(waveSpeed.getParameterSchema("wavespeed-ai/any-fixture")).not.toBeNull();
    // Story 5.2: every module also exports the surface interpreter —
    // OpenRouter interprets its own surface SHAPE, WaveSpeed has none.
    expect(typeof openRouter.schemaFromSurface).toBe("function");
    expect(typeof waveSpeed.schemaFromSurface).toBe("function");
  });

  it("Story 5.2 — WaveSpeed's surface mapping is ALWAYS null (its rows carry a null surface)", async () => {
    const { createWaveSpeedModule } = await import("../src/adapters/wavespeed/module");
    const waveSpeed = createWaveSpeedModule();
    expect(waveSpeed.schemaFromSurface(null)).toBeNull();
    expect(waveSpeed.schemaFromSurface(undefined)).toBeNull();
    expect(
      waveSpeed.schemaFromSurface({ supported_parameters: { n: { minimum: 1, maximum: 10 } } }),
    ).toBeNull();
  });

  it("Story 5.2 — OpenRouter's module interpreter maps a surface and returns null on an uninterpretable one", async () => {
    const { createOpenRouterModule } = await import("../src/adapters/openrouter/module");
    const openRouter = createOpenRouterModule();
    const schema = openRouter.schemaFromSurface({
      supported_parameters: {
        aspect_ratio: { type: "string", enum: ["1:1"], default: "1:1" },
        n: { type: "integer", minimum: 1, maximum: 10, default: 1 },
      },
    });
    expect(schema).not.toBeNull();
    expect(schema!.fields.map((field) => field.id)).toEqual(["aspect_ratio", "n"]);
    expect(openRouter.schemaFromSurface(null)).toBeNull();
    expect(openRouter.schemaFromSurface({ unrelated: true })).toBeNull();
  });
});
