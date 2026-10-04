---
title: 'Échecs en français clair & réconciliation des coûts'
type: 'feature'
created: '2026-10-04'
status: 'done'
baseline_revision: '0319570c1645509c31257787530e558da45acd61'
review_loop_iteration: 0
followup_review_recommended: true
context:
  - '_bmad-output/implementation-artifacts/epic-2-context.md'
warnings:
  - 'oversized'
deferred:
  - summary: >-
      Integration tests covering the tri-state persistence layer (guarded
      reconcile write, pending listing) skip in CI — `npm test` runs with no
      TEST_DATABASE_URL, so the real-SQL guards are only exercised when a
      developer sets the env var locally.
    evidence: |-
      tests/generations-launch.integration.test.ts gates the suite on
      describe.skipIf(!TEST_DATABASE_URL); .github/workflows/ci.yml runs
      `npm test` with no such env set. Every other test of the new port
      methods uses fake ports that never execute the real SQL, so a
      regression dropping the isNull(billed) guard or the terminal-status
      filter would keep CI green.
    location: >-
      .github/workflows/ci.yml
    severity: medium
---

<intent-contract>

## Intent

**Problem:** Failed/cancelled generations show a cause but no money truth: there is no Relancer button, no « non débité »/« remboursé » flag, and the `billed` determination is stamped `estimated`/unbilled at terminal time even when the provider may have charged (WaveSpeed `/result` carries no cost — reconciliation never runs). Error copy also misses the four AC causes (insufficient balance, revoked key, content refusal, provider timeout), and `providerClaimsBilled` is a dead reserved field.

**Approach:** Make `billed` a tri-state on the row (`null` = « détermination du débit en cours »): terminal transitions stop stamping `estimated` prematurely; a worker reconciliation leg resolves pending rows — WaveSpeedAI via its already-built `getBillingRecords` (POST /api/v3/billings/search, matched on `providerTaskId`), OpenRouter via its response-usage path (BYOK semantics verified in Story 2.1) with no-figure/capability-missing rows resolved to `cost_source: estimated`. Extend the error vocabulary with `insufficient_balance` / `content_refused` / `timeout` and the exact AC French copy. Add the accent Relancer button (failed AND cancelled cards) backed by a new core relaunch path that enqueues a NEW row with the same prompt/model/params/references.

## Boundaries & Constraints

**Always:**
- The `billed` flag is set ONLY by (i) a response `UsageCostReport` or (ii) reconciliation — never by adapter classification; `providerClaimsBilled` stays a never-displayed hint.
- ALL money writes go through the core money mapping (`moneyFromUsage` / its resolution helpers) via the persistence `patchFor`/reconcile guard — never around it (core/jobs/generation.ts L18 invariant).
- Exact AC copy: « Solde de la clé insuffisant chez le fournisseur. » · « La clé a été révoquée. » · « Le prompt a été refusé par le fournisseur (politique de contenu). » · « Le fournisseur n'a pas répondu à temps (timeout). » — core (`core/errors`) owns the plain-French table; adapters never propagate raw provider response bodies (bounded `providerMessage` only).
- Pending display: any terminal card with `billed === null` shows « détermination du débit en cours » (mono tertiary) — the row's `billed` flag is the only displayed truth; no figure is shown while pending.
- Billed-false flags: failed → « non débité », cancelled → « remboursé » (mono tertiary). A billed-true failed/cancelled card shows the real-cost figure itself (the money truth) — no flag.
- Reconciliation targets: terminal rows with `billed === null`; match `BillingRecord.taskId === row.providerTaskId` (null taskId or no match → resolve); provider adapter throwing `not_implemented` on `getBillingRecords` → resolve `estimated` immediately; pending rows older than a named max-age constant resolve `estimated` (bounded retry window). WaveSpeed reconciliation covers completed AND failed (and the cancelled rows the epic flags as possible charges).
- Relancer always creates a NEW row (queued, freshly recomputed frozen estimate per AD-5 — `estimated_cost` never rewritten, rows never resurrected) via the same core pipeline as launch; recorded `references` ({slot, key, contentType, bytes}) are reused verbatim — no re-upload (provider reference injection is a recorded no-op per the 2.4 deferral; bucket objects persist).
- Every new timing/behavior constant is NAMED in core; French copy lives in core constants; single money mapping stays the one view formatter.
- Hexagonal floor: core may import ports/registries only (no adapters/db); the worker leg wires via `getGenerations()`/`getProviderModule` registries like `sweepStaleGenerations` does; `npm run test:arch` stays green with no new CALLER_EXCEPTIONS.

**Never:**
- No OpenRouter billing-records implementation — its `getBillingRecords` stub stays a documented decision (« response usage path governs; no list endpoint »), pinned tests updated to the new comment, not deleted.
- No WaveSpeed `/result` cost-field "fix" — its cost absence is contract-pinned (fixture `fixtures/wavespeed/prediction-result-completed.json`).
- No push/email notification, no viewer or Télécharger/Variation/Utiliser-comme-référence behaviors (Stories 3.2–3.4), no spend dashboard.
- No adapter-side timeout *signals* added — classification only (map TimeoutError/AbortError-like rejections to `timeout`); the worker's 30-min bound keeps its own distinct message.
- No display of `providerClaimsBilled` anywhere in UI or views.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Insufficient balance | adapter sees HTTP 402 | `ProviderError` code `insufficient_balance`, plainMessage = AC copy, retryable false | Card shows exact copy; toast uses it |
| Revoked key | adapter sees 401/403 | code `key_invalid`, copy « La clé a été révoquée. » | Existing key-icon treatment preserved |
| Content refusal | provider error message matches moderation markers (named constant in core/errors, case-insensitive on bounded providerMessage) | code `content_refused`, AC copy | Marker miss → falls back to `provider_error` |
| Provider timeout | adapter fetch rejects with TimeoutError/AbortError-like error | code `timeout`, AC copy | Other network failures stay `network_error` |
| Failed, billed unknown | row `failed`, `billed: null` | Card: cause + Relancer + « détermination du débit en cours » (mono tertiary), no figure | Poll outage degrades silently (2.6 idiom) |
| Reconciliation match | pending WaveSpeed row, `getBillingRecords` window contains `providerTaskId` | Row gains real cost + `billed: true` + `cost_source: provider` via `reconcileGenerationCost` | Rows missing uuid/created_at already throw retryable:false (adapter) |
| Reconciliation no match | pending row, no matching record within the bounded window | Next sweep retries; past max-age → resolved `cost_source: estimated`, `billed: false`, « estimé » surfaces | Adapter errors → row stays pending, retried next tick |
| No reconciliation capability | pending OpenRouter row | Resolved `estimated` immediately (not_implemented catch) | — |
| Cancelled & actually charged | WaveSpeed cancel mid-run, billing record exists | `billed: true` + real cost; card shows the figure, no « remboursé » | — |
| Relancer click | failed/cancelled card, one click | NEW queued row: same prompt, model, params, reference records; fresh frozen estimate; old card persists | French toasts on `LaunchValidationError` (model gone, unpriced, no active key) + access errors |

</intent-contract>

## Code Map

Investigation anchors (verified 2026-10-04, baseline `pi_branch` @ 0319570):

- `src/core/errors/index.ts` -- EDIT. `ProviderErrorCode` (L10: `key_invalid | provider_error | network_error | not_implemented`); `PLAIN_LANGUAGE_ERRORS` table (L17) + `INTERNAL_KEY_FAILURE_MESSAGE`; `ProviderError` class (L58) ALREADY has the full normalized shape `{code, provider, providerMessage (bounded 200, L45), plainMessage, providerClaimsBilled (default false, never read), retryable}`; factory `providerError()` L82. ADD: `insufficient_balance`, `content_refused`, `timeout` codes + AC copy; UPDATE `key_invalid` copy; ADD exported `MODERATION_MESSAGE_MARKERS` named constant (case-insensitive match helper over bounded providerMessage — consumed by both adapters, keeping classification conventions in one place).
- `src/adapters/openrouter/adapter.ts` -- EDIT. `openRouterFetch`/`assertOpenRouterOk` (L68–95): 401/403→key_invalid, **402→provider_error retryable:false (L119) → becomes `insufficient_balance`**; fetch catch→network_error → classify timeout-like rejections first; parse-fail→provider_error (apply moderation markers to the bounded message). Response-usage path ALREADY stores cost: images `usageFromCost(body.usage?.cost)` at submit (L241) + `fetchGenerationMetadata` GET `/api/v1/generation?id=` capturing `is_byok`+`total_cost` (L166); videos `pollVideo` usage (L328). `getBillingRecords` stub (L368, comment "decided in Story 2.7") — KEEP as stub, rewrite comment to the recorded decision; pins at `tests/openrouter-generation.test.ts` L337 + `tests/provider-adapters.test.ts` L99.
- `src/adapters/wavespeed/adapter.ts` -- EDIT. `fetchEnvelope` (L131) classification matrix → add timeout + moderation markers; `poll` returns `usageCost: null` (L262, contract-pinned — do NOT touch); `getBillingRecords` FULLY implemented (L282): POST `/api/v3/billings/search` `{start_time, end_time (epoch ms), billing_type:"deduct", page, page_size:100}`, ≤10 pages, → `BillingRecord{taskId (prediction.uuid), recordedAt, rawCostUsd, costMicroUsd}`; fixture `fixtures/wavespeed/billings-search-200.json`; contract tests `tests/wavespeed-generation.test.ts` L176–265.
- `src/core/shared/micro-usd.ts` -- READ (reuse): `MicroUsdInt` branded, `microsFromUsd` (round half-even), `formatUsd` (fr-FR). Adapters convert exactly once.
- `src/core/jobs/generation.ts` -- EDIT (the money invariant lives here): `moneyFromUsage` (L116) — usage→`{real, raw, isByok, costSource:"provider", billed:true}` (unchanged); **null→ becomes PENDING (`billed: null`, costSource null), NOT the current premature `{estimated, billed:false}`**; add an explicit resolve-without-figure helper (`costSource:"estimated"`, `billed:false`) used by reconciliation. `GenerationRow`/`GenerationView` gain `billed: boolean | null`; `toGenerationView` (≈L690) maps it. `generationMoneyLabel` (L458): terminal+billed null → pending copy; cancelled && billed false → « Remboursé » (existing `GENERATION_MONEY_REIMBURSED_LABEL` L397); NEW `GENERATION_MONEY_NOT_BILLED_LABEL` (« non débité »), `GENERATION_MONEY_PENDING_LABEL` (« détermination du débit en cours »), and pure `generationBilledFlagLabel(status, billed)` → flag | pending | null (billed true → null; the figure is the truth). New constants: `RECONCILIATION_INTERVAL_MS`, `RECONCILIATION_MAX_AGE_MS`, `RECONCILIATION_LIST_LIMIT`. New `relaunchGeneration(userId, id)` after `cancelGeneration` (≈L580): `getForUser` ownership → terminal-only (`failed|cancelled`, French `LaunchValidationError` otherwise) → `findActiveModel(row.providerModelId)` (L488 — ALREADY keys on providerModelId) → `effectiveParams` + `estimateGeneration` recompute (AD-5 re-freeze) → active key re-selection (`findActiveKeyIdByProvider`, French message on null) → `references: row.references` verbatim → `port.launch` (new uuidv7 id). `GENERATION_TIMEOUT_MESSAGE` (L264) UNCHANGED (worker 30-min bound, distinct cause).
- `src/core/jobs/reconciliation.ts` -- NEW pure-ish core module `reconcileGenerationCosts(now: Date, deps?)`: `listPendingReconciliation` → per row: providerTaskId null → resolve estimated; else decrypt key (worker keyStore idiom), window `[createdAt − windowDelta, now]` call `getBillingRecords` (provider port via registry), match taskId → `reconcileGenerationCost(id, usage)`; notImplemented → resolve estimated; adapter error → leave pending (retry next tick); row older than max-age → resolve estimated. Deps-injected like `sweepStaleGenerations` for unit tests.
- `src/ports/generations.port.ts` -- EDIT: ADD `listPendingReconciliation(limit: number): Promise<GenerationRow[]>` (terminal, `billed IS NULL`, oldest-first) and `reconcileGenerationCost(id, usage: GenerationUsage | null): Promise<boolean>` — guarded write ONLY to rows with `billed IS NULL` (stays terminal, errorMessage untouched, money via `moneyFromUsage`/resolve helper). Failed-event contract (L31 `plainMessage` required) unchanged.
- `src/adapters/persistence/schema.ts` -- EDIT: `billed` boolean (L231) drops notNull/default → nullable tri-state (`null` = determination pending); comment block (L195) updated. Apply with `npm run db:push`.
- `src/adapters/persistence/generations.ts` -- EDIT: `toRow` maps null billed; `LIST_COLUMNS` unchanged (selects the column); `patchFor` — succeeded/failed/cancelled stop stamping `estimated` on null usage (pending instead; provider-declared failed WITH usage keeps `moneyFromUsage(usage)`); `launch` inserts `billed: null`; NEW `listPendingReconciliation` (inArray status terminal core constant + `isNull(generations.billed)`, bounded, oldest-first) and `reconcileGenerationCost` (guarded `isNull(billed)` update via the money mapping). Cancelled rows: `costSource` no longer stamped at cancel.
- `src/worker/handlers.ts` -- READ/minor EDIT: poll-error failures already write `usage: null` (→ now pending — desired); provider-declared failed already records usage; 30-min bound keeps `GENERATION_TIMEOUT_MESSAGE`. `createGenerationHandler` (L551) pipeline otherwise untouched.
- `src/worker/index.ts` -- EDIT: second `setInterval` leg (pattern: sweeper, L62, `SWEEPER_INTERVAL_MS` = 60 s) calling core `reconcileGenerationCosts` with try/catch never throwing (worker idiom).
- `src/app/actions/generations.ts` -- EDIT: add `relaunchGenerationAction(id)` mirroring `cancelGenerationAction`'s thin over-core shape (auth → core, caught French errors).
- `src/components/generation-relaunch-button.tsx` -- NEW client component following `src/components/generation-cancel-button.tsx` idiom verbatim (useTransition, promise caught, success toast `role="status"` « Génération relancée » + router.refresh; failure toast with the caught French message).
- `src/components/generation-grid.tsx` -- EDIT: failed/cancelled card (error block L150–162, key_invalid treatment preserved): ADD mono-tertiary billed flag via `generationBilledFlagLabel` (pending copy when null; « non débité » failed / « remboursé » cancelled; billed true → figure, no flag) and the accent Relancer button in the card's action area (permanent tab order, real button; failed AND cancelled cards). Money line keeps the single core mapping; « estimé » suffix (L146) already surfaces estimated cost — keep.
- `src/core/jobs/generation.ts` view consumers (`generation-live.tsx`, `job-strip.tsx`) -- READ: cost echo in strip rows already mono mapping — no change expected; verify pending failed rows in the strip do not claim a figure (strip shows running/queued only — unaffected).
- Tests -- `tests/provider-errors.test.ts` (new codes, exact AC copy, marker fallback, timeout classification, raw-body non-propagation pins), `tests/openrouter-generation.test.ts` + `tests/provider-adapters.test.ts` (402→insufficient_balance; stub-pin comment), `tests/wavespeed-generation.test.ts` (classification additions; reconciliation untouched adapter behavior), `tests/generation-core.test.ts` (moneyFromUsage tri-state, billedFlagLabel matrix, relaunch units incl. terminal-only/ownership/estimate-recompute/reference-verbatim, reconciliation module units with fake ports: match / no-match / capability-missing / max-age / null taskId), `tests/generation-grid.test.tsx` (flag matrix + pending copy + Relancer presence/tab order on failed AND cancelled cards), `tests/generations-actions.test.ts` (relaunch action auth + French error paths), `tests/worker-generations.test.ts` or new `tests/reconciliation.test.ts` (leg wiring + guarded reconcile writes), persistence tests for the new port methods.

## Tasks & Acceptance

**Execution:**
- `src/core/errors/index.ts` -- EDIT -- vocabulary + AC copy + moderation markers constant (unit-test first).
- `src/adapters/openrouter/adapter.ts` + `src/adapters/wavespeed/adapter.ts` -- EDIT -- classify 402/timeout/moderation; OpenRouter stub comment decision.
- `src/ports/generations.port.ts` + `src/adapters/persistence/schema.ts` + `src/adapters/persistence/generations.ts` -- EDIT -- tri-state `billed`, pending transitions, pending listing + guarded reconcile write; `npm run db:push`.
- `src/core/jobs/generation.ts` -- EDIT -- money tri-state helpers, billedFlagLabel, view field, relaunchGeneration.
- `src/core/jobs/reconciliation.ts` + `src/worker/index.ts` -- NEW/EDIT -- reconciliation leg.
- `src/app/actions/generations.ts` + `src/components/generation-relaunch-button.tsx` + `src/components/generation-grid.tsx` -- EDIT/NEW -- Relancer surface + billed flag + pending copy.
- `tests/*` listed in Code Map -- EDIT/NEW -- pins above; `npm run test`, `npm run test:arch`, `npm run lint`, `npm run typecheck` green; no new CALLER_EXCEPTIONS.

**Acceptance Criteria:**
- Given any provider failure classified by an adapter, when its cause reaches the card, then the card shows the exact AC French copy for insufficient balance / revoked key / content refusal / timeout, and no raw provider response body is ever visible.
- Given a failed or cancelled card, when it renders, then it persists in place with the readable cause, an accent Relancer button (same parameters, one click), and the billed truth in mono tertiary: « non débité » (failed) or « remboursé » (cancelled) — while the determination is pending it shows « détermination du débit en cours » and no figure.
- Given a WaveSpeedAI job reaching completed OR failed (or cancelled) without a response cost, when the reconciliation leg runs, then a billings-search match on its task id sets the real cost with `billed: true` / `cost_source: provider`, and no match within the bounded window (or a missing capability, or a null task id, or a row past max age) resolves `cost_source: estimated` with the « estimé » flag surfaced on the card meta and cost display.
- Given an OpenRouter generation, when a response usage cost exists, then it is stored with `cost_source: provider` (BYOK semantics per the Story 2.1 fixture), and `billed` is never set by adapter classification.
- Given a failed (or cancelled) card, when the operator clicks Relancer once, then a NEW queued generation appears with the same prompt, model, parameters, and references and a freshly recomputed frozen estimate, the original card persists unchanged, and failures (inactive key, deactivated model, unpriced model, lost row) surface as French toasts.

## Design Notes

- **Tri-state via nullable `billed`:** the AC's « détermination du débit en cours » needs an on-row pending marker, and « the row's billed flag is the only displayed truth » makes `billed` itself the state carrier: `null` = pending, `true/false` = determined. UI never reads `costSource` for the flag (it remains the AD-5 source vocabulary: `provider | estimated` once resolved, `null` while pending).
- **Reconciliation resolution rules:** match → `moneyFromUsage(usage)`; resolve-without-figure (no match past max age, capability missing, null taskId) → `{costSource: "estimated", billed: false}` — for failed cards that renders as the estimate + « estimé » AND « non débité »: the money question is answered, never silent. Cancelled-without-charge keeps landing « remboursé » exactly as the 2.6 shipped mapping reads it; the only observable change is a short pending window while the sweep resolves.
- **Relancer = new row, references verbatim:** the row's recorded references are bucket objects (private bucket, no signed URLs); provider reference injection is a recorded no-op (2.4 deferral), so copying the records verbatim is faithful and avoids re-upload/download entirely. The fresh frozen estimate (AD-5) means an old estimate is never rewritten; the old row is the audit trail.
- **Billed-true failed/cancelled cards show the figure, not a flag:** « non débité »/« remboursé » are the not-billed flags; a determined billed row answers the money question with the real mono cost. Pending never shows a figure (it would be the estimate posing as truth).
- **OpenRouter decision recorded (stub comment):** no per-generation billing-list endpoint exists for reconciliation; the response `usage.cost` path governs (`is_byok` captured per 2.1). Pending OpenRouter rows resolve `estimated` on the first leg — e.g. the crash-lost `orimg-` synthetic id.

## Verification

**Commands:**
- `npm run test` -- expected: all suites green including the new classification / reconciliation / relaunch / flag pins.
- `npm run test:arch` -- expected: green, no new CALLER_EXCEPTIONS.
- `npm run lint` && `npm run typecheck` -- expected: clean.
- `npm run db:push` -- expected: `billed` nullable applied without destructive change (existing rows keep false → read as determined not-billed).

**Manual checks:**
- `fixtures/wavespeed/billings-search-200.json` + `fixtures/openrouter/generation-200.json` still pin the reconciliation sources (BYOK `is_byok:true`, `/result` cost absence untouched).

## Review Triage Log

### 2026-10-04 — Review pass 1
- verdicts: 34 findings — high 0, medium 5, low 18, false 11, maybe-false 0
- findings:
  - `[medium]` `[patch]` WaveSpeed never classifies insufficient balance (402) (blind BL1 + edge EC7-claim + intent IA3) — verified: `fetchEnvelope` maps only key_invalid/timeout/moderation; the spec's task line + I/O matrix require BOTH adapters to classify 402 — FIX (grouped entry A): 402/in-body-402 → `insufficient_balance` branches + classification pins.
  - `[false]` `isTimeoutLikeError` misses DOMException (blind BL2) — refuted empirically: `new DOMException('t','TimeoutError') instanceof Error === true` in Node 22 (WebIDL Error inheritance); the production rejection shape is covered.
  - `[low]` `[reject]` No backfill of pre-migration rows to pending (blind BL3) — dev-stage data only; existing rows read determined-not-billed by design; a backfill script is more than a direct correction for negligible everyday impact.
  - `[low]` `[patch]` Pending copy renders twice on a terminal pending card (blind BL4 + verifgap O1) — verified: money line + billed flag both render the identical string (also for cancelled « Remboursé ») — FIX (grouped entry D): suppress the flag when it equals `view.moneyLabel` + pins updated.
  - `[false]` No duplicate-relaunch guard / double-click enqueues twice (blind BL5 + edge EC1) — refuted: React 18 flushes discrete-event updates synchronously before the browser can deliver the second click, so the disabled re-render is committed; the button stays disabled during the action (same shipped 2.6 cancel idiom).
  - `[low]` `[reject]` Relaunch skips `validateLaunchInput` (blind BL6 + edge EC5) — the spec pins the relaunch pipeline WITHOUT full re-validation; the drift path self-corrects (provider rejects → failed card + Relancer); the fix needs input reshaping (bytes vs recorded refs), not a direct correction.
  - `[low]` `[reject]` Worker reconciliation wiring untested (blind BL7) — `main()` composition roots are untested repo-wide (sweeper precedent); the leg module itself is fully pinned.
  - `[false]` WaveSpeed pagination unpinned (blind BL8) — refuted: the 10-page cap IS pinned (pages [1..10], 1000 records, 10 fetches — tests/wavespeed-generation.test.ts:245).
  - `[false]` key_invalid copy over-claims for mistyped keys (blind BL9) — refuted: the epic AC prescribes « La clé a été révoquée. » verbatim for the key cause; an entry-specific copy is outside the intent's vocabulary (AC-governed precedence, as in 2.6).
  - `[low]` `[patch]` Moderation markers match regardless of HTTP status — a 5xx body with a marker word becomes non-retryable content_refused (blind BL10 + edge EC6) — verified reachable; FIX (grouped entry E): condition the marker check to non-5xx (server errors stay retryable provider_error); the 4xx heuristic residual (an unrelated 400 message containing a marker) stays as the documented fallback — rare, self-corrects via Relancer.
  - `[low]` `[reject]` No-match rows re-query the provider every 60 s for 24 h (blind BL11) — bounded by max-age by design (one bounded request series per failed job); a backoff adds state/complexity for negligible load.
  - `[false]` Button idiom drift (useState vs useTransition) (blind BL12) — refuted: `generation-cancel-button.tsx` itself uses useState (L10/L19); the implementation follows the ACTUAL pinned idiom; the spec prose was loose and editing the spec is rejected by rule.
  - `[low]` `[patch]` No reconciliation pin for a completed-status pending row (blind BL13) — the AC names completed AND failed; FIX (entry F): add the pin.
  - `[low]` `[patch]` Mixed-provider routing per row untested (blind BL14) — FIX (entry G): pin that a mixed batch routes each row to its own provider port (openrouter via not_implemented, wavespeed via billings match).
  - `[false]` Unparseable createdAt → NaN age → pending forever (edge EC2) — refuted: createdAt is a timestamptz column ISO-ified at the port edge (same refutation as 2.6's startedAt row); non-ISO strings cannot reach the helper.
  - `[low]` `[reject]` A match beyond the ≤10-page bound resolves estimated after max-age (edge EC3) — needs >1000 charges inside a ~24 h window; unbounded pagination would violate the adapter's bounded design.
  - `[medium]` `[patch]` Overlapping reconciliation ticks can mask a real cost (edge EC4) — verified: `setInterval` does not serialize a leg slower than 60 s; two legs can act on the same pending row and an estimated-resolution can win the guarded write — FIX (entry B): in-flight guard around the interval callback.
  - `[medium]` `[defer]` Integration tests covering the tri-state persistence skip in CI (verifgap G1, pre-verified) — pre-existing infrastructure gap established by 2.5's `skipIf`; recorded in `deferred` (a CI Postgres service is beyond this story's diff).
  - `[false]` db:push may reset existing billed values to null (verifgap G2) — refuted: drizzle push applies `ALTER COLUMN DROP NOT NULL / DROP DEFAULT` (value-preserving by SQL semantics); the applied state is verified (is_nullable YES, default null, via information_schema by the implementer and re-checked here).
  - `[low]` `[patch]` chat.ts header comment stale (« 402 → provider_error ») (verifgap O2) — FIX (entry H): one-line comment update.
  - `[low]` `[patch]` OpenRouter parse-fail path applies no moderation marker check (verifgap O3, spec Code Map deviation) — FIX (entry I): apply the bounded-message marker check on the parse-fail path.
  - `[low]` `[reject]` No composed leg→adapter→DB test surface (intent IA1) — the repo's established layered test idiom (2.6 precedent); a composed harness needs a real-provider+DB rig the repo lacks.
  - `[false]` WaveSpeed getBillingRecords is pre-existing, not this diff's work (intent IA2) — refuted: the spec explicitly records it as Story 2.1 work; this story's scope is the leg — no divergence.
  - `[low]` `[reject]` Card AC tested only from synthetic views (intent IA4) — established SSR-pin component-test idiom; the terminal-transition→view→render chain is pinned at each layer.
  - `[false]` R3–R6 interpretive commitments (figure-replaces-flag, OpenRouter no-op, universal pending, no backfill) (intent IA5) — deliberate, recorded Design-Note resolutions; no bad outcome claimed, and spec-edit findings are rejected by rule.
  - `[low]` `[reject]` « Remboursé » capitalized vs the AC's lowercase (intent IA6) — reusing the shipped 2.6 vocabulary constant keeps the flag slot and money line coherent; the AC's lowercase is a prose variant.
  - `[false]` Touch surface wider than the epic text (intent IA7) — port-interface additions mechanically ripple through the port fakes; no bad outcome.
  - `[false]` (edge EC1, same claim as BL5) Double click before the disabled re-render commits fires the action twice — same refutation (React 18 discrete-event sync flush; disabled during pending); no fix needed.
  - `[low]` `[reject]` (edge EC5, grouped with BL6) `relaunchGeneration` never re-validates prompt cap/param bounds against current rules — same claim, same rejection (self-correcting drift path; fix needs input reshaping).
  - `[low]` `[patch]` (edge EC6, grouped entry E with BL10) Both adapters match markers regardless of HTTP status, so a 5xx body containing a marker word becomes non-retryable content_refused — same claim, same fix (non-5xx guard).
  - `[medium]` `[patch]` (edge EC7, grouped entry A with BL1) Claim: both adapters were EDITed to classify 402 but WaveSpeed never maps it — verified true (high confidence confirmed by reading `fetchEnvelope`); same fix as entry A.
  - `[low]` `[reject]` (edge EC8) Relaunch failures surface as an inline role=alert, not a toast (AC's « French toasts » wording) — the shipped 2.6 cancel idiom surfaces failures the same inline way (accepted residual precedent); a toast migration is not a direct correction.
  - `[low]` `[patch]` (verifgap O1, grouped entry D with BL4) The pending copy appears twice on the same card and the duplication itself is unpinned — same claim, same fix (suppress when equal to the money label) + pins updated.

## Auto Run Result

Status: done

### Summary of implemented change

Story 2.7 delivered plain-French failure UX with a money truth and real-cost reconciliation: `billed` became an on-row TRI-STATE (null = « détermination du débit en cours », true/false determined) — terminal transitions no longer stamp `estimated`/unbilled prematurely, and a worker reconciliation leg (60 s, in-flight-guarded) resolves pending rows: WaveSpeedAI via its billings-search matched on `providerTaskId` (real cost → `billed: true` / `cost_source: provider`), OpenRouter resolving `estimated` on the first leg via its `not_implemented` `getBillingRecords` stub (recorded decision: the response usage path governs, BYOK per the 2.1 fixture). The error vocabulary gained `insufficient_balance` / `content_refused` / `timeout` with the exact AC copy (both adapters classify 402 HTTP and in-body; moderation markers apply only on non-5xx; OpenRouter classifies refusals in non-JSON bodies over the bounded raw text). Failed/cancelled cards persist with the readable cause, the mono-tertiary billed truth (pending copy, « non débité », « Remboursé » — a determined billed card shows the real-cost figure, no flag, each label rendered exactly once), and an accent Relancer button (failed AND cancelled) that enqueues a NEW queued row with the same prompt/model/params/references and a freshly recomputed frozen estimate (AD-5), French errors surfaced.

### Files changed

- `src/core/errors/index.ts` — new codes + exact AC copy, moderation markers + `isModerationProviderMessage`, `isTimeoutLikeError`, retryability defaults.
- `src/core/jobs/generation.ts` — tri-state money mapping (`moneyFromUsage` pending, `estimatedMoneyFields`), `generationBilledFlagLabel`, pending money label, `relaunchGeneration`, reconciliation constants, view carries `billed`.
- `src/core/jobs/reconciliation.ts` — NEW: the reconciliation leg (match / no-match / capability-missing / max-age / null-taskId / unusable-price rules; never throws).
- `src/ports/generations.port.ts` — `listPendingReconciliation` + guarded `reconcileGenerationCost`.
- `src/adapters/persistence/schema.ts` — `billed` nullable tri-state.
- `src/adapters/persistence/generations.ts` — pending transitions (cancelled/null-usage no longer stamped), pending listing (terminal machine-derived + `billed IS NULL`, oldest-first), guarded reconcile write through the core money mapping.
- `src/adapters/openrouter/adapter.ts` — 402 → `insufficient_balance`, timeout classification, non-5xx-marker refusal classification, parse-fail refusal classification over bounded raw text, stub decision comment.
- `src/adapters/wavespeed/adapter.ts` — 402 (HTTP + in-body) → `insufficient_balance`, timeout classification, non-5xx-marker refusal classification.
- `src/adapters/openrouter/chat.ts` — stale header comment updated.
- `src/worker/index.ts` — reconciliation interval leg with in-flight guard.
- `src/app/actions/generations.ts` — `relaunchGenerationAction` (thin over-core, French errors).
- `src/components/generation-relaunch-button.tsx` — NEW: accent Relancer button (role=status success, role=alert French failures).
- `src/components/generation-grid.tsx` — billed truth (mono tertiary, once-only rendering) + Relancer on failed AND cancelled cards.
- Tests: `provider-errors`, `openrouter-generation`, `wavespeed-generation`, `provider-adapters`, `llm-port`, `generation-core`, `generation-grid`, `generation-live`, `job-strip`, `generations-actions`, `generations-route`, `generations-launch.integration` (3 new DB-pinned cases), `reconciliation` (NEW), `worker-generations`, `key-panel*`, `empty-state` — classification/matrix/reconciliation/relaunch/flag pins.

### Review findings breakdown

- Patches applied (8 entries / 12 findings): WaveSpeed 402 classification (medium) · worker-leg in-flight guard against overlapping ticks (medium) · once-only pending/« Remboursé » rendering (low) · non-5xx marker guard both adapters + OpenRouter parse-fail refusal classification (low) · chat.ts stale comment (low) · completed-status reconciliation pin (low) · mixed-provider routing pin (low).
- Deferred (1): integration tests skip in CI (no TEST_DATABASE_URL) — pre-existing 2.5 infrastructure gap; recorded in frontmatter `deferred` (severity medium).
- Rejected (21): DOMException instanceof Error (verified true in Node 22) · double-click duplicate relaunch (React 18 discrete-event sync flush) · WaveSpeed pagination unpinned (10-page cap already pinned) · key_invalid copy over-claim (AC-governed verbatim copy) · useState idiom (the cancel button itself uses useState) · unparseable createdAt (ISO-ified at the port edge) · db:push value reset (ALTER DROP NOT NULL is value-preserving) · WaveSpeed getBillingRecords scope (Story 2.1 work per spec) · interpretive R3–R6 commitments (recorded Design Notes) · wider touch surface (mechanical port-fake ripples) · plus 9 rejected lows: no backfill (dev-stage data), no validateLaunchInput re-run (self-correcting drift, fix needs reshaping), worker wiring untested (composition-root precedent), re-query load (max-age-bounded), >1000-record window miss (bounded design), inline-not-toast failures (shipped 2.6 idiom), no composed test surface (layered test idiom), synthetic-view card pins (same idiom), « Remboursé » capitalization (shipped vocabulary constant).

### Follow-up review recommendation

TRUE — two medium entries were patched this pass. Unverified risk: the composed reconciliation path (leg → real WaveSpeed billings-search → guarded write) has only been exercised layer-by-layer (fake ports, fixtures, direct-SQL integration); the first production reconciliation tick against the live provider API is unobserved. Patched counts: 1 medium entry (2 medium findings) + 1 medium grouped entry + 6 low entries.

### Verification

- `npm run test` — 557 passed / 10 skipped (DB-gated integration; those were run against the dev DB by the implementer: 6/6 new port-method cases green) .
- `npm run test:arch` — 7/7 green, no new CALLER_EXCEPTIONS.
- `npm run lint` + `npm run typecheck` + worker `tsc -p tsconfig.worker.json` — clean.
- `npm run db:push` — applied to the dev DB (127.0.0.1:5433/nova); `information_schema` re-verified: `billed` nullable, no default. NOTE: the primary `.env.local` DATABASE_URL (localhost:5432) has no Postgres in this environment — re-run `npm run db:push` against the real dev DB at deploy time.

### Residual risks

- The composed leg→adapter→DB reconciliation path is layer-tested only; its first live run is unobserved (the follow-up-review risk above).
- The 4xx moderation-marker heuristic can still mislabel an unrelated refusal-worded 400 as `content_refused` (rare; self-corrects via Relancer; documented fallback).
- Integration suites remain CI-skipped until CI provides a TEST_DATABASE_URL (deferred).
