/**
 * WaveSpeedAI adapter (Story 1.3) — implements ProviderPort; only `getBalance`
 * is live (the key-test primitive: GET /api/v3/balance, Bearer — verified in
 * planning). Contract fixtures: fixtures/wavespeed/*.json (synthetic,
 * sanitized). Unknown-provider responses are classified only — bounded
 * message or none, never a raw body.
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

const CATALOG_ID = "wavespeed";
const BALANCE_URL = "https://api.wavespeed.ai/api/v3/balance";

type WaveSpeedBalanceResponse = {
  /** WaveSpeed v3 envelope code (0/200 = ok per API version) — informational. */
  code?: number;
  message?: string;
  data?: {
    balance?: number;
    currency?: string;
  };
};

async function getBalance(key: string): Promise<BalanceReport> {
  let response: Response;
  try {
    response = await fetch(BALANCE_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw providerError({ code: "network_error", provider: CATALOG_ID });
  }

  // WaveSpeed may answer 200 with an in-body envelope code — parse first.
  let body: WaveSpeedBalanceResponse | null = null;
  try {
    body = (await response.json()) as WaveSpeedBalanceResponse;
  } catch {
    body = null;
  }

  if (response.status === 401 || response.status === 403) {
    throw providerError({ code: "key_invalid", provider: CATALOG_ID });
  }
  // Non-OK in-body envelope code on an HTTP 200: 401/403 are key problems,
  // any other non-OK code is a provider-side failure (retryable).
  if (body?.code !== undefined && body.code !== 0 && body.code !== 200) {
    if (body.code === 401 || body.code === 403) {
      throw providerError({
        code: "key_invalid",
        provider: CATALOG_ID,
        providerMessage: body.message,
      });
    }
    throw providerError({
      code: "provider_error",
      provider: CATALOG_ID,
      retryable: true,
      providerMessage: body.message,
    });
  }
  if (!response.ok) {
    throw providerError({
      code: "provider_error",
      provider: CATALOG_ID,
      retryable: true,
      providerMessage: body?.message,
    });
  }

  const balance = typeof body?.data?.balance === "number" ? body.data.balance : null;
  return {
    // A negative balance (overdraft-style response) must not reach
    // microsFromUsd — it throws on negatives. The key itself is valid.
    balanceMicroUsd: balance === null || balance < 0 ? null : microsFromUsd(balance),
  };
}

function stub(operation: string): never {
  throw notImplemented(CATALOG_ID, operation);
}

export function createWaveSpeedAdapter(): ProviderPort {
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
