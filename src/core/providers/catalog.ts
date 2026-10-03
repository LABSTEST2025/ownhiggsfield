/**
 * Provider catalog (Story 1.3): one metadata constant set per provider —
 * key-creation URL, key prefix/length validation, capped-key recommendation.
 * One catalog, adapters implement the port; UI copy (French) lives beside the
 * facts it describes.
 *
 * WaveSpeedAI facts flagged by the spec: the key-creation page URL and the
 * balance endpoint were verified in planning; the URL itself was marked
 * UNVERIFIED at planning time (dashboard moved behind login) — keep the
 * documented value and re-check against provider docs before changing it.
 * Capped-key support is unknown for WaveSpeedAI → generic recommendation line.
 */
export const PROVIDER_IDS = ["openrouter", "wavespeed"] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export interface ProviderCatalogEntry {
  id: ProviderId;
  /** French display name. */
  label: string;
  /** Guided link opened when the operator adds a key (FR-1). */
  keyCreationUrl: string;
  /** Expected key prefix; null when the provider has no stable public prefix. */
  keyPrefix: string | null;
  /** Minimum accepted key length (validation happens before any write). */
  minKeyLength: number;
  cappedKey: {
    /** Whether the provider supports per-key spend/credit limits. */
    supported: boolean;
    /** French recommendation line shown in the Key panel. */
    recommendation: string;
  };
}

export const PROVIDER_CATALOG: Record<ProviderId, ProviderCatalogEntry> = {
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    // Documented fact: https://openrouter.ai/settings/keys
    keyCreationUrl: "https://openrouter.ai/settings/keys",
    keyPrefix: "sk-or-",
    minKeyLength: 20,
    cappedKey: {
      supported: true,
      recommendation:
        "Recommandation : créez une clé dédiée avec un plafond de crédit limité (OpenRouter permet de fixer une limite par clé sur la page de création).",
    },
  },
  wavespeed: {
    id: "wavespeed",
    label: "WaveSpeedAI",
    // UNVERIFIED at planning — dashboard URL; re-check before shipping changes.
    keyCreationUrl: "https://wavespeed.ai/dashboard/api-keys",
    keyPrefix: null,
    minKeyLength: 20,
    cappedKey: {
      supported: false,
      recommendation:
        "Si le fournisseur le permet, créez une clé dédiée avec une limite de dépenses pour limiter les risques.",
    },
  },
};

export function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(value);
}

export function getCatalogEntry(id: ProviderId): ProviderCatalogEntry {
  return PROVIDER_CATALOG[id];
}
