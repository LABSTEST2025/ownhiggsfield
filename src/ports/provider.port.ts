/**
 * ProviderPort — the one connector contract (AD-2). DTOs are pinned here as
 * the single definition; adapters in src/adapters/{wavespeed,openrouter}/
 * implement it, core consumes it through the per-process provider registry.
 *
 * Story 1.3 pinned the key-test primitive (`getBalance(key)`, the cheapest
 * authenticated provider call proving key validity). Story 2.1 finalizes the
 * v1 DTOs: `GenerationRequest` carries a closed modality `kind` (the caller —
 * the Story 2.5 worker over the catalog modality — decides image vs video
 * routing; adapters never infer it from id patterns), `poll` returns the
 * provider's cost report (`UsageCostReport`) so the worker persists real cost
 * without ever parsing raw provider bodies, and `BillingRecord` carries the
 * reconciliation fields. Estimation is deliberately NOT on the port
 * (core/cost, Story 2.3).
 */
import type { ProviderError } from "../core/errors";
import type { MicroUsdInt } from "../core/shared/micro-usd";

/**
 * Closed generation modality — one vocabulary for requests (routing) and
 * outputs (rendering). Adapters route on it; they never guess it from
 * `providerModelId` patterns.
 */
export type GenerationKind = "image" | "video" | "audio";

/**
 * One resolved reference the worker carries alongside the request (Story 5.5,
 * additive-optional): the storage-key has ALREADY been resolved into raw bytes
 * by the worker (which holds the storage port) — the adapter stays
 * storage-blind (hexagonal) and composes the provider wire form (`data:` URL
 * under `input_references` / the video frame keys) at submit time. Absent
 * when the launch carried no reference.
 */
export interface GenerationReference {
  /** Closed slot vocabulary id — the adapter maps slot → wire key (image:
   *  all slots ride `input_references` in REFERENCE_SLOTS order; video:
   *  depart → first_frame, fin → last_frame; Personnage/Style never map —
   *  core validation rejects a vary carrying them onto a video model). */
  slot: "depart" | "fin" | "personnage" | "style";
  /** The image content type as stored (always `image/*` — validated at launch). */
  contentType: string;
  /** Raw image bytes (the referenced generation's stored output). */
  bytes: Uint8Array;
}

/** Neutral generation request (AD-2): modality + provider model + open params. */
export interface GenerationRequest {
  /** Closed modality decided by the caller (Story 2.5 worker, catalog-driven). */
  kind: GenerationKind;
  /** Provider-side model path/id as synced by the catalog (Story 2.2). */
  providerModelId: string;
  /** The operator prompt — composed into the transport body by each adapter
   *  (adapters own their request shape; core never bakes provider keys). */
  prompt: string;
  /** Neutral parameter container — never validated here (adapter schemas are Story 2.2). */
  params: Record<string, unknown>;
  /**
   * Story 5.5 (additive, optional): references the launch attached, resolved
   * to bytes by the worker before `submit`. The adapters compose the wire
   * form; no reference ever rides `params` (the params schema stays
   * parameter-only).
   */
  references?: readonly GenerationReference[];
}

/** Closed provider status vocabulary, mapped onto the DB state machine (AD-2). */
export type ProviderStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface ProviderOutput {
  kind: GenerationKind;
  url: string;
  /**
   * Story 5.4 (additive, optional): set ONLY by the OpenRouter video poll —
   * its `unsigned_urls` are content-endpoint URLs whose download expects the
   * API key. The worker attaches `Authorization: Bearer <key>` (the key it
   * already polls with) ONLY for flagged outputs, so the worker stays
   * provider-blind (no host sniffing) and WaveSpeed/`data:` outputs fetch
   * byte-identically to before — no key ever reaches a foreign host.
   */
  requiresKeyAuth?: true;
}

export interface ProviderOutputs {
  outputs: ProviderOutput[];
}

/**
 * Rolling usage counters carried alongside a balance report (Story 6.1):
 * all-time spend plus the provider's rolling daily/weekly/monthly figures.
 * Each field is converted once at the adapter edge (microsFromUsd); a field
 * the provider response lacks is null — never fabricated as 0. Rendered in
 * the key panel ONLY (UX-DR23) — never on the pill, generation cards or the
 * Job strip.
 */
export interface UsageCounters {
  allTime: MicroUsdInt | null;
  daily: MicroUsdInt | null;
  weekly: MicroUsdInt | null;
  monthly: MicroUsdInt | null;
}

/** What a provider exposes about the connected key's money (AD-2). */
export interface BalanceReport {
  /** Remaining balance, or null when the provider does not expose one. */
  balanceMicroUsd: MicroUsdInt | null;
  /**
   * Story 6.1: true when the key has no credit cap (`limit_remaining: null`
   * on OpenRouter) — a REQUIRED, explicit flag so an absent field can never
   * silently re-collapse unlimited into "no balance exposed".
   */
  unlimited: boolean;
  /** Rolling usage counters; null when the provider reports none (WaveSpeed). */
  usage: UsageCounters | null;
}

/**
 * Real-cost report captured at the adapter edge (AD-6): the provider USD
 * float is converted to branded micro-USD exactly once (round half-even,
 * microsFromUsd) and the raw provider value is retained alongside so Story
 * 2.7 reconciliation compares without a second conversion. `isByok` is null
 * when the provider does not report it. The `billed` row flag is NEVER set
 * here — adapters classify hints only; response usage/reconciliation
 * (Stories 2.5/2.7) own the money truth.
 */
export interface UsageCostReport {
  costMicroUsd: MicroUsdInt;
  rawCostUsd: number;
  isByok: boolean | null;
}

/** What `poll` returns: closed status + outputs + optional real-cost report. */
export interface ProviderPollResult {
  status: ProviderStatus;
  outputs: ProviderOutputs;
  /** null when the provider carries no cost on this response (e.g. WaveSpeed /result). */
  usageCost: UsageCostReport | null;
}

/** Billing record DTO (AD-2): one provider charge, reconciled in Story 2.7. */
export interface BillingRecord {
  taskId: string;
  recordedAt: string;
  /** Converted once at the adapter edge; null when the price is absent/non-finite/negative. */
  costMicroUsd: MicroUsdInt | null;
  /** Raw provider price retained for reconciliation, even when conversion failed. */
  rawCostUsd: number | null;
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

  /**
   * Launch a generation: routes on `request.kind` (caller's decision), posts
   * the neutral params to the provider's generation endpoint and resolves to
   * the provider taskId that `poll`/`cancel` consume. Synchronous providers
   * (OpenRouter images) still resolve to a taskId — outputs ride through
   * `poll` (in-process handoff, see the adapter).
   */
  submit(request: GenerationRequest, key: string): Promise<string>;

  /**
   * Read one task's state: closed `ProviderStatus`, outputs as neutral
   * `{kind, url}`, and the provider's `UsageCostReport` when its response
   * carries a cost (null otherwise — never estimated here).
   */
  poll(taskId: string, key: string): Promise<ProviderPollResult>;

  /**
   * Best-effort stop. Providers that ignore unknown ids make this idempotent;
   * providers without a cancel endpoint surface their state at the next poll.
   */
  cancel(taskId: string, key: string): Promise<void>;

  /** Provider-side billing records for a range (ISO from/to) — Story 2.7's reconciliation source. */
  getBillingRecords(range: { from: string; to: string }, key: string): Promise<BillingRecord[]>;
}

export type { ProviderError };
