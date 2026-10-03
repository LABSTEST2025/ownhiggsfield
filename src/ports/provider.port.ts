/**
 * ProviderPort — the one connector contract (AD-2). DTOs are pinned here as
 * the single definition; adapters in src/adapters/{wavespeed,openrouter}/
 * implement it, core consumes it through the per-process provider registry.
 *
 * Story 1.3 pins the key-test primitive: `getBalance(key)` is the cheapest
 * authenticated provider call that proves key validity. The balance VALUE is
 * discarded by the test path (never persisted, AD-10) and becomes a real
 * read path in Story 1.4. The remaining methods are part of the AD-2 shape;
 * Epic 2 implements them — for now adapters stub them with the core
 * `notImplemented` ProviderError.
 */
import type { ProviderError } from "../core/errors";
import type { MicroUsdInt } from "../core/shared/micro-usd";

/** Neutral generation request (AD-2); fields land with Epic 2 connectors. */
export interface GenerationRequest {
  providerModelId: string;
  params: Record<string, unknown>;
}

/** Closed provider status vocabulary, mapped onto the DB state machine (AD-2). */
export type ProviderStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface ProviderOutput {
  kind: "image" | "video" | "audio";
  url: string;
}

export interface ProviderOutputs {
  outputs: ProviderOutput[];
}

/** What a provider exposes about the connected key's money (AD-2). */
export interface BalanceReport {
  /** Remaining balance, or null when the provider does not expose one. */
  balanceMicroUsd: MicroUsdInt | null;
}

/** Billing record DTO (AD-2); Epic 2 fills the fields (real/estimated cost). */
export interface BillingRecord {
  taskId: string;
  recordedAt: string;
}

export interface ProviderPort {
  /** Catalog id ("wavespeed" | "openrouter") — must match the provider catalog. */
  readonly id: string;

  /**
   * Key-test primitive (Story 1.3): authenticated GET proving key validity.
   * 200 → valid; 401/403 → classified key_invalid; 5xx/network → classified
   * provider_error/network_error. Raw provider response bodies never leave
   * the adapter (bounded providerMessage at most).
   */
  getBalance(key: string): Promise<BalanceReport>;

  /** TODO(Epic 2) */
  submit(request: GenerationRequest, key: string): Promise<string>;

  /** TODO(Epic 2) */
  poll(taskId: string, key: string): Promise<{ status: ProviderStatus; outputs: ProviderOutputs }>;

  /** TODO(Epic 2) */
  cancel(taskId: string, key: string): Promise<void>;

  /** TODO(Epic 2) */
  getBillingRecords(range: { from: string; to: string }, key: string): Promise<BillingRecord[]>;
}

export type { ProviderError };
