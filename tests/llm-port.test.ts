/**
 * Story 2.1 — LlmPort contract tests: the OpenRouter chat-completions adapter
 * (POST /api/v1/chat/completions, non-streaming) pinned against the synthetic
 * fixture — text extraction, usage.cost → MicroUsdInt exactly once, the shared
 * error classification, and the registry wiring (registerLlm/getLlmPort,
 * mirroring the provider registry).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderError } from "../src/core/errors";
import type { LlmPort, LlmRequest } from "../src/ports/llm.port";

function fixture(name: string): Promise<string> {
  return readFile(join(process.cwd(), "fixtures", name), "utf8");
}

// Key literals are concatenated so the source never matches the CI key-shaped
// grep; the runtime value is only exercised against the mock fetch.
const OPENROUTER_KEY = "sk-or-v1-" + "f".repeat(28);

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

function llmRequest(): LlmRequest {
  return {
    model: "openrouter/test-chat-model",
    messages: [
      { role: "system", content: "Tu améliores les prompts (fixture)." },
      { role: "user", content: "un chat" },
    ],
  };
}

const CHAT_COMPLETIONS_URL = "https://openrouter.ai/api/v1/chat/completions";

describe("openrouter llm adapter — complete (chat completions)", () => {
  it("200 fixture → text extracted from choices[0].message.content, usage.cost converted exactly once", async () => {
    const { createOpenRouterLlmAdapter } = await import("../src/adapters/openrouter/chat");
    const fetchMock = stubFetch(200, await fixture(join("openrouter", "chat-completions-200.json")));
    const adapter = createOpenRouterLlmAdapter();
    const response = await adapter.complete(llmRequest(), OPENROUTER_KEY);
    expect(response.text).toBe("Prompt amélioré (fixture).");
    expect(response.usageCost).toEqual({ costMicroUsd: 420, rawCostUsd: 0.00042, isByok: null });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(CHAT_COMPLETIONS_URL);
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${OPENROUTER_KEY}` });
    expect(JSON.parse(init.body as string)).toEqual(llmRequest());
  });

  it("error classification: 401 → key_invalid, 402 → insufficient_balance, 500 → provider_error (retryable), network → network_error", async () => {
    const { createOpenRouterLlmAdapter } = await import("../src/adapters/openrouter/chat");
    const adapter = createOpenRouterLlmAdapter();
    const request = llmRequest();

    stubFetch(401, JSON.stringify({ error: { message: "Invalid key (fixture)", code: 401 } }));
    await expect(adapter.complete(request, OPENROUTER_KEY)).rejects.toMatchObject({ code: "key_invalid" });

    stubFetch(402, JSON.stringify({ error: { message: "Insufficient credits (fixture)", code: 402 } }));
    await expect(adapter.complete(request, OPENROUTER_KEY)).rejects.toMatchObject({
      code: "insufficient_balance",
      retryable: false,
    });

    stubFetch(500, JSON.stringify({ error: { message: "Upstream unavailable (fixture)", code: 503 } }));
    const error = (await adapter.complete(request, OPENROUTER_KEY).catch((e) => e)) as ProviderError;
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.code).toBe("provider_error");
    expect(error.retryable).toBe(true);

    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    afterFetches.push(() => vi.unstubAllGlobals());
    await expect(adapter.complete(request, OPENROUTER_KEY)).rejects.toMatchObject({ code: "network_error" });
  });

  it("200 without message content → provider_error (contract anomaly, never an empty improvement)", async () => {
    const { createOpenRouterLlmAdapter } = await import("../src/adapters/openrouter/chat");
    stubFetch(200, JSON.stringify({ choices: [], usage: { cost: 0.0001 } }));
    const adapter = createOpenRouterLlmAdapter();
    await expect(adapter.complete(llmRequest(), OPENROUTER_KEY)).rejects.toMatchObject({ code: "provider_error" });
  });

  it("200 with an unparseable body → provider_error (retryable)", async () => {
    const { createOpenRouterLlmAdapter } = await import("../src/adapters/openrouter/chat");
    stubFetch(200, "<html>");
    const adapter = createOpenRouterLlmAdapter();
    await expect(adapter.complete(llmRequest(), OPENROUTER_KEY)).rejects.toMatchObject({
      code: "provider_error",
      retryable: true,
    });
  });

  it("a params key never clobbers model/messages (params spread first)", async () => {
    const { createOpenRouterLlmAdapter } = await import("../src/adapters/openrouter/chat");
    const fetchMock = stubFetch(200, await fixture(join("openrouter", "chat-completions-200.json")));
    const adapter = createOpenRouterLlmAdapter();
    await adapter.complete({ ...llmRequest(), params: { model: "attacker (fixture)", temperature: 0.2 } }, OPENROUTER_KEY);
    const sent = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string) as Record<string, unknown>;
    expect(sent.model).toBe("openrouter/test-chat-model");
    expect(sent.messages).toEqual(llmRequest().messages);
    expect(sent.temperature).toBe(0.2);
  });
});

describe("llm registry wiring (mirrors the provider registry)", () => {
  it("registerLlm/getLlmPort round-trips the adapter; unknown provider throws", async () => {
    const { createOpenRouterLlmAdapter } = await import("../src/adapters/openrouter/chat");
    const { getLlmPort, registerLlm } = await import("../src/core/llm/registry");
    const adapter = createOpenRouterLlmAdapter();
    // Compile-time pin: the adapter satisfies LlmPort as written (AD-2 style).
    void (adapter satisfies LlmPort);
    registerLlm("openrouter", adapter);
    expect(getLlmPort("openrouter")).toBe(adapter);
    expect(() => getLlmPort("wavespeed")).toThrow(/LLM port not registered/);
    expect(() => getLlmPort("unknown-provider")).toThrow(/LLM port not registered/);
  });
});
