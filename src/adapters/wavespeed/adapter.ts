/**
 * WaveSpeedAI adapter (Stories 1.3 + 2.1) — implements ProviderPort.
 * `getBalance` is the key-test primitive (GET /api/v3/balance, Bearer); Story
 * 2.1 adds the image-generation P0 surface: submit (POST /api/v3/{model}),
 * poll (GET /api/v3/predictions/{id}/result), cancel (POST
 * /api/v3/predictions/delete) and billings search (POST
 * /api/v3/billings/search — Story 2.7's reconciliation source).
 *
 * WaveSpeed answers HTTP 200 with an in-body envelope `code` on many paths —
 * always parse the envelope first. Contract fixtures: fixtures/wavespeed/*.json
 * (synthetic, sanitized). Unknown-provider responses are classified only —
 * bounded message or none, never a raw body.
 */
import { isModerationProviderMessage, isTimeoutLikeError, providerError } from "../../core/errors";
import { microsFromUsd } from "../../core/shared/micro-usd";
import type {
  BalanceReport,
  BillingRecord,
  GenerationRequest,
  ProviderPollResult,
  ProviderPort,
  ProviderStatus,
} from "../../ports/provider.port";

const CATALOG_ID = "wavespeed";
const API_BASE = "https://api.wavespeed.ai/api/v3";
const BALANCE_URL = `${API_BASE}/balance`;
const BILLINGS_PAGE_SIZE = 100;
const BILLINGS_MAX_PAGES = 10;

/** WaveSpeed /balance envelope. */
type WaveSpeedBalanceResponse = {
  code?: number;
  message?: string;
  data?: {
    balance?: number;
    currency?: string;
  };
};

/** WaveSpeed v3 envelope shared by submit/poll/cancel/billings. */
type WaveSpeedEnvelope<T> = {
  code?: number;
  message?: string;
  data?: T;
};

/**
 * Closed status mapping (spec 2.1): WaveSpeed's prediction statuses onto the
 * DB state machine. `timeout` maps to `failed` — the job is lost after money
 * may have been spent; the billed flag/reconciliation carries the money truth,
 * not the status word.
 */
const PREDICTION_STATUS: Record<string, ProviderStatus> = {
  created: "queued",
  processing: "running",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  timeout: "failed",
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
    // WaveSpeed never reports an uncapped key nor usage counters — the closed
    // DTO (Story 6.1) is stated explicitly.
    unlimited: false,
    usage: null,
  };
}

function headers(key: string): HeadersInit {
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

/** Envelope-first classification shared by submit/poll/cancel/billings (and
 *  the Story 2.2 catalog fetch): timeout-like fetch rejections → timeout,
 *  402 (HTTP or in-body) → insufficient_balance (retryable false),
 *  moderation-marker messages on non-5xx responses → content_refused
 *  (retryable false) — a 5xx is always a retryable provider_error, never a
 *  refusal verdict. */
export async function fetchEnvelope<T>(url: string, init: RequestInit): Promise<WaveSpeedEnvelope<T>> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    if (isTimeoutLikeError(error)) {
      throw providerError({ code: "timeout", provider: CATALOG_ID });
    }
    throw providerError({ code: "network_error", provider: CATALOG_ID });
  }

  let body: WaveSpeedEnvelope<T> | null = null;
  try {
    body = (await response.json()) as WaveSpeedEnvelope<T>;
  } catch {
    body = null;
  }

  if (response.status === 401 || response.status === 403) {
    throw providerError({ code: "key_invalid", provider: CATALOG_ID });
  }
  if (response.status === 402) {
    throw providerError({ code: "insufficient_balance", provider: CATALOG_ID, retryable: false, providerMessage: body?.message });
  }
  if (body?.code !== undefined && body.code !== 0 && body.code !== 200) {
    if (body.code === 401 || body.code === 403) {
      throw providerError({ code: "key_invalid", provider: CATALOG_ID, providerMessage: body.message });
    }
    if (body.code === 402) {
      throw providerError({ code: "insufficient_balance", provider: CATALOG_ID, retryable: false, providerMessage: body.message });
    }
    // Content-refusal classification over the BOUNDED message only — a marker
    // miss falls back to provider_error (never a guessed refusal). Server-
    // error codes (5xx) are always retryable provider problems, never a
    // refusal verdict.
    if (body.code < 500 && isModerationProviderMessage(body.message)) {
      throw providerError({
        code: "content_refused",
        provider: CATALOG_ID,
        retryable: false,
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
    // A 5xx is a server problem — always retryable provider_error, never a
    // refusal verdict (marker words in a 5xx body must not flip it).
    if (response.status < 500 && isModerationProviderMessage(body?.message)) {
      throw providerError({
        code: "content_refused",
        provider: CATALOG_ID,
        retryable: false,
        providerMessage: body?.message,
      });
    }
    throw providerError({
      code: "provider_error",
      provider: CATALOG_ID,
      retryable: true,
      providerMessage: body?.message,
    });
  }
  if (body === null) {
    // A success status with an unparseable body is a provider contract anomaly
    // — classified, never silently treated as an empty envelope (a billings
    // page parsed as {} would read as zero records: money silently unrecorded).
    throw providerError({
      code: "provider_error",
      provider: CATALOG_ID,
      retryable: true,
      providerMessage: "success response body could not be parsed",
    });
  }
  return body;
}

async function submit(request: GenerationRequest, key: string): Promise<string> {
  // Image P0: WaveSpeedAI serves image generation only — video is re-homed to
  // OpenRouter (AD-2), audio arrives with FR-15. The caller decides the
  // modality; this adapter never routes on id patterns.
  if (request.kind !== "image") {
    throw providerError({
      code: "not_implemented",
      provider: CATALOG_ID,
      providerMessage: "WaveSpeedAI serves image generation at P0",
    });
  }
  const modelPath = request.providerModelId
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const body = await fetchEnvelope<{ id?: unknown }>(`${API_BASE}/${modelPath}`, {
    method: "POST",
    headers: headers(key),
    body: JSON.stringify(request.params),
  });
  const taskId = body.data?.id;
  if (typeof taskId !== "string" || taskId === "") {
    throw providerError({
      code: "provider_error",
      provider: CATALOG_ID,
      retryable: true,
      providerMessage: "submit response carried no prediction id",
    });
  }
  return taskId;
}

async function poll(taskId: string, key: string): Promise<ProviderPollResult> {
  const body = await fetchEnvelope<{
    id?: string;
    status?: string;
    outputs?: unknown;
  }>(`${API_BASE}/predictions/${encodeURIComponent(taskId)}/result`, {
    method: "GET",
    headers: headers(key),
  });

  const providerStatus = body.data?.status;
  const status = typeof providerStatus === "string" ? PREDICTION_STATUS[providerStatus] : undefined;
  if (!status) {
    // A status outside the documented vocabulary is a provider contract
    // change — surface it classified instead of guessing a terminal state.
    throw providerError({
      code: "provider_error",
      provider: CATALOG_ID,
      retryable: true,
      providerMessage: `unknown prediction status: ${String(providerStatus)}`,
    });
  }

  // The /result payload carries NO cost field (pinned by the fixture contract
  // test) — usageCost stays null; Story 2.7 reconciles via billings search.
  const outputs = Array.isArray(body.data?.outputs)
    ? (body.data?.outputs as unknown[]).filter((output): output is string => typeof output === "string")
    : [];
  return {
    status,
    outputs: { outputs: outputs.map((url) => ({ kind: "image" as const, url })) },
    usageCost: null,
  };
}

async function cancel(taskId: string, key: string): Promise<void> {
  // No dedicated cancel endpoint exists — delete is the provider's documented
  // way to stop jobs, and it ignores unknown ids, making the call idempotent.
  await fetchEnvelope<unknown>(`${API_BASE}/predictions/delete`, {
    method: "POST",
    headers: headers(key),
    body: JSON.stringify({ ids: [taskId] }),
  });
}

async function getBillingRecords(range: { from: string; to: string }, key: string): Promise<BillingRecord[]> {
  const start = Date.parse(range.from);
  const end = Date.parse(range.to);
  if (Number.isNaN(start) || Number.isNaN(end)) {
    throw providerError({
      code: "provider_error",
      provider: CATALOG_ID,
      retryable: false,
      providerMessage: "billing range must be ISO datetimes",
    });
  }
  if (start > end) {
    // An inverted range would query nothing and silently return zero records
    // — surface the caller bug instead of reading it as an empty ledger.
    throw providerError({
      code: "provider_error",
      provider: CATALOG_ID,
      retryable: false,
      providerMessage: "billing range start must not be after end",
    });
  }

  const records: BillingRecord[] = [];
  // Plain range query: prediction_uuids omitted, `billing_type: "deduct"` —
  // charges only. Bounded pagination: at most 10 pages × 100 records.
  for (let page = 1; page <= BILLINGS_MAX_PAGES; page += 1) {
    const body = await fetchEnvelope<{
      items?: unknown;
      total?: number;
    }>(`${API_BASE}/billings/search`, {
      method: "POST",
      headers: headers(key),
      body: JSON.stringify({
        start_time: start,
        end_time: end,
        billing_type: "deduct",
        page,
        page_size: BILLINGS_PAGE_SIZE,
      }),
    });

    const items = Array.isArray(body.data?.items) ? (body.data?.items as unknown[]) : [];
    for (const item of items) {
      const record = item as {
        prediction?: { uuid?: unknown };
        created_at?: unknown;
        price?: unknown;
      };
      const taskId = record.prediction?.uuid;
      const recordedAt = record.created_at;
      if (typeof taskId !== "string" || taskId === "" || typeof recordedAt !== "string") {
        // A billing row without its prediction identity cannot be reconciled —
        // surface the anomaly rather than silently dropping a charge.
        throw providerError({
          code: "provider_error",
          provider: CATALOG_ID,
          retryable: false,
          providerMessage: "billing record missing prediction uuid or created_at",
        });
      }
      const price = typeof record.price === "number" ? record.price : null;
      records.push({
        taskId,
        recordedAt,
        rawCostUsd: price,
        // Non-finite/negative prices keep the raw value but convert to null —
        // microsFromUsd throws on both, and a bad price must never stop the
        // well-formed charges around it from reconciling.
        costMicroUsd: price !== null && Number.isFinite(price) && price >= 0 ? microsFromUsd(price) : null,
      });
    }

    const total = typeof body.data?.total === "number" ? body.data.total : null;
    if (items.length < BILLINGS_PAGE_SIZE || (total !== null && records.length >= total)) {
      break;
    }
  }
  return records;
}

export function createWaveSpeedAdapter(): ProviderPort {
  return {
    id: CATALOG_ID,
    getBalance,
    submit,
    poll,
    cancel,
    getBillingRecords,
  };
}
