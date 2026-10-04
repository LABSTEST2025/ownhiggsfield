/**
 * OpenRouter LLM adapter (Story 2.1) — implements LlmPort for the
 * prompt-improvement path (FR-5): POST /api/v1/chat/completions (non-streaming),
 * `choices[0].message.content` → text, `usage.cost` → usageCost. Lives in the
 * same adapter package as the ProviderPort implementation and shares its
 * classification/error idiom (fetch → network_error, 401/403 → key_invalid,
 * 402 → insufficient_balance, other non-OK → provider_error). Registered into the
 * LLM registry by the first consumer's composition root (Story 2.4).
 */
import { providerError } from "../../core/errors";
import type { LlmPort, LlmRequest, LlmResponse } from "../../ports/llm.port";

import { assertOpenRouterOk, openRouterFetch, openRouterJson, usageFromCost } from "./adapter";

const CATALOG_ID = "openrouter";
const CHAT_COMPLETIONS_URL = "https://openrouter.ai/api/v1/chat/completions";

/** POST /api/v1/chat/completions — pinned by fixtures/openrouter/chat-completions-200.json. */
type OpenRouterChatResponse = {
  choices?: { message?: { content?: unknown } }[];
  usage?: { cost?: unknown };
};

async function complete(request: LlmRequest, key: string): Promise<LlmResponse> {
  const response = await openRouterFetch(CHAT_COMPLETIONS_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      // params spread first: a params key must never clobber model/messages.
      ...(request.params ?? {}),
      model: request.model,
      messages: request.messages,
    }),
  });
  await assertOpenRouterOk(response);
  const body = await openRouterJson<OpenRouterChatResponse>(response);

  const content = body.choices?.[0]?.message?.content;
  if (typeof content !== "string") {
    // A 200 without message content is a provider contract anomaly — surface
    // it classified instead of returning an empty prompt improvement.
    throw providerError({
      code: "provider_error",
      provider: CATALOG_ID,
      retryable: true,
      providerMessage: "chat completion carried no message content",
    });
  }
  return { text: content, usageCost: usageFromCost(body.usage?.cost) };}

export function createOpenRouterLlmAdapter(): LlmPort {
  return {
    id: CATALOG_ID,
    complete,
  };
}
