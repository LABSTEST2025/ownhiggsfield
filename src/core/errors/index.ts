/**
 * Provider error taxonomy (Story 1.3) — classification lives in core; adapters
 * only classify. Adapters must never propagate a raw provider response body:
 * `providerMessage` is a bounded message the adapter extracted (or null), and
 * the operator-facing copy is always this module's French plain-language table.
 */
export type ProviderErrorCode =
  | "key_invalid"
  | "provider_error"
  | "network_error"
  | "not_implemented";

/**
 * French plain-language translation (spec: translation lives in core).
 * Key errors and provider/job failures get distinct copy — the UI pairs each
 * code with its message and a distinct toast treatment (icon + label + colour).
 */
export const PLAIN_LANGUAGE_ERRORS: Record<ProviderErrorCode, string> = {
  key_invalid: "La clé a été refusée par le fournisseur.",
  provider_error: "Le fournisseur est momentanément indisponible.",
  network_error: "Connexion au fournisseur impossible. Réessayez dans un instant.",
  not_implemented: "Fonctionnalité disponible dans une prochaine version de Nova Studio.",
};

/** French copy shown when a row failed without a classified code (internal/job failure). */
export const INTERNAL_KEY_FAILURE_MESSAGE =
  "Une erreur est survenue pendant le test de la clé. Supprimez-la et réessayez.";

export interface ProviderErrorInput {
  code: ProviderErrorCode;
  /** Catalog id of the provider that produced the error (e.g. "openrouter"). */
  provider: string;
  /** Bounded message extracted by the adapter — never a raw response body. */
  providerMessage?: string | null;
  /** True when the provider reported that the (attempted) call was billed. */
  providerClaimsBilled?: boolean;
  /** True when the same call may succeed later (outage/network). */
  retryable?: boolean;
}

const PROVIDER_MESSAGE_MAX_LENGTH = 200;

/**
 * Bounds an extracted provider message. Adapters call this before storing or
 * logging anything provider-issued: a raw body must never reach `providerMessage`,
 * a log line, or a fixture.
 */
export function boundProviderMessage(message: string | null | undefined): string | null {
  if (message === null || message === undefined) return null;
  const trimmed = message.trim();
  if (trimmed === "") return null;
  return trimmed.length <= PROVIDER_MESSAGE_MAX_LENGTH
    ? trimmed
    : `${trimmed.slice(0, PROVIDER_MESSAGE_MAX_LENGTH)}…`;
}

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly provider: string;
  readonly providerMessage: string | null;
  readonly plainMessage: string;
  readonly providerClaimsBilled: boolean;
  readonly retryable: boolean;

  constructor(input: ProviderErrorInput) {
    super(PLAIN_LANGUAGE_ERRORS[input.code]);
    this.name = "ProviderError";
    this.code = input.code;
    this.provider = input.provider;
    this.providerMessage = boundProviderMessage(input.providerMessage);
    this.plainMessage = PLAIN_LANGUAGE_ERRORS[input.code];
    this.providerClaimsBilled = input.providerClaimsBilled ?? false;
    this.retryable = input.retryable ?? (input.code === "provider_error" || input.code === "network_error");
  }
}

/** Factory adapters use so every ProviderError carries the French plain message. */
export function providerError(input: ProviderErrorInput): ProviderError {
  return new ProviderError(input);
}

/**
 * A ProviderPort method that is not part of Story 1.3 (submit/poll/cancel/
 * getBillingRecords) throws this until Epic 2 implements it — adapters stub it,
 * the classification and French copy stay here.
 */
export function notImplemented(provider: string, operation: string): ProviderError {
  return providerError({
    code: "not_implemented",
    provider,
    providerMessage: `operation ${operation} arrives with Epic 2`,
  });
}
