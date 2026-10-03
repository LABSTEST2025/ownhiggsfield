/**
 * OpenRouter adapter (Story 1.3) — implements ProviderPort; only `getBalance`
 * is live (the key-test primitive: GET /api/v1/key, Bearer). Contract
 * fixtures: fixtures/openrouter/*.json (synthetic, sanitized — no key
 * material, no raw response bodies propagated).
 */
import { notImplemented, providerError } from "../../core/errors";
import { microsFromUsd } from "../../core/shared/micro-usd";
import type {
  BalanceReport,
  BillingRecord,
  GenerationRequest,
  ProviderOutputs,
  ProviderPort,
  ProviderStatus,
} from "../../ports/provider.port";

const CATALOG_ID = "openrouter";
const KEY_TEST_URL = "https://openrouter.ai/api/v1/key";

type OpenRouterKeyResponse = {
  data?: {
    label?: string;
    limit?: number | null;
    usage?: number | null;
    disabled?: boolean;
  };
};

async function getBalance(key: string): Promise<BalanceReport> {
  let response: Response;
  try {
    response = await fetch(KEY_TEST_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${key}` },
      // No body, no other headers: nothing of the request ever logs the key.
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw providerError({ code: "network_error", provider: CATALOG_ID });
  }

  if (response.status === 401 || response.status === 403) {
    // Classified only — the raw body never propagates.
    throw providerError({ code: "key_invalid", provider: CATALOG_ID });
  }
  if (!response.ok) {
    throw providerError({ code: "provider_error", provider: CATALOG_ID, retryable: true });
  }

  let body: OpenRouterKeyResponse;
  try {
    body = (await response.json()) as OpenRouterKeyResponse;
  } catch {
    throw providerError({ code: "provider_error", provider: CATALOG_ID, retryable: true });
  }

  // A disabled key answers 200 but must not be treated as connected
  // (disabled_reason only comes with disabled: true — never propagated).
  if (body.data?.disabled === true) {
    throw providerError({ code: "key_invalid", provider: CATALOG_ID });
  }

  const limit = body.data?.limit ?? null;
  const usage = body.data?.usage ?? 0;
  // Remaining credit: null limit means an uncapped key — no balance to show.
  const remaining = limit === null ? null : Math.max(limit - usage, 0);
  return {
    balanceMicroUsd: remaining === null ? null : microsFromUsd(remaining),
  };
}

function stub(operation: string): never {
  throw notImplemented(CATALOG_ID, operation);
}

export function createOpenRouterAdapter(): ProviderPort {
  return {
    id: CATALOG_ID,
    getBalance,
    submit(_request: GenerationRequest, _key: string): never {
      stub("submit");
    },
    async poll(_taskId: string, _key: string): Promise<{ status: ProviderStatus; outputs: ProviderOutputs }> {
      stub("poll");
    },
    async cancel(_taskId: string, _key: string): Promise<void> {
      stub("cancel");
    },
    async getBillingRecords(_range: { from: string; to: string }, _key: string): Promise<BillingRecord[]> {
      stub("getBillingRecords");
    },
  };
}
