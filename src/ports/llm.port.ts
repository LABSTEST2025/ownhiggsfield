/**
 * LlmPort — the server-side prompt-improvement contract (FR-5, Story 2.1).
 * DTOs are pinned here as the single definition, mirroring provider.port.ts
 * (AD-2 style): chat semantics stay out of ProviderPort, and core consumes
 * the port through the per-process LLM registry (src/core/llm/registry.ts),
 * never an adapter directly. Only OpenRouter implements it today
 * (src/adapters/openrouter/chat.ts, non-streaming chat completions).
 */
import type { UsageCostReport } from "./provider.port";

/** One chat message; roles are the closed set the provider accepts. */
export interface LlmMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Neutral chat-completion request; `params` carries optional provider knobs. */
export interface LlmRequest {
  model: string;
  messages: LlmMessage[];
  params?: Record<string, unknown>;
}

/** Extracted completion text + the provider's real-cost report when present. */
export interface LlmResponse {
  text: string;
  usageCost: UsageCostReport | null;
}

export interface LlmPort {
  /** Catalog id ("openrouter") — must match the provider catalog. */
  readonly id: string;

  /**
   * One non-streaming completion. Errors are classified ProviderErrors (the
   * shared adapter idiom); raw provider response bodies never propagate —
   * bounded `providerMessage` at most.
   */
  complete(request: LlmRequest, key: string): Promise<LlmResponse>;
}
