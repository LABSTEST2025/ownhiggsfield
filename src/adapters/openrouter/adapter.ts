/**
 * OpenRouter adapter (Stories 1.3 + 2.1) — implements ProviderPort.
 * `getBalance` is the key-test primitive (GET /api/v1/key, Bearer). Story 2.1
 * adds the generation surface the caller routes by `kind`: image (POST
 * /api/v1/images, synchronous — outputs ride to `poll` through a bounded
 * in-process handoff), video (POST /api/v1/videos → GET /api/v1/videos/{id}),
 * cancel (DELETE /api/v1/videos/{id}, best-effort) and the BYOK cost capture
 * (GET /api/v1/generation?id=). `getBillingRecords` stays a documented
 * not_implemented stub — the billing-records path is decided in Story 2.7.
 *
 * Contract fixtures: fixtures/openrouter/*.json (synthetic, sanitized). Raw
 * response bodies never propagate — bounded `providerMessage` at most.
 */
import {
  boundProviderMessage,
  isModerationProviderMessage,
  isTimeoutLikeError,
  notImplemented,
  providerError,
} from "../../core/errors";
import { microsFromUsd } from "../../core/shared/micro-usd";
import type { MicroUsdInt } from "../../core/shared/micro-usd";
import type {
  BalanceReport,
  BillingRecord,
  GenerationReference,
  GenerationRequest,
  ProviderPollResult,
  ProviderPort,
  ProviderStatus,
  UsageCostReport,
} from "../../ports/provider.port";

const CATALOG_ID = "openrouter";
const API_BASE = "https://openrouter.ai/api/v1";
const KEY_TEST_URL = `${API_BASE}/key`;

/** OpenRouter error envelope: { error: { message, code } }. */
type OpenRouterErrorBody = {
  error?: { message?: unknown };
};

type OpenRouterKeyResponse = {
  data?: {
    label?: string;
    limit?: number | null;
    usage?: number | null;
    /** Story 6.1 (live-verified 2026-10-05): remaining credit AS-IS; null = unlimited. */
    limit_remaining?: number | null;
    usage_daily?: number | null;
    usage_weekly?: number | null;
    usage_monthly?: number | null;
    disabled?: boolean;
  };
};

/**
 * One OpenRouter usage figure → micro-USD, converted exactly once (AD-2).
 * Absent, non-finite or negative → null — a counter is never fabricated
 * (never 0 when the provider response lacks it) and a bad figure never
 * throws past the money path.
 */
function counterFromUsd(value: unknown): MicroUsdInt | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return microsFromUsd(value);
}

/** POST /api/v1/images (synchronous) — pinned by fixtures/openrouter/images-200.json. */
type OpenRouterImagesResponse = {
  id?: unknown;
  data?: { b64_json?: unknown; media_type?: unknown }[];
  usage?: { cost?: unknown };
};

/** POST /api/v1/videos (202) — pinned by fixtures/openrouter/videos-submit-202.json. */
type OpenRouterVideosSubmitResponse = {
  id?: unknown;
  status?: unknown;
  polling_url?: unknown;
};

/** GET /api/v1/videos/{id} — pinned by fixtures/openrouter/videos-poll-*.json. */
type OpenRouterVideosPollResponse = {
  status?: unknown;
  unsigned_urls?: unknown;
  usage?: { cost?: unknown };
};

/** GET /api/v1/generation?id= — pinned by fixtures/openrouter/generation-200.json. */
type OpenRouterGenerationResponse = {
  is_byok?: unknown;
  total_cost?: unknown;
  upstream_inference_cost?: unknown;
};

/**
 * Closed status mapping (spec 2.1): OpenRouter video statuses onto the DB
 * state machine. `expired` maps to `failed` — the job is lost after money may
 * have been spent; the billed flag/reconciliation carries the money truth.
 */
const VIDEO_STATUS: Record<string, ProviderStatus> = {
  pending: "queued",
  in_progress: "running",
  completed: "completed",
  failed: "failed",
  cancelled: "cancelled",
  expired: "failed",
};

/**
 * Shared OpenRouter classification idiom (this module + the LLM chat module):
 * fetch throw → timeout-like rejection → timeout, else network_error;
 * 401/403 → key_invalid; 402 (insufficient credits) → insufficient_balance
 * (retryable false — a money-state error, not a key problem); other non-OK
 * → provider_error (retryable), or content_refused when the bounded message
 * matches the core moderation markers.
 */
/** Default network timeout — balance reads, model syncs, polls. */
const FETCH_TIMEOUT_MS = 10_000;
/** POST /api/v1/images is SYNCHRONOUS — generation completes inside the POST
 *  (measured live 2026-10-04: >10 s with gemini image models, so the default
 *  10 s budget classified a healthy submit as `timeout`). Still far under the
 *  generation queue's 40 min job expiry. */
const IMAGE_SUBMIT_TIMEOUT_MS = 120_000;
/** POST /api/v1/videos — dedicated submit budget (spec 5.3): the submit is
 *  asynchronous (202 with a polling_url; measured live 2026-10-05: ~2.8 s on
 *  google/veo-3.1-fast, but slower video models / provider queues must not
 *  classify a healthy submit as `timeout`). Mirrors the image reasoning —
 *  120 s with margin, still strictly under the generation queue's 40 min
 *  pg-boss job expiry (expireInSeconds: 2400). */
const VIDEO_SUBMIT_TIMEOUT_MS = 120_000;

/**
 * Reference wire form (spec 5.5, live-verified shape): `data:<contentType>;
 * base64,<b64>` — new tiny helper, adapter-side (the worker already parses
 * the reverse direction in `downloadOutput` over the data:-URL idiom).
 */
function dataUrl(bytes: Uint8Array, contentType: string): string {
  return `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`;
}

/** One `{type:"image_url", image_url:{url}}` entry (spec 5.5 wire sketch). */
interface ImageUrlWireEntry {
  type: "image_url";
  image_url: { url: string };
}

/**
 * Closed slot → wire mapping (spec 5.5 Design Notes): on /images EVERY
 * attached reference rides `input_references` — one
 * `{type:"image_url", image_url:{url}}` entry per reference, in the
 * request's reference order (the worker resolves slots in REFERENCE_SLOTS
 * order). No reference → no key (the schema seam adds nothing).
 */
function imageReferenceWire(references: readonly GenerationReference[]): ImageUrlWireEntry[] {
  return references.map((reference) => ({
    type: "image_url" as const,
    image_url: { url: dataUrl(reference.bytes, reference.contentType) },
  }));
}

/**
 * Closed slot → wire mapping on /videos (spec 5.5 Design Notes):
 * depart → first_frame, fin → last_frame — TOP-LEVEL frame keys, each
 * carrying one `{type:"image_url", image_url:{url}}`; only SUPPLIED keys
 * are added. Personnage/Style never map to video frames (they are
 * reference-typed, not frames) — a vary carrying them onto a video model is
 * rejected at core launch validation, so an unmapped slot can never reach
 * this compose (defensive: silently filtered, never sent under a shape the
 * provider has not verified).
 */
function videoFrameWire(references: readonly GenerationReference[]): Partial<Record<"first_frame" | "last_frame", ImageUrlWireEntry>> {
  const frame = (slot: "depart" | "fin"): ImageUrlWireEntry | undefined => {
    const reference = references.find((r) => r.slot === slot);
    return reference
      ? { type: "image_url", image_url: { url: dataUrl(reference.bytes, reference.contentType) } }
      : undefined;
  };
  const firstFrame = frame("depart");
  const lastFrame = frame("fin");
  return {
    ...(firstFrame ? { first_frame: firstFrame } : {}),
    ...(lastFrame ? { last_frame: lastFrame } : {}),
  };
}

/**
 * Closed numeric-typed wire map (spec 5.3, live-contract-arbitrated): the
 * schema seam stringifies select values (parameters.ts `stringOptions` —
 * Story 5.2 `deferred` assigns coercion to this transport compose), while the
 * recorded wire type of `duration` is numeric (the videos-models fixture
 * pins [5, 8]; the live check measured [4, 6, 8] on google/veo-3.1-fast,
 * 2026-10-05). Non-string or
 * non-numeric values pass through verbatim; extended only when the live
 * contract shows another numeric-typed surface param.
 */
const NUMERIC_VIDEO_PARAMS = new Set(["duration"]);
function coerceNumericParams(params: GenerationRequest["params"]): Record<string, unknown> {
  const coerced: Record<string, unknown> = { ...params };
  for (const key of NUMERIC_VIDEO_PARAMS) {
    const value = coerced[key];
    if (typeof value === "string") {
      const numeric = Number(value);
      // Wire values are positive integers (4/6/8 measured live). An empty or
      // non-integer numeric-looking string (Number("") === 0, "4.5") must NOT
      // coerce — it stays verbatim and fails visibly at the provider instead
      // of silently degrading the value.
      if (Number.isInteger(numeric) && numeric > 0) coerced[key] = numeric;
    }
  }
  return coerced;
}

export async function openRouterFetch(
  url: string,
  init: RequestInit,
  timeoutMs: number = FETCH_TIMEOUT_MS,
): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (isTimeoutLikeError(error)) {
      throw providerError({ code: "timeout", provider: CATALOG_ID });
    }
    throw providerError({ code: "network_error", provider: CATALOG_ID });
  }
}

/**
 * Classify a non-OK response. The bounded error message is extracted only when
 * the response is actually an error, so success bodies stay unread for the
 * caller's own parse.
 */
export async function assertOpenRouterOk(response: Response): Promise<void> {
  if (response.ok) return;
  let providerMessage: string | null = null;
  try {
    const body = (await response.json()) as OpenRouterErrorBody;
    providerMessage = boundProviderMessage(
      typeof body.error?.message === "string" ? body.error.message : null,
    );
  } catch {
    providerMessage = null;
  }
  if (response.status === 401 || response.status === 403) {
    throw providerError({ code: "key_invalid", provider: CATALOG_ID, providerMessage });
  }
  if (response.status === 402) {
    throw providerError({ code: "insufficient_balance", provider: CATALOG_ID, retryable: false, providerMessage });
  }
  // Content-refusal classification over the BOUNDED message only — a marker
  // miss falls back to provider_error (never a guessed refusal). A 5xx is a
  // server problem — always retryable provider_error, never a refusal verdict.
  if (response.status < 500 && isModerationProviderMessage(providerMessage)) {
    throw providerError({ code: "content_refused", provider: CATALOG_ID, retryable: false, providerMessage });
  }
  throw providerError({ code: "provider_error", provider: CATALOG_ID, retryable: true, providerMessage });
}

/** Parse a JSON body, classified — a malformed success envelope is a provider
 *  failure; a moderation refusal conveyed in a non-JSON body is classified
 *  over the BOUNDED raw text (never propagated past the bounded field). */
export async function openRouterJson<T>(response: Response): Promise<T> {
  let raw: string | null = null;
  try {
    raw = await response.text();
    return JSON.parse(raw) as T;
  } catch {
    const bounded = raw === null ? null : boundProviderMessage(raw);
    if (isModerationProviderMessage(bounded)) {
      throw providerError({ code: "content_refused", provider: CATALOG_ID, retryable: false, providerMessage: bounded });
    }
    throw providerError({ code: "provider_error", provider: CATALOG_ID, retryable: true });
  }
}

/**
 * USD float → UsageCostReport, converted exactly once (AD-2). Non-finite or
 * negative provider costs yield null — a bad figure must never throw past the
 * money path; the raw absence is reported instead. Exported: the LLM chat
 * module shares the same money-conversion idiom (single-sourced).
 */
export function usageFromCost(cost: unknown, isByok: boolean | null = null): UsageCostReport | null {
  if (typeof cost !== "number" || !Number.isFinite(cost) || cost < 0) return null;
  return { costMicroUsd: microsFromUsd(cost), rawCostUsd: cost, isByok };
}

/**
 * Bounded in-process handoff for OpenRouter's synchronous image API (spec 2.1
 * Design Notes): `POST /api/v1/images` completes inside `submit`; `submit`
 * stores outputs + usage here and `poll` (called by the worker in the same
 * handler invocation) reads them. Holds no key material, no state crosses
 * processes. Bounded at 128 entries, oldest evicted. On a crash between
 * submit and poll the row is swept to `failed` with cost reconciled via
 * GET /api/v1/generation?id= (real cost recoverable — money never silently
 * unrecorded, AD-4).
 */
const IMAGE_HANDOFF_MAX_ENTRIES = 128;
const SYNTHETIC_IMAGE_PREFIX = "orimg-";
const imageHandoff = new Map<string, { outputs: ProviderPollResult["outputs"]; usageCost: UsageCostReport | null }>();

function storeImageHandoff(
  taskId: string,
  value: { outputs: ProviderPollResult["outputs"]; usageCost: UsageCostReport | null },
): void {
  while (imageHandoff.size >= IMAGE_HANDOFF_MAX_ENTRIES) {
    const oldest = imageHandoff.keys().next().value;
    if (oldest === undefined) break;
    imageHandoff.delete(oldest);
  }
  imageHandoff.set(taskId, value);
}

async function getBalance(key: string): Promise<BalanceReport> {
  const response = await openRouterFetch(KEY_TEST_URL, {
    method: "GET",
    headers: { Authorization: `Bearer ${key}` },
    // No body, no other headers: nothing of the request ever logs the key.
  });

  if (response.status === 401 || response.status === 403) {
    // Classified only — the raw body never propagates.
    throw providerError({ code: "key_invalid", provider: CATALOG_ID });
  }
  if (!response.ok) {
    throw providerError({ code: "provider_error", provider: CATALOG_ID, retryable: true });
  }

  const body = await openRouterJson<OpenRouterKeyResponse>(response);

  // A disabled key answers 200 but must not be treated as connected
  // (disabled_reason only comes with disabled: true — never propagated).
  if (body.data?.disabled === true) {
    throw providerError({ code: "key_invalid", provider: CATALOG_ID });
  }

  // Story 6.1 — `limit_remaining` is read AS-IS (live contract 2026-10-05):
  // the retired `limit − usage` computation collapsed an uncapped key (null
  // limit) into "no balance exposed". null → UNLIMITED (a distinct money
  // state); a finite non-negative figure is the remaining credit converted
  // exactly once; absent/not-finite/negative → not-exposed upstream.
  const limitRemaining = body.data?.limit_remaining;
  const remaining =
    typeof limitRemaining === "number" && Number.isFinite(limitRemaining) && limitRemaining >= 0
      ? microsFromUsd(limitRemaining)
      : null;
  return {
    balanceMicroUsd: remaining,
    unlimited: limitRemaining === null,
    usage: {
      allTime: counterFromUsd(body.data?.usage),
      daily: counterFromUsd(body.data?.usage_daily),
      weekly: counterFromUsd(body.data?.usage_weekly),
      monthly: counterFromUsd(body.data?.usage_monthly),
    },
  };
}

/**
 * Best-effort generation-endpoint lookup: captures `is_byok` + cost metadata
 * for a provider generation id. Returns null on 404/any non-OK/network — the
 * caller falls back to the response usage (isByok: null). Best-effort by
 * design: metadata must never turn a terminal sweep into a retry loop.
 */
async function fetchGenerationMetadata(
  generationId: string,
  key: string,
): Promise<UsageCostReport | null> {
  try {
    const response = await openRouterFetch(
      `${API_BASE}/generation?id=${encodeURIComponent(generationId)}`,
      { method: "GET", headers: { Authorization: `Bearer ${key}` } },
    );
    if (!response.ok) return null;
    const body = await openRouterJson<OpenRouterGenerationResponse>(response);
    const isByok =
      typeof body.is_byok === "boolean" ? body.is_byok : null;
    return usageFromCost(body.total_cost, isByok);
  } catch {
    return null;
  }
}

async function submitImage(request: GenerationRequest, key: string): Promise<string> {
  // Composed ONCE (the data-URL base64 walk must not run twice per reference).
  const inputReferences = imageReferenceWire(request.references ?? []);
  const response = await openRouterFetch(
    `${API_BASE}/images`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      // The /images contract needs model + prompt at transport level — composed
      // here from the request fields (never caller-baked into params; verified
      // live 2026-10-04: a params-only body fails OpenRouter's Zod validation
      // with `path: ["model"]`). Story 5.5: attached references ride
      // `input_references` (image_url entries, request order — live-verified
      // shape) — only the supplied key; no reference → the body stays
      // byte-identical to the no-reference compose.
      body: JSON.stringify({
        ...request.params,
        model: request.providerModelId,
        prompt: request.prompt,
        ...(inputReferences.length ? { input_references: inputReferences } : {}),
      }),
    },
    IMAGE_SUBMIT_TIMEOUT_MS,
  );
  await assertOpenRouterOk(response);
  const body = await openRouterJson<OpenRouterImagesResponse>(response);

  const outputs = (Array.isArray(body.data) ? body.data : [])
    .filter(
      (item): item is { b64_json: string; media_type?: unknown } =>
        typeof item?.b64_json === "string" && item.b64_json !== "",
    )
    .map((item) => ({
      kind: "image" as const,
      url: `data:${typeof item.media_type === "string" && item.media_type !== "" ? item.media_type : "image/png"};base64,${item.b64_json}`,
    }));
  const usageCost = usageFromCost(body.usage?.cost, null);

  const providerId = typeof body.id === "string" && body.id !== "" ? body.id : null;
  const taskId = providerId ?? `${SYNTHETIC_IMAGE_PREFIX}${crypto.randomUUID()}`;

  // One follow-up when the response carries a provider generation id: capture
  // is_byok/total_cost (the BYOK verification artifact, fixture generation-200).
  // 404/not found → fall back to the response usage, isByok: null.
  let finalUsage = usageCost;
  if (providerId !== null) {
    const metadata = await fetchGenerationMetadata(providerId, key);
    if (metadata !== null) finalUsage = metadata;
  }

  storeImageHandoff(taskId, { outputs: { outputs }, usageCost: finalUsage });
  return taskId;
}

async function submitVideo(request: GenerationRequest, key: string): Promise<string> {
  const response = await openRouterFetch(
    `${API_BASE}/videos`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      // The /videos contract needs model + prompt at transport level — composed
      // like submitImage from the request fields (never caller-baked into
      // params; a params key named model/prompt must never clobber them;
      // verified live 2026-10-05: the composed body answers 202 with
      // {id, polling_url, status: "pending"}). Numeric-typed surface params
      // are coerced back to the wire type at this same seam (closed map).
      // Story 5.5: video frame images ride ONLY the supplied keys — depart →
      // first_frame, fin → last_frame (image_url entries — 202-accepted live
      // 2026-10-05; provider consumption unproven: the /videos endpoint
      // tolerates the keys without validating them, see the learnings doc).
      // No frame → the body stays byte-identical to the no-frame compose.
      // Personnage/Style never map to frames (rejected core-side
      // at validation — the closed slot-to-frame map is image-typed slots
      // only).
      body: JSON.stringify({
        ...coerceNumericParams(request.params),
        model: request.providerModelId,
        prompt: request.prompt,
        ...videoFrameWire(request.references ?? []),
      }),
    },
    VIDEO_SUBMIT_TIMEOUT_MS,
  );
  await assertOpenRouterOk(response);
  const body = await openRouterJson<OpenRouterVideosSubmitResponse>(response);
  const taskId = typeof body.id === "string" ? body.id : null;
  if (taskId === null || taskId === "") {
    throw providerError({
      code: "provider_error",
      provider: CATALOG_ID,
      retryable: true,
      providerMessage: "videos submit response carried no id",
    });
  }
  return taskId;
}

async function submit(request: GenerationRequest, key: string): Promise<string> {
  // The caller (Story 2.5 worker over the catalog modality) decides the
  // modality; this adapter never infers it from providerModelId patterns.
  switch (request.kind) {
    case "image":
      return submitImage(request, key);
    case "video":
      return submitVideo(request, key);
    case "audio":
      // Audio is FR-15 (P1) — no connector yet.
      throw providerError({
        code: "not_implemented",
        provider: CATALOG_ID,
        providerMessage: "audio generation arrives with FR-15",
      });
  }
}

async function pollVideo(taskId: string, key: string): Promise<ProviderPollResult> {
  const response = await openRouterFetch(`${API_BASE}/videos/${encodeURIComponent(taskId)}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${key}` },
  });
  if (response.status === 404) {
    // Unknown to /videos — a crashed image generation id (not in the in-process
    // handoff) reconciles its cost through the generation endpoint instead.
    const usageCost = await fetchGenerationMetadata(taskId, key);
    return { status: "failed", outputs: { outputs: [] }, usageCost };
  }
  await assertOpenRouterOk(response);
  const body = await openRouterJson<OpenRouterVideosPollResponse>(response);

  const providerStatus = typeof body.status === "string" ? body.status : undefined;
  const status = providerStatus === undefined ? undefined : VIDEO_STATUS[providerStatus];
  if (!status) {
    // A status outside the documented vocabulary is a provider contract
    // change — surface it classified instead of guessing a terminal state.
    throw providerError({
      code: "provider_error",
      provider: CATALOG_ID,
      retryable: true,
      providerMessage: `unknown video status: ${String(providerStatus)}`,
    });
  }
  const outputs = (Array.isArray(body.unsigned_urls) ? body.unsigned_urls : [])
    .filter((url): url is string => typeof url === "string" && url !== "")
    .map((url) => ({ kind: "video" as const, url, requiresKeyAuth: true as const }));
  return {
    status,
    outputs: { outputs },
    usageCost: usageFromCost(body.usage?.cost, null),
  };
}

async function poll(taskId: string, key: string): Promise<ProviderPollResult> {
  const handoff = imageHandoff.get(taskId);
  if (handoff) {
    // Synchronous image result handed over from submit (same handler invocation).
    return { status: "completed", outputs: handoff.outputs, usageCost: handoff.usageCost };
  }
  if (taskId.startsWith(SYNTHETIC_IMAGE_PREFIX)) {
    // Synthetic id lost with the process (crash between submit and poll) — no
    // provider id exists to reconcile against; Story 2.5 sweeps the row to
    // failed with cost_source: estimated.
    return { status: "failed", outputs: { outputs: [] }, usageCost: null };
  }
  return pollVideo(taskId, key);
}

async function cancel(taskId: string, key: string): Promise<void> {
  // ASSUMPTION (spec 2.1, not doc-confirmed): DELETE /api/v1/videos/{id} stops
  // a video job. 404/405 mean "cancel unsupported / already gone" — best-effort
  // no-op success; the provider's state surfaces at the next poll. Synchronous
  // image jobs have nothing to cancel and fall through the same 404 path.
  const response = await openRouterFetch(`${API_BASE}/videos/${encodeURIComponent(taskId)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${key}` },
  });
  if (response.status === 404 || response.status === 405) return;
  await assertOpenRouterOk(response);
}

async function getBillingRecords(_range: { from: string; to: string }, _key: string): Promise<BillingRecord[]> {
  // Recorded decision (Story 2.7): OpenRouter exposes NO per-generation
  // billing-list endpoint — the response usage path (usage.cost / GET
  // /api/v1/generation, is_byok captured) governs the money truth. Pending
  // rows resolve cost_source: estimated on the first reconciliation leg
  // (not_implemented catch). Throws the core notImplemented ProviderError.
  throw notImplemented(CATALOG_ID, "getBillingRecords");
}

export function createOpenRouterAdapter(): ProviderPort {
  return {
    id: CATALOG_ID,
    getBalance,
    submit,
    poll,
    cancel,
    getBillingRecords,
  };
}
