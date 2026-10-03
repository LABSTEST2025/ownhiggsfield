---
title: 'Story 2.1 — Connecteurs & contrat ProviderPort'
type: 'feature'
created: '2026-10-03'
status: 'done'
review_loop_iteration: 0
followup_review_recommended: true
context:
  - '_bmad-output/implementation-artifacts/epic-2-context.md'
warnings: ['oversized']
deferred:
  - summary: >-
      OpenRouter video-cancel ASSUMPTION: DELETE /api/v1/videos/{id} is not
      doc-confirmed; verify against provider docs/live semantics before Story
      2.6's user-facing Cancel button relies on it.
    evidence: |-
      Review pass 2026-10-03 (medium, unverified). The endpoint is pinned only by
      spec Design Notes and code comments; the adapter treats 404/405 as
      best-effort no-op. What would settle it: provider documentation or a
      sanitized live-API check confirming the cancel verb and response codes.
    location: >-
      src/adapters/openrouter/adapter.ts cancel()
    severity: medium (unverified)
  - summary: >-
      Billings-search stop-condition robustness: a provider cap below the
      requested page_size, or a total-absent range with exactly-full pages,
      could truncate billing records (undercounted spend) or issue one extra
      request.
    evidence: |-
      Review pass 2026-10-03 (maybe-false, medium if true, unverified). The break
      condition `items.length < page_size || records.length >= total` assumes a
      well-behaved paginator. What would settle it: provider evidence on page
      caps and a short-final-page / total-absent fixture.
    location: >-
      src/adapters/wavespeed/adapter.ts getBillingRecords
    severity: medium (unverified)
  - summary: >-
      Video poll transient 404 right after submit is treated as terminal failed
      (generation-endpoint fallback) — if OpenRouter indexes jobs late, a live
      job could be mis-marked failed while it completes and bills.
    evidence: |-
      Review pass 2026-10-03 (maybe-false, medium if true, unverified). Settles
      with provider semantics evidence on job availability after the 202.
    location: >-
      src/adapters/openrouter/adapter.ts pollVideo
    severity: medium (unverified)
  - summary: >-
      When the generation endpoint disagrees with the response usage.cost (e.g.
      total_cost 0), the generation metadata wins and could undercount spend;
      which source is authoritative is a provider-semantics question.
    evidence: |-
      Review pass 2026-10-03 (maybe-false, medium if true, unverified). Settles
      with the BYOK live-semantics re-check planned for Story 2.7 before
      reconciliation goes live.
    location: >-
      src/adapters/openrouter/adapter.ts submitImage
    severity: medium (unverified)
  - summary: >-
      OpenRouter image handoff eviction bound (128) untested, and Map.set on an
      existing key does not refresh eviction order.
    evidence: |-
      Review pass 2026-10-03 (low). Epic caps 10 concurrent jobs so the bound is
      unreachable today; the miss-on-evicted branch is already exercised via the
      crash path.
    location: >-
      src/adapters/openrouter/adapter.ts storeImageHandoff
    severity: low
  - summary: >-
      OpenRouter image handoff is only correct if Story 2.5's worker calls poll
      in the same process/invocation as submit — the constraint lives only in a
      comment; Story 2.5 planning must enforce it (and the crash sweep already
      assumes cost recovery via the generation endpoint for provider-id
      taskIds).
    evidence: |-
      Review pass 2026-10-03 (low). Recorded so Story 2.5 planning owns it.
    location: >-
      src/adapters/openrouter/adapter.ts imageHandoff; Design Notes
    severity: low
baseline_revision: '9f56eadec902fb8107a6207c80b7bf8349af42aa'
---

<intent-contract>

## Intent

**Problem:** WaveSpeedAI and OpenRouter adapters only implement the Story 1.3 key-test primitive (`getBalance`); generation (`submit`/`poll`/`cancel`) and billing-record retrieval throw `not_implemented`, so no generation can be launched and no real cost can be captured (FR-4, FR-5, FR-8, FR-9 unblockers). The `ProviderPort` v1 DTOs are also still partial skeletons (`GenerationRequest` params, `BillingRecord` without cost fields) and the LLM prompt-improvement path (`LlmPort`) does not exist at all.

**Approach:** Finalize the `ProviderPort` v1 DTOs in `src/ports/provider.port.ts` (single definition, AD-2), add a new versioned `LlmPort` in `src/ports/llm.port.ts`, implement the full port in both adapters (WaveSpeedAI image P0; OpenRouter image + video + chat completions), and pin everything with synthetic contract fixtures + type-level `satisfies ProviderPort` tests. No estimation on the port; no DB schema changes; no UI.

## Boundaries & Constraints

**Always:**
- Port DTOs are pinned in `src/ports/provider.port.ts` as the single definition; adapters and tests import types from there (AD-2).
- Adapters convert provider USD floats to branded `MicroUsdInt` exactly once via `microsFromUsd` (round half-even), retaining the raw provider value alongside (`rawCostUsd`).
- Adapters never propagate raw provider response bodies — classify, bounded `providerMessage` at most (existing `providerError`/`boundProviderMessage` idiom).
- All fixtures are synthetic/sanitized; key literals in tests are built by string concatenation (existing idiom) so the source never matches the CI key-shaped grep.
- WaveSpeedAI adapter scope at P0 is image generation (outputs kind `"image"`); video is served by OpenRouter.
- Usage-cost capture records `is_byok` (`boolean | null`) and the raw provider value; the `billed` row flag itself is NOT set here (set only by response usage/reconciliation in later stories — adapter classification is a hint only).
- The OpenRouter BYOK cost semantics are verified with a fixture (generation-endpoint response with `is_byok`/`total_cost`/`upstream_inference_cost`) before the cost path is relied on; the fixture and its contract test are the deliverable of that verification in this story.

**Never:**
- No `estimateCost` on `ProviderPort` (estimation is `core/cost` in Story 2.3).
- No `generations` table, no pg-boss enqueue, no worker changes, no UI changes (Stories 2.5/2.6).
- No live provider calls during implementation: endpoints are pinned from provider documentation and exercised only through fixtures (no recorded-from-live fixtures, ever).
- No hand-built parameter validation in adapters (adapter-exported parameter schemas are Story 2.2's work).
- No new lint/architecture-test exceptions beyond what a new core module composition needs.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| WaveSpeed submit ok | `GenerationRequest{providerModelId:"wavespeed-ai/z-image/turbo", params:{prompt}}`, valid key | `POST /api/v3/{providerModelId}` → envelope `data.id` returned as taskId | Envelope code 401/403 → `key_invalid`; other non-OK code/HTTP → `provider_error` (retryable); network → `network_error` |
| WaveSpeed poll statuses | taskId, key | `created→queued`, `processing→running`, `completed→completed` (+outputs as `{kind:"image",url}`), `failed→failed`, `cancelled→cancelled`, `timeout→failed` | Same classification as above; poll result carries `usageCost: null` (no cost field in result — asserted by fixture) |
| WaveSpeed cancel | taskId, key | `POST /api/v3/predictions/delete {ids:[taskId]}`; provider ignores unknown ids — idempotent success | Errors classified per the shared mapping |
| WaveSpeed billings | `range{from,to}` ISO + key | `POST /api/v3/billings/search` with `start_time`/`end_time` (epoch ms), `billing_type:"deduct"`, paginated (`page`/`page_size`, bounded pages) → `BillingRecord{taskId: prediction.uuid, recordedAt: created_at, costMicroUsd, rawCostUsd: price}` | Non-OK → `provider_error`; `price` non-finite/negative → `costMicroUsd: null` + raw retained |
| OpenRouter image submit | `GenerationRequest` image, key | `POST /api/v1/images` (synchronous): `data[].b64_json` → outputs as `data:` URLs; usage.cost captured; provider generation id (when present) used as taskId | 401/403 → `key_invalid`; 402 (insufficient credits, money state) → `provider_error` (non-retryable); other non-OK → `provider_error` (retryable) |
| OpenRouter image BYOK verification | fixture `generation-200` (`is_byok:true`, `total_cost`, `upstream_inference_cost`) | `GET /api/v1/generation?id={providerId}` response parsed once to capture `is_byok` + cost (fallback: response `usage.cost`, `isByok: null`); semantics recorded in Design Notes | 404/generation not found → fall back to response usage, `isByok: null` |
| OpenRouter video submit | `GenerationRequest` video, key | `POST /api/v1/videos` → `id` as taskId (202) | Same classification |
| OpenRouter video poll | taskId, key | `GET /api/v1/videos/{id}`: `pending→queued`, `in_progress→running`, `completed→completed` (+`unsigned_urls` as `{kind:"video",url}`, `usage.cost`), `failed→failed`, `cancelled→cancelled`, `expired→failed` | Same classification |
| OpenRouter video cancel | taskId, key | `DELETE /api/v1/videos/{id}` [ASSUMPTION — not doc-confirmed]; 404/405 treated as "cancel unsupported" → best-effort no-op success; provider state surfaces at next poll | Other errors classified |
| OpenRouter chat completion (LlmPort) | `LlmRequest{model, messages}`, key | `POST /api/v1/chat/completions` → `choices[0].message.content`, `usage.cost` captured | Same classification |
| OpenRouter getBillingRecords | range + key | Documented `not_implemented` stub (billing-records path decided in Story 2.7) | `not_implemented` ProviderError |

</intent-contract>

## Code Map

- `src/ports/provider.port.ts` -- EDIT. Already the versioned AD-2 skeleton: `GenerationRequest{providerModelId,params}` (gains a closed `kind: "image"|"video"|"audio"` modality field — the caller, not the adapter, decides image vs video), closed `ProviderStatus`, `ProviderOutput/ProviderOutputs`, `BalanceReport`, `BillingRecord{taskId,recordedAt}` (to extend), `ProviderPort{getBalance,submit,poll,cancel,getBillingRecords}` (shape fixed), `ProviderError` re-export. Extend, don't re-shape.
- `src/ports/llm.port.ts` -- NEW. `LlmPort` v1: `complete(request, key)`; DTOs pinned here (mirrors provider.port.ts style).
- `src/core/shared/micro-usd.ts` -- READ-ONLY reuse. `MicroUsdInt` branded type; `microsFromUsd(amount)` (adapter-edge float→micros, round half-even, throws on non-finite/negative); `microsToUsd`. Already implements exactly what this story needs — never duplicate.
- `src/core/errors/index.ts` -- READ-ONLY reuse. `ProviderErrorCode` (`key_invalid|provider_error|network_error|not_implemented`), `providerError()`, `boundProviderMessage()`, `notImplemented(provider, operation)`.
- `src/core/providers/registry.ts` -- READ (mirror pattern). Per-process `getProviderPort(provider)` used by worker handlers; add a sibling `src/core/llm/registry.ts` with `getLlmPort(provider)` the same way.
- `src/adapters/wavespeed/adapter.ts` -- EDIT. `createWaveSpeedAdapter(): ProviderPort`; `getBalance` live (WaveSpeed 200 envelope with in-body `code` parsed first); stubs for the rest via `notImplemented`. Keep the envelope-first parse + `AbortSignal.timeout(10_000)` idiom.
- `src/adapters/openrouter/adapter.ts` -- EDIT. `createOpenRouterAdapter(): ProviderPort`; `getBalance` live (GET /api/v1/key, `disabled:true`→key_invalid); stubs otherwise.
- `src/core/providers/catalog.ts` -- READ. `PROVIDER_IDS = ["openrouter","wavespeed"]`, `ProviderId`; adapter `id` must equal the catalog id.
- `src/adapters/persistence/schema.ts` -- READ-ONLY. `api_keys` (ciphertext + wrapped data key, status pending/active/failed); NO new tables in this story (no `generations` — Story 2.5).
- `src/worker/handlers.ts` -- READ-ONLY reference. Factory pattern (`createBalanceHandler(deps)`), handlers never throw, closed output vocabularies; decrypt/zeroize flow shows how adapters receive plaintext keys at call time. Not modified here.
- `tests/provider-adapters.test.ts` -- EDIT/extend. Fixture-loading idiom (`readFile(join(process.cwd(),"fixtures",…))`), `stubFetch(status, body)` via `vi.stubGlobal`, concatenated key literals (`"sk-or-v1-" + "f".repeat(28)`), afterEach unstub list.
- `tests/architecture.test.ts` -- READ-ONLY; run `npm run test:arch` — new core/llm + port files must satisfy existing boundary tests (no new exceptions expected).
- `fixtures/openrouter/*.json`, `fixtures/wavespeed/*.json` -- EXTEND. Existing: key-test-200/401/503, balance-200/401/500. Add synthetic generation/billing fixtures (see Tasks). `fixtures/README.md` rules are binding.
- `.github/workflows/ci.yml` -- READ-ONLY. Already greps the repo for key-shaped strings; keep fixtures synthetic and the concatenation idiom.
- `drizzle.config.ts`, `drizzle/` -- untouched; verification runs `npm run db:generate` expecting no drift (no schema change intended).
- `_bmad-output/implementation-artifacts/spec-1-4-…md` -- READ. Established Code Map/Design Notes conventions, closed output vocabularies as DTO model, `formatUsd` golden.

## Tasks & Acceptance

**Execution:**
- `src/ports/provider.port.ts` -- Finalize v1 DTOs: extend `GenerationRequest` with a closed `kind: "image" | "video" | "audio"` field (mirrors `ProviderOutput.kind`; the caller — Story 2.5 worker over the catalog modality — decides the target modality, adapters never infer it from id patterns); extend `BillingRecord` with `costMicroUsd: MicroUsdInt | null` + `rawCostUsd: number | null`; add `UsageCostReport { costMicroUsd: MicroUsdInt; rawCostUsd: number; isByok: boolean | null }` (USD float converted exactly once, raw retained, `isByok` null when unreported; `billed` stays row-only, never set here); extend the `poll` result to `{ status; outputs; usageCost: UsageCostReport | null }` (superset of the AD-2 minimum — needed so the worker persists real cost without parsing raw bodies). Update doc comments from "TODO(Epic 2)" to final v1 rationale. -- Port DTOs must be the single definition before adapters implement them.
- `src/ports/llm.port.ts` -- NEW: `LlmRequest { model: string; messages: { role: "system"|"user"|"assistant"; content: string }[]; params?: Record<string, unknown> }`, `LlmResponse { text: string; usageCost: UsageCostReport | null }`, `LlmPort { readonly id: string; complete(request: LlmRequest, key: string): Promise<LlmResponse> }`. -- Prompt-improvement home (FR-5) without wedging chat semantics into ProviderPort.
- `src/core/llm/registry.ts` -- NEW: `getLlmPort(provider)` per-process registry mirroring `src/core/providers/registry.ts`. -- Core consumes LlmPort through a registry, never directly (AD-1).
- `src/adapters/wavespeed/adapter.ts` -- Implement `submit` (POST `https://api.wavespeed.ai/api/v3/{providerModelId}`, params as JSON body, envelope parse first, `data.id` → taskId), `poll` (GET `/api/v3/predictions/{id}/result`, status mapping per matrix, `outputs` strings → `{kind:"image",url}`, `usageCost: null`), `cancel` (POST `/api/v3/predictions/delete`, `ids:[taskId]`, idempotent), `getBillingRecords` (POST `/api/v3/billings/search`, `start_time`/`end_time` epoch ms, `billing_type:"deduct"`, `prediction_uuids` omitted for a plain range query, bounded pagination ≤10 pages ×100). -- Image P0 scope; billings path is Story 2.7's reconciliation source.
- `src/adapters/openrouter/adapter.ts` -- Implement `submit` for images (POST `/api/v1/images`, sync response; b64 → `data:` URL outputs; provider generation id as taskId when present) + one follow-up `GET /api/v1/generation?id=` to capture `is_byok`/cost when an id exists (fallback: response `usage.cost`, `isByok:null`); `submit` for video (POST `/api/v1/videos` → `id`); `poll` (video: GET `/api/v1/videos/{id}` per matrix incl. `expired→failed`; image: in-process handoff of the sync result — see Design Notes — with generation-endpoint fallback for metadata); `cancel` (DELETE `/api/v1/videos/{id}` [ASSUMPTION], 404/405 → best-effort no-op success); `getBillingRecords` stays a documented `not_implemented` stub (Story 2.7). -- Video served by OpenRouter (AD-2); BYOK semantics verified with a fixture (AD-6).
- `src/adapters/openrouter/chat.ts` -- NEW (same package): `createOpenRouterLlmAdapter(): LlmPort` — POST `/api/v1/chat/completions` (non-streaming), `choices[0].message.content` → text, `usage.cost` → `usageCost`. Register it in `src/core/llm/registry.ts`. -- LLM path shares the adapter's classification/error idiom.
- `fixtures/wavespeed/…` -- NEW synthetic fixtures: `prediction-submit-200.json`, `prediction-result-{processing,completed,failed,cancelled}.json`, `prediction-delete-200.json`, `billings-search-200.json` (must include a `price` float → rawCostUsd + micros case). -- Contract tests pin request/response shapes (AD-2).
- `fixtures/openrouter/…` -- NEW synthetic fixtures: `images-200.json`, `videos-submit-202.json`, `videos-poll-{pending,completed,failed}.json`, `chat-completions-200.json`, `generation-200.json` (`is_byok: true`, `total_cost`, `upstream_inference_cost` non-zero). -- `generation-200` is the BYOK-semantics verification artifact (AD-6/F2).
- `fixtures/README.md` -- Append one line per new fixture family naming the endpoint it pins (e.g. "wavespeed/prediction-result-*.json — GET /api/v3/predictions/{id}/result"). -- Fixture→endpoint mapping is the recorded verification (same practice as Story 1.3 balance URLs).
- `tests/wavespeed-generation.test.ts` -- NEW: contract tests for submit/poll/cancel/getBillingRecords incl. status-vocabulary mapping, envelope classification, micros conversion once, and an assertion that the completed-result fixture contains NO cost-shaped field (`cost|price|charge` on the result object) — the WaveSpeed "/result carries no cost" contract (AD-6/F1). -- Story 2.7 reconciliation depends on this fixture work.
- `tests/openrouter-generation.test.ts` -- NEW: image submit (data-URL outputs, usage.cost→micros once), video submit/poll (status mapping, `unsigned_urls`, `expired→failed`), BYOK fixture assertions (`is_byok` parsed; `usage.cost` stored as provider-cost candidate), cancel best-effort, error classification. -- Pins the OpenRouter cost capture contract.
- `tests/llm-port.test.ts` -- NEW: chat-completions adapter contract test (text extraction, usage.cost, error classification, registry wiring). -- LlmPort needs its own fixture contract from day one.
- `tests/provider-adapters.test.ts` -- Extend the type-level pins: `createWaveSpeedAdapter() satisfies ProviderPort` / `createOpenRouterAdapter() satisfies ProviderPort` / `createOpenRouterLlmAdapter() satisfies LlmPort` with identical DTO instantiations (compile-time check), and remove/replace the "Epic-2 port methods are stubbed" test as the methods become live. -- The AD-2 type-level contract test.
- `src/core/errors/index.ts` -- Only if needed: extend `PLAIN_LANGUAGE_ERRORS` for any new code introduced by video statuses (prefer mapping `expired`→`failed` with existing copy; add a code only if translation demands it). -- Keep the taxonomy closed; avoid inventing codes.

**Acceptance Criteria:**
- Given the finalized port, when any adapter is type-checked, then it `satisfies ProviderPort` (and the OpenRouter LLM adapter `satisfies LlmPort`) with identical DTO instantiations, and `ProviderPort` exposes no estimation method.
- Given a `GenerationRequest`, when either adapter's `submit` routes to its generation endpoint, then the closed `kind` field decides image vs video routing — adapters never infer modality from `providerModelId` patterns.
- Given a synthetic completed WaveSpeed result fixture, when the adapter polls, then it maps `created/processing/completed/failed/cancelled/timeout` onto the closed `ProviderStatus` vocabulary, returns image-kind outputs, `usageCost: null`, and the fixture is asserted to contain no cost field.
- Given the synthetic OpenRouter fixtures, when the adapter runs image and video flows, then image outputs are data-URL strings with kind `"image"`, video outputs use `unsigned_urls` with kind `"video"`, `usage.cost` is converted to `MicroUsdInt` exactly once with the raw float retained, and `isByok` is captured from the generation-endpoint fixture (`is_byok: true`) or null.
- Given the chat-completions fixture, when the LLM adapter completes, then text is extracted from `choices[0].message.content`, `usage.cost` is captured as `UsageCostReport` (null when absent), a 200 without message content rejects classified, and `registerLlm`/`getLlmPort` round-trips the adapter.
- Given a `getBillingRecords` call against the WaveSpeed billings fixture, when items map, then each `BillingRecord` carries `taskId = prediction.uuid`, `recordedAt = created_at`, and both `costMicroUsd` and `rawCostUsd = price`.
- Given the fixture suite, when `npm run test`, `npm run test:arch`, `npm run lint`, and `npm run typecheck` run, then all pass with no new key-shaped strings (CI grep stays green), and `npm run db:generate` produces no drift.

## Spec Change Log

## Review Triage Log

### 2026-10-03 — Review pass
- verdicts: 36 findings — high 0, medium 9, low 22, false 1, maybe-false 4
- findings:
  - `[low]` `[patch]` Spec first-execution bullet duplicates the `UsageCostReport` definition sentence — copy-paste artifact; fixed by keeping one merged sentence.
  - `[low]` `[patch]` `epic-2-context.md` data-flow order line skips Story 2.4 while code comments name it the LlmPort registration owner — line amended to include 2.4.
  - `[low]` `[reject]` Five status transitions tested with inline bodies instead of fixture files — shapes are identical modulo the status string and the family fixtures pin them; harm negligible, fix adds five files for no observable gain.
  - `[low]` `[patch]` Spec Acceptance Criteria omit the LlmPort path entirely (chat adapter + registry) — one AC added covering text extraction, usage.cost capture and registry wiring.
  - `[low]` `[reject]` Matrix lacks rows for implemented behaviors (unknown status, orimg- crash path, poll 404 fallback) — all these behaviors have running tests; extra matrix rows are optional, and the matrix lives in read-only intent-contract.
  - `[medium]` `[patch]` Design Notes overclaim: "crash between submit and poll → cost reconciled (AD-4)" holds only for provider-id taskIds; the orimg- synthetic path returns `usageCost: null` — Notes scoped to the provider-id branch.
  - `[low]` `[reject]` pollVideo 404 marks a succeeded-but-crashed image job `failed` though generation succeeded — inherent provider limitation (no output re-fetch endpoint exists); path is deliberate and cost is recovered when an id exists; everyday crash-window rarity makes it negligible.
  - `[medium]` `[patch]` Image outputs hardcode `data:image/png` regardless of actual MIME — patched to propagate the response `media_type` (fallback `image/png`); non-png outputs would persist with a broken content type.
  - `[medium]` `[patch]` `chat.ts` spreads `request.params` after `model`/`messages` so params can silently clobber both — patched to spread params first.
  - `[low]` `[patch]` `usageFromCost` duplicated in adapter.ts and chat.ts — chat.ts now imports the adapter's helper (single money-conversion idiom).
  - `[low]` `[reject]` getBalance bypasses the new shared classification helpers (both adapters) — refactoring Story-1.3-tested code is more than a direct correction; behavior is identical and tested; future churn risk accepted.
  - `[low]` `[defer]` imageHandoff eviction bound (128) untested; `Map.set` on an existing key does not refresh eviction order — epic caps 10 concurrent jobs so the bound is unreachable today; miss-on-evicted behavior already exercised via the crash path.
  - `[low]` `[patch]` fetchGenerationMetadata network-throw fallback and absent `usage.cost` path untested — tests added alongside the malformed-body tests.
  - `[low]` `[patch]` New files end without trailing newlines — newline added; cosmetic but a recurring lint/editorconfig hazard.
  - `[false]` `[reject]` Spec frontmatter "stale" (status in-progress while diff ships implementation) — the status field is the workflow's own state machine, transitioned at each step (in-review during review, done at finalize); the diff captured a transient state.
  - `[medium]` `[defer]` OpenRouter video-cancel ASSUMPTION (`DELETE /api/v1/videos/{id}`) not doc-confirmed and untracked — recorded in frontmatter `deferred`; must be verified before Story 2.6's Cancel button relies on it.
  - `[maybe-false]` `[defer]` Billings stop-condition: a provider cap below requested `page_size`, or `total`-absent exactly-full pages, could truncate records (undercounted spend) — unverified provider behavior; settles with a page-cap check/fixture.
  - `[low]` `[reject]` `getLlmPort` conflates unknown id with unregistered adapter — mirrors the established provider-registry pattern verbatim; consistency is intentional and harm is a dev-time error message.
  - `[low]` `[reject]` OpenRouter submit switch has no default for a runtime kind outside the closed union — unreachable from typed callers (TS exhaustive switch); the union is the contract.
  - `[maybe-false]` `[defer]` Transient 404 on video poll right after submit treated as terminal failed — unverified provider indexing semantics; settles with provider behavior evidence.
  - `[medium]` `[patch]` WaveSpeed 200 with unparseable body silently yields an empty envelope; in `getBillingRecords` this returns zero records (money silently unrecorded) — patched: unparseable envelope now throws classified `provider_error`; malformed-success tests added for both adapters.
  - `[maybe-false]` `[defer]` Billings page-size cap below request truncates records — unverified; settles with provider page-cap evidence (grouped with the stop-condition entry).
  - `[maybe-false]` `[defer]` Generation-endpoint `total_cost: 0` replaces a valid response `usage.cost` (spend undercounted) — which source wins on disagreement is a provider-semantics question; settles with the BYOK live-semantics re-check planned for Story 2.7.
  - `[medium]` `[patch]` (same root as MIME) image output kind/content-type propagation — see MIME row.
  - `[medium]` `[patch]` (same root as params spread) chat body build order — see params row.
  - `[low]` `[reject]` Empty/blank `providerModelId` POSTs to `/api/v3/` — unreachable from the typed surface (catalog-supplied ids); a 404 classifies as provider_error, tolerable.
  - `[low]` `[reject]` Real generation id starting with `orimg-` misclassified as synthetic — provider ids are `gen-` prefixed per docs; practically unreachable.
  - `[low]` `[patch]` Empty-string `b64_json`/`unsigned_urls` entries pass the typeof filter into broken outputs — filter tightened to non-empty strings.
  - `[low]` `[patch]` Inverted billing range (from > to) passes the NaN check and returns zero records — throw classified non-retryable provider_error added.
  - `[medium]` `[patch]` (same root as Design Notes scoping) — see AD-4 claim row.
  - `[medium]` `[patch]` Malformed success responses unexercised: `openRouterJson` catch and `fetchEnvelope` parse-catch never run by any test — tests added (200 `<html>` through submit/poll/complete) and WaveSpeed envelope hardened (same root as unparseable envelope).
  - `[low]` `[defer]` imageHandoff eviction untested (filed by verification-gap) — grouped with the eviction entry above.
  - `[low]` `[defer]` Handoff correctness depends on Story 2.5 calling poll in the same process/invocation as submit — constraint lives only in a comment; recorded in `deferred` for Story 2.5 planning.
  - `[low]` `[reject]` `usageFromCost` drops the raw value on bad figures while billings keeps it (DTO `rawCostUsd` non-nullable) — provider sending a non-finite usage.cost is rare; fix is a DTO nullability change rippling the port; Story 2.7 reconciliation uses raw where available.
  - `[low]` `[patch]` (same root as trailing newlines) — see newline row.
  - `[low]` `[patch]` (intent-alignment, same root as spec duplication) — see duplication row.

## Design Notes

**Why poll gains an optional `usageCost` (superset of the AD-2 minimum):** the worker must persist real cost + `is_byok` (AD-6) without ever parsing raw provider bodies. A `UsageCostReport` on the poll result keeps cost inside the port DTOs; `billed` itself remains row-only (Stories 2.5/2.7 write it).

**Why `rawCostUsd` sits next to every `MicroUsdInt`:** AD-2 says "convert exactly once, raw provider value retained alongside" — reconciliation (2.7) compares against provider claims without a second conversion.

**Status mapping (closed vocabulary, both adapters):**

```
WaveSpeed result: created→queued · processing→running · completed→completed
                  failed→failed · cancelled→cancelled · timeout→failed
OpenRouter video: pending→queued · in_progress→running · completed→completed
                  failed→failed · cancelled→cancelled · expired→failed
```

`expired` maps to `failed` (job lost after money may have been spent — the billed flag/reconciliation, not the status word, carries the money truth). `timeout` same rationale.

**OpenRouter image = synchronous API vs async port:** `POST /api/v1/images` completes inside `submit`. The adapter returns a taskId (provider generation id when the response carries one, else `orimg-<uuid>`) and hands outputs + usage to `poll` through a bounded in-process map; the worker calls poll in the same handler invocation (Story 2.5). On a crash between submit and poll, the row is swept to `failed`; for provider-id taskIds the real cost is reconciled via `GET /api/v1/generation?id=` (money never silently unrecorded, AD-4 — this guarantee is scoped to the provider-id branch); the `orimg-` synthetic-id branch has no provider id to reconcile against and reports `usageCost: null`. The map holds no key material and no state crosses processes.

**Endpoints pinned from provider docs (planning verification):**
WaveSpeed: `POST /api/v3/{model-path}` (submit), `GET /api/v3/predictions/{id}/result`, `POST /api/v3/predictions/delete` (cancel — no dedicated cancel endpoint exists; delete is the provider's documented way to stop jobs), `POST /api/v3/billings/search` (`price` USD float, `prediction.uuid`, epoch-ms range, paginated). OpenRouter: `POST /api/v1/images` (sync, `data[].b64_json`, `usage.cost`), `POST /api/v1/videos` → 202 (`id`, `polling_url`), `GET /api/v1/videos/{id}` (`pending|in_progress|completed|failed|cancelled|expired`, `unsigned_urls`, `usage.cost`), `GET /api/v1/generation?id=` (`is_byok`, `total_cost`, `upstream_inference_cost` — upstream cost only present for BYOK requests), `POST /api/v1/chat/completions`.

**BYOK semantics recorded (fixture `openrouter/generation-200.json`):** `is_byok: true` with `total_cost > 0` and `upstream_inference_cost` present is taken as "usage/total_cost is the operator's true charge" — `usage.cost` stored as `cost_source: "provider"` remains valid. The fixture pins this reading; Story 2.7 re-checks against live semantics before reconciliation goes live.

**Error mapping stays the Story 1.3 idiom:** fetch throw → `network_error`; 401/403 → `key_invalid`; OpenRouter 402 (insufficient credits) → `provider_error` with bounded `error.message` (a money-state error, not a key problem — the plain-language copy stays the existing provider_error line; job-level balance gating is Story 2.3/2.5 work); other non-OK → `provider_error` retryable. Never a raw body.

**Example — WaveSpeed submit body/response (fixture shape):**

```json
// fixtures/wavespeed/prediction-submit-200.json
{ "code": 200, "message": "success",
  "data": { "id": "fixture-prediction-uuid", "status": "created",
            "urls": { "get": "https://fixture.invalid/api/v3/predictions/fixture-prediction-uuid/result" } } }
```

## Verification

**Commands:**
- `npm run typecheck` -- expected: passes; adapters satisfy the port with the finalized DTOs.
- `npm run test` -- expected: all suites pass incl. the three new contract suites; existing getBalance tests unaffected.
- `npm run test:arch` -- expected: passes; no new boundary exceptions (core/llm + ports follow the established shape).
- `npm run lint` -- expected: passes (no raw `console.*`, no direct DB access from adapters beyond nothing new).
- `npm run db:generate` -- expected: no drift (no schema change in this story).
- `grep -rEni 'sk-[A-Za-z0-9_-]{16,}|ws[A-Za-z0-9_-]{20,}' src tests fixtures --include='*.ts' --include='*.json'` -- expected: no matches outside the concatenated-literal comment idiom (mirrors the CI key-shaped grep).

## Auto Run Result

Status: done

### Summary of implemented change

Story 2.1 delivered the full provider-connector layer: `ProviderPort` v1 DTOs finalized in `src/ports/provider.port.ts` (closed `GenerationKind` on `GenerationRequest`, `UsageCostReport`, `ProviderPollResult` with optional `usageCost`, extended `BillingRecord` with cost fields — estimation deliberately off the port), a new `LlmPort` (`src/ports/llm.port.ts`) + OpenRouter chat-completions adapter (`src/adapters/openrouter/chat.ts`) + per-process LLM registry (`src/core/llm/registry.ts`), and both adapters implemented across the full port surface: WaveSpeedAI image submit/poll/cancel/billings (envelope-first, closed status mapping incl. `timeout→failed`), OpenRouter image (synchronous, in-process handoff to poll, BYOK capture via the generation endpoint), video (async poll incl. `expired→failed`), best-effort cancel, documented `not_implemented` billing stub. 14 new synthetic fixtures (incl. the BYOK-semantics artifact `generation-200.json` and the WaveSpeed "no cost on /result" pin) with the fixture→endpoint mapping recorded in `fixtures/README.md`. Three new contract test suites + `satisfies ProviderPort`/`satisfies LlmPort` type-level pins with identical DTO instantiations and a no-`estimateCost` pin.

### Files changed

- `src/ports/provider.port.ts` — ProviderPort v1 DTOs finalized (kind, UsageCostReport, ProviderPollResult, BillingRecord cost fields)
- `src/ports/llm.port.ts` — NEW LlmPort v1
- `src/core/llm/registry.ts` — NEW per-process LLM registry (mirrors provider registry; production registration owned by Story 2.4)
- `src/adapters/wavespeed/adapter.ts` — full port implementation (image P0, billings pagination, hardened envelope)
- `src/adapters/openrouter/adapter.ts` — full port implementation (image sync + handoff, video, cancel, BYOK capture, shared helpers)
- `src/adapters/openrouter/chat.ts` — NEW OpenRouter LlmPort adapter
- `fixtures/wavespeed/*.json` (7 new), `fixtures/openrouter/*.json` (7 new) — synthetic contract fixtures; `fixtures/README.md` — endpoint mapping
- `tests/wavespeed-generation.test.ts`, `tests/openrouter-generation.test.ts`, `tests/llm-port.test.ts` — NEW contract suites
- `tests/provider-adapters.test.ts` — type-level `satisfies` pins replaced stub-method tests
- `tests/worker-handlers.test.ts`, `tests/worker-balance-handler.test.ts` — poll-shape updates in test fakes
- `_bmad-output/implementation-artifacts/epic-2-context.md` — NEW epic context (compiled from planning artifacts; data-flow order line includes Story 2.4)
- `_bmad-output/implementation-artifacts/spec-2-1-connecteurs-contrat-providerport.md` — this spec

### Review findings breakdown

36 findings triaged (9 medium, 22 low, 1 false, 4 maybe-false; 0 high). 8 patch groups applied: spec-document corrections (UsageCostReport duplication, AD-4 crash-recovery claim scoped to provider-id taskIds, LlmPort AC added, epic-2-context order line), MIME propagation from `media_type`, chat params spread order (clobber fix), malformed-success classification (WaveSpeed envelope throws classified provider_error; unparseable-200 tests added for both adapters + chat), empty-string output filtering, inverted-billing-range guard, `usageFromCost` deduplication, trailing newlines. 6 items deferred (see frontmatter `deferred`): video-cancel ASSUMPTION, billings stop-condition robustness, video-poll transient 404, total_cost-0 override semantics, handoff eviction bound, handoff same-process guarantee. 10 findings rejected with recorded refutations (unreachable-from-typed-surface edges, workflow-state false positive, provider-registry pattern consistency, inherent provider limitations).

### Follow-up review recommendation

true — patched entries included four `medium` groups. Named unverified risk: the ASSUMPTION-level items recorded in `deferred` (OpenRouter `DELETE /videos/{id}` cancel endpoint, billings pagination semantics, transient-404 and total_cost-0 provider behaviors) plus the handoff same-process guarantee that Story 2.5 must enforce.

### Verification performed

- `npm run typecheck` — pass
- `npm run test` — 270 passed / 4 skipped (incl. all new contract suites and the matrix-covering tests)
- `npm run test:arch` — 7 passed (no new boundary exceptions)
- `npm run lint` — pass
- `npm run db:generate` — "No schema changes" (no drift)
- Key-shaped-string grep (spec + CI-equivalent patterns) over src/tests/fixtures — clean
- I/O & Edge-Case Matrix audit — every matrix row covered by a running test (incl. the BYOK 404-fallback row, test added during review prep)

### Residual risks

- ASSUMPTION items in `deferred` are unverified against the live APIs (by design — no live calls in this story); Story 2.6 must confirm the cancel endpoint before its Cancel button, Story 2.7 the BYOK/billings semantics before reconciliation.
- OpenRouter image handoff requires Story 2.5's worker to poll in the same process/invocation as submit (comment + deferred entry).
- The `orimg-` synthetic-id crash path loses output bytes (no provider re-fetch endpoint exists); cost recovery is scoped to provider-id taskIds.
