---
title: 'Story 2.5 — Lancement serveur & cycle de vie des jobs'
type: 'feature'
created: '2026-10-04'
status: 'done'
baseline_revision: '44d9f1d66c2795551eafa2bac0e3a131a0b4ac4d'
review_loop_iteration: 1
followup_review_recommended: true
context: []
warnings: ['oversized']
deferred:
  - summary: >-
      The TEST_DATABASE_URL-gated integration suites (launch atomicity through
      store.launch, queue retention) never run in CI — the default workflow runs
      bare `npm test`, so the AD-4 anchor proof is skipped in the normal path.
    evidence: |-
      Pre-existing documented posture (spec-1-3 residual risk, same gap), not
      caused by Story 2.5; the suites pass when run explicitly against the
      disposable test database. Would be settled by adding TEST_DATABASE_URL to
      the CI workflow with a Postgres service container.
    location: >-
      .github/workflows/ci.yml
    severity: low
---

<intent-contract>

## Intent

**Problem:** Generation has no launch path — the Generate button is deliberately inert (Story 2.3), no `generations` table exists, nothing owns a running job, and outputs/references have nowhere durable to live. Until jobs are server-owned, nothing in the product can cost or preserve money.

**Approach:** AD-4 end to end: a launch server action uploads references to the private bucket, then enqueues a pg-boss generation job and inserts the `generations` row (status `queued`) in **one Postgres transaction** (pg-boss 12.36 `send(..., { db: fromDrizzle(tx, sql) })` over a Drizzle transaction — verified in node_modules). The worker decrypts the key (vault idiom), submits, polls the provider, streams status into the row, uploads outputs to Scaleway **before** marking `completed`, and a poll endpoint exposes row state to the UI. Cancel and a crash-recovery sweep close the machine. Créer gains a **minimal** server-state grid that restores on reopen (UX-DR19); the designed cards, job strip and toasts remain Story 2.6.

## Boundaries & Constraints

**Always:**
- Same-transaction enqueue+insert (AD-4): no row without its job, no job without its row. Exactly-once delivery assumed; generation jobs carry `{ generationId, keyId }` — keyId ONLY, never key material.
- Closed status machine `queued → running → completed | failed | cancelled`, enforced by a guarded transition (conditional UPDATE on current status); `billed` flag on every terminal state (cancelled included).
- Server recomputes the estimate with core `estimateGeneration` (AD-5 sole writer of `estimated_cost`) — the client value is never persisted. The row's estimate is frozen at insert.
- `billed` is set ONLY by a response `UsageCostReport` (Stories 2.5 = usage path; 2.7 = reconciliation). Adapter classification never sets it. Every terminal row carries `costSource ∈ {provider, estimated}`: `provider` when real cost came from usage/reconciliation, `estimated` otherwise (estimate stays the displayed truth, « estimé » chip).
- UI reads status ONLY from the `generations` row through the poll endpoint — never from provider APIs (AD-4). Signed GET URLs are minted per-request server-side, short TTL, never persisted, never logged; private bucket, no public ACLs (AD-9).
- Params validated with the adapter schema authority (`validateAgainstSchema`, core/providers/validate) before enqueue (AD-10).
- Plaintext keys exist only in the worker at call time (unwrap → decrypt → zeroize; vault idiom of `src/worker/handlers.ts`). Handlers never throw, re-check row existence, classify errors via `ProviderError`.
- Up to 10 jobs run concurrently — pg-boss work option `localConcurrency: 10` on the generation queue (solo, single node).
- Every new env read goes through `requireEnv`/`optionalEnv`; Scaleway env block already pinned in `.env.example` (SCALEWAY_S3_ENDPOINT/REGION/BUCKET/ACCESS_KEY_ID/SECRET_ACCESS_KEY).
- Drizzle conventions: snake_case plural table, UUIDv7-as-text PK, `user_id` NOT NULL cascade, `timestamptz` UTC; migration generated with `npm run db:generate`.

**Never:**
- No provider calls from the browser; no signed URL in any persisted/logged surface; no public bucket ACLs.
- No separate spend ledger (AD-5 — spend is derived, Epic 4); no WaveSpeed billing reconciliation (2.7); no Relancer button / failure UX polish (2.7); no job strip, designed five-state cards, toasts, or live polling UI (2.6). The 2.5 grid is deliberately minimal (state icon + French label, prompt excerpt, model, media, Cancel) and 2.6 restyles it.
- No `@aws-sdk/*` import outside `src/adapters/` (core import ban in tests/architecture.test.ts).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Happy launch | prompt non-empty + priced model + valid params + active key for the provider | Row `queued` + pg-boss job committed in the same tx; references uploaded to bucket and recorded on the row; button disabled while submitting, bar cleared on success; grid shows the queued card after refresh | Launch rejected with French message before any write |
| No active key for the model's provider | zero `active` api_keys rows for that provider | Rejected « Ajoutez une clé {provider} pour générer. » | No row, no job |
| Invalid input | empty prompt (>8000 chars cap), unknown field or out-of-range value vs schema, unpriced model | Rejected pre-enqueue with per-parameter French messages (`ParameterError`) | No row, no job |
| Worker runs job | row `queued` | Key decrypted → `submit` → row `running` (providerTaskId, startedAt) → poll loop (2 s images / 5 s videos, 30 min bound, row touched each poll) | Submit/Poll `ProviderError` → row `failed` with plain-French message; `billed=false`, `costSource=estimated` |
| Terminal completed | poll returns completed + outputs | Outputs downloaded (data: URL for OpenRouter images, provider URL for WaveSpeed) and uploaded to bucket FIRST; `outputs` jsonb `[{key, contentType, bytes}]` recorded; real cost from `usageCost` when present (`costSource=provider`, `billed=true`); then row `completed` | Upload failure → row `failed` (« Le résultat n'a pas pu être sauvegardé. »), money rules still applied |
| Stuck running (crash recovery) | row `running`, worker dead past the 35 min sweep threshold | Sweeper moves row to `failed` with `stale=true`, `costSource=estimated` — money possibly spent never unrecorded | pg-boss job already terminal-failed by `expire` (retryLimit 0); no double execution |
| Cancel queued | operator cancels a `queued` card | Row → `cancelled` immediately (`billed=false`), matching pg-boss job cancelled (found via `pgboss.job` query on `data->>'generationId'`, `cancelKeyJobs` precedent) | Idempotent no-op on terminal rows |
| Cancel running | operator cancels a `running` card | `generation-cancel` job enqueued (keyId only); worker calls `provider.cancel(taskId, key)` best-effort → row `cancelled`, `costSource=estimated`, `billed` unchanged (« remboursé » iff `billed=false` — sole displayed truth) | Provider cancel failure never blocks the row transition |
| Grid restore (UX-DR19) | tab closed mid-job, Créer reopened | Exact grid rendered from server state at page load; running jobs static (no announcement, no live region); completed media via per-request signed URLs | Rows listed by `createdAt` desc |
| OpenRouter synchronous image | submit resolves to synthetic `orimg-` id | Worker polls immediately (in-process handoff) and uploads base64 outputs before `completed` | Crash between submit and poll → stale sweep to `failed` (`costSource=estimated`) |

</intent-contract>

## Code Map

- `src/components/generate-button.tsx` -- EDIT. Inert `type="button"` (header comment pins Story 2.5 as the launch owner) — gains `onClick` → launch action, submit-pending disabled state, error display; balance gating (2.3) untouched.
- `src/components/parameter-chips.tsx` -- EDIT. State owner: lifts prompt + references state (currently local to PromptBar) so launch can collect prompt, `File[]` references, modelId, `effectiveParams(schema, values)` (exported ~L92); calls `router.refresh()` after a successful launch to re-render the server grid.
- `src/components/prompt-bar.tsx` -- EDIT. Becomes controlled (prompt/references props + change callbacks, rejections stay local); header comment updated — 2.5 owns the enqueue attachment.
- `src/core/cost/estimate.ts` -- READ (reuse). `estimateGeneration(model, params)` = sole writer logic; `FrozenEstimate {estimatedCost, pricedAt}` DTO pinned for the insert.
- `src/core/jobs/generation.ts` -- NEW core policy: closed `GenerationStatus`, `GenerationRow`/`GenerationView` DTOs, `LaunchInput` validation (prompt 1–8000 chars, references image-only + ≤4 slots + a NAMED BYTE CAP (e.g. 10 MB, rejected in French), model active+priced, `validateAgainstSchema`), transition guards `canTransition(from, to)` (THE machine encoding — the persistence adapter derives its SQL guards from it), money rules (`costSource`/`billed` mapping), crash-recovery copy (a dedicated duplicate-slot message distinct from the count copy). Unit-tested matrix.
- `src/core/jobs/registry.ts` -- EDIT (or sibling module): globalThis registry for the `GenerationsPort` (pattern of `__nova_jobs__`).
- `src/ports/generations.port.ts` -- NEW: `GenerationsPort { launch(input): Promise<{id}>; transition(id, event): Promise<void>; getForUser(id, userId); listForUser(userId): Promise<GenerationRow[]>; listStaleRunning(before: Date) }` — `event` closed vocabulary: `running{providerTaskId, at}` · `succeeded{outputs, usage}` · `failed{code, plainMessage, usage, stale?}` · `cancelled`.
- `src/ports/storage.port.ts` -- NEW: `StoragePort { put(key, body: Uint8Array, contentType): Promise<{bytes}>; signedGetUrl(key, {ttlSeconds}): Promise<string> }`.
- `src/adapters/persistence/schema.ts` -- EDIT: `generations` table — `id` (uuidv7 text PK), `userId` (cascade), `provider`, `providerModelId`, `modelLabel` (snapshot), `kind` (image|video|audio), `prompt`, `params` jsonb, `references` jsonb `[{slot, key, contentType, bytes}]`, `keyId`, `providerTaskId`, `status` (queued|running|completed|failed|cancelled), `billed` bool default false, `stale` bool default false, `costSource` ('provider'|'estimated', null), `estimatedCost` bigint mode number, `realCost` bigint null, `rawCostUsd` doublePrecision null, `isByok` bool null, `outputs` jsonb null `[{key, contentType, bytes}]`, `errorCode` text null, `errorMessage` text null, createdAt/startedAt/completedAt/updatedAt timestamptz. Index `(userId, createdAt desc)`; index `(status, updatedAt)` for the sweep. Migration via `npm run db:generate` (drizzle/0004_*.sql).
- `src/adapters/persistence/generations.ts` -- NEW: Drizzle `GenerationsPort` impl. `launch` = `db.transaction` → insert row → `boss.send(GENERATION_QUEUE, {generationId, keyId}, { db: fromDrizzle(tx, sql) })` (import from drizzle-orm + pg-boss `fromDrizzle`; queue send helper exported by the queue adapter — adapter→adapter import precedent: pg-boss-queue.ts imports persistence/db). `transition` = guarded conditional UPDATE whose WHERE clauses are DERIVED from the core transition table (ONE encoding of the closed machine — never a hand-copied status list; `queued → completed` must be impossible). Registered in `register.ts`.
- `src/adapters/queue/pg-boss-queue.ts` -- EDIT: `GENERATION_QUEUE` ("generation": retryLimit 0, expireInSeconds 2400, deleteAfterSeconds 600) + `GENERATION_CANCEL_QUEUE` ("generation-cancel": key-job-style short options); export a transactional send helper; `startGenerationWorker(handlers)` with `boss.work(..., { batchSize: 1, localConcurrency: 10 }, ...)`; BOTH new queues validate their payload shape at the worker edge with a runtime guard (the `isBalanceJobOutput` idiom — a malformed job degrades to a logged no-op, never a shapeless handler call).
- `src/worker/handlers.ts` -- EDIT: `createGenerationHandler(deps: {store?, storage?, masterKey, ...})` + `createGenerationCancelHandler` — vault idiom (unwrap→decrypt→zeroize), never throw, row re-check, poll loop with named constants, output download+upload-before-completed, cost mapping; provider port via `getProviderPort(provider)`. After the `running` transition, the handler re-checks the row: if it is no longer `running` (operator cancelled during the in-flight submit), it attempts `port.cancel(taskId, key)` best-effort before aborting — a submitted task never keeps running unrecorded. Outer catch marks internal crashes `code: null` (the port's own comment: null = internal failure), never `provider_error`.
- `src/worker/index.ts` -- EDIT: register storage + generations ports, `startGenerationWorker`, crash-recovery sweeper (`setInterval` 60 s) covering BOTH stuck states — stuck-`running` (`listStaleRunning(now−35min)`) AND stuck-`queued` (see Design Notes: terminal-or-absent pg-boss job beyond the 45 min threshold → `failed`+`stale`+`estimated`, a live `created` backlog job is never falsely failed) — graceful stop covers both.
- `src/adapters/storage/scaleway.ts` -- NEW: `@aws-sdk/client-s3` S3Client (endpoint/region/credentials from `requireEnv`) + `@aws-sdk/s3-request-presigner` for GET-only presigns. Add both deps to package.json (versions current at install — verify Node ≥22 compat).
- `src/adapters/persistence/register.ts` -- EDIT: also registers StoragePort + GenerationsPort (stays the single already-exception module — no new boundary opening).
- `src/app/actions/generations.ts` -- NEW ("use server", `ActionResult<T>` idiom of actions/keys.ts, side-effect register imports): `launchGenerationAction` (upload references via StoragePort, core launch, `revalidatePath("/creer")`), `cancelGenerationAction(id)`.
- `src/app/api/generations/route.ts` -- NEW: authenticated GET (idiom of api/keys/route.ts: 401 `NextResponse.json` when no session) → `GenerationView[]` from the row; signed URLs minted per request for completed outputs.
- `src/components/generation-grid.tsx` (+ cancel client button) -- NEW: minimal server-rendered grid on Créer (page EDIT: below the composer): five states as icon + French label, prompt excerpt, model, media (`<img>` for images, `<video controls>` for video — kind/contentType decides, capped height) on completed only, Cancel on queued/running (client button SURFACES a failed action with a French role=alert and catches the promise); static render, no aria-live, no announcement. NO dead duplicate money helper — one money mapping (`generationMoneyLabel`) only.
- `src/core/jobs/generation.ts` `listGenerationViews` -- bounded read: LIMIT the grid/poll listing (e.g. 50 newest rows) and mint the completed rows' signed URLs in PARALLEL (a storage outage still degrades one card only).
- `tests/architecture.test.ts` + `eslint.config.mjs` -- EDIT: extend `CALLER_EXCEPTIONS` (pattern #4: api route + actions) for the new surfaces; keep every other rule green.
- Tests -- `tests/generation-core.test.ts` (policy matrix), `tests/worker-generations.test.ts` (handler matrix, fake ports — worker-handlers idiom), `tests/generations-launch.integration.test.ts` (TEST_DATABASE_URL-gated, queue-retention idiom: same-tx row+pgboss.job), `tests/generation-grid.test.tsx` + mount (SSR pins + cancel wiring, `// @vitest-environment happy-dom` docblock), `tests/generations-route.test.ts` (401 + shape).
- `src/core/references/slots.ts` -- READ: `REFERENCE_SLOTS` ids for the `references` jsonb slot field.

## Tasks & Acceptance

**Execution:**
- `src/adapters/persistence/schema.ts` + `npm run db:generate` -- EDIT: `generations` table + migration BEFORE anything else (file-first convention). -- Single source of the row shape (AD-4/AD-9/AD-5 columns).
- `src/core/jobs/generation.ts` + `src/ports/generations.port.ts` + registry -- NEW: closed vocabulary, validation, transitions, money rules, pure and unit-tested first. -- Core policy pinned before mechanics.
- `src/ports/storage.port.ts` + `src/adapters/storage/scaleway.ts` + package.json deps + `register.ts` -- NEW: private-bucket put + presigned GET only. -- AD-9 infra behind a port.
- `src/adapters/persistence/generations.ts` + `src/adapters/queue/pg-boss-queue.ts` -- NEW/EDIT: transactional launch (fromDrizzle), guarded transitions, generation + cancel queues, `startGenerationWorker` (localConcurrency 10). -- The AD-4 mechanics.
- `src/worker/handlers.ts` + `src/worker/index.ts` -- EDIT: generation + cancel handlers, stale sweeper, composition-root wiring. -- Worker owns every provider call and every plaintext key.
- `src/app/actions/generations.ts` + `src/app/api/generations/route.ts` -- NEW: launch + cancel actions, poll endpoint (row reads only). -- The authenticated web surfaces.
- `src/components/{parameter-chips,prompt-bar,generate-button,generation-grid}.tsx` + creer page -- EDIT/NEW: state lift, wired button, minimal restore grid. -- The observable surface of this story.
- `tests/architecture.test.ts` + `eslint.config.mjs` -- EDIT: new caller exceptions, mirrored. -- Boundaries stay enforceable.
- `npm run test` + `npm run test:arch` + `npm run lint` + `npm run typecheck` + gated `TEST_DATABASE_URL` integration -- keep green. -- Conventions + boundary + transaction proof.

**Acceptance Criteria:**
- Given a launch fires, when its transaction commits, then exactly one pg-boss generation job and one `queued` row exist atomically — a forced failure inside the transaction leaves neither (integration proof).
- Given a running job, when the worker reaches a terminal state, then the row transition respects the closed machine (`canTransition`), and on `completed` the outputs exist in the bucket with recorded durable keys BEFORE the row reads `completed`.
- Given any terminal row, then `billed` reflects only response usage (never adapter classification) and `costSource` is `provider` only when real cost was recorded, `estimated` otherwise.
- Given a tab closed mid-job, when Créer reopens, then the grid restores from server state at page load, running jobs rendered statically with no announcement, and completed media loads through short-TTL signed URLs minted per request.
- Given a worker crash leaves a `running` row past the sweep threshold, when the sweeper runs, then the row becomes `failed` with `stale=true` and `costSource=estimated`.
- Given a cancel on a queued or running job, then the row lands `cancelled` with `billed` as the sole displayed truth (« remboursé » iff `billed=false`), the queued pg-boss job is cancelled, and re-cancelling is a no-op.
- Given any UI status read, then it originates from the `generations` row via the poll endpoint, never from a provider API.

## Design Notes

- **Reference → provider params (bounded):** references are uploaded to the bucket and recorded on the row ALWAYS (reproducibility, UX-DR10 record panel). They are injected into provider `params` ONLY if the model's `ParameterSchema` (AD-10 authority) declares an image-input field; today's synced schemas declare none, so injection is a recorded no-op (same deferral family as 2.4's model-change graying). The worker mints short-TTL signed GET URLs for the injection when it applies. A launch with references and no declared field still succeeds — references ride along recorded.
- **Timing constants (named, in core):** poll interval 2 s (image) / 5 s (video); in-handler bound 30 min then `failed`; sweeper interval 60 s, stuck-`running` threshold `updatedAt < now − 35 min`; STUCK-`QUEUED` threshold 45 min — a queued row whose pg-boss generation job is TERMINAL (`failed`/`cancelled` — `expire` kills a fetched-but-unprocessed job) or ABSENT (retention-swept) past that threshold → `failed` + `stale=true` + `costSource=estimated` (the submit may have landed — money possibly spent is never silently unrecorded); a job still `created` past the threshold is LEFT ALONE (created jobs never expire — a backlog behind the 10-concurrent cap is legitimate). Detection rides the `pgboss.job` query on `data->>'generationId'` (the `cancelGenerationJobs` precedent) exposed through the queue adapter. pg-boss `expireInSeconds: 2400` backs the same semantics (AD-4). Signed-URL TTL 300 s.
- **Reference uploads & rollback:** uploads precede the insert by necessity (files are not rows) — a transaction rollback can orphan the uploaded objects; accepted residual (private bucket, no operator surface; a compensation delete would add a `StoragePort.delete` surface for a rare path).
- **Money map (AD-5/AD-6, 2.5 scope):** `UsageCostReport` present at terminal → `realCost=costMicroUsd`, `rawCostUsd`, `isByok`, `costSource=provider`, `billed=true`. Absent → `realCost=null`, `costSource=estimated`, `billed=false`. WaveSpeed reconciliation (2.7) may later flip both — the row is the sole money truth. Cancelled rows stay 2.7 reconciliation targets AND still carry `costSource=estimated` (the contract's Always: every terminal row carries one).
- **Key selection:** the most recently created `active` api_key for the model's provider (deterministic; solo operator).
- **Balance race:** the button's client gating (2.3) stays the only pre-launch balance check; a provider-side insufficient balance surfaces as a translated failed row — no server-side balance re-check in 2.5.
- **Grid minimalism (2.6 boundary):** card = state icon + French label (« File d'attente · En cours · Terminé · Échoué · Annulé »), prompt excerpt (~80 chars), model, mono cost (estimate until real), Cancel on queued/running; media only when completed. No strip, no toasts, no live region, no Relancer.
- Output object key convention: `generations/{userId}/{generationId}/{index}.{ext}`; `bytes` from the downloaded body; `contentType` from the response header (fallback by extension).

## Verification

### 2026-10-04 — Auto Run Result (after review pass 2)

Status: done

### Summary

Story 2.5 delivered end to end: the `generations` table (+ migration 0004), the core generation policy module (`src/core/jobs/generation.ts` — the ONE machine encoding that the adapter's SQL guards derive from, the single money mapping `moneyFromUsage`, launch validation with the AD-10 schema authority, the 10 MB/8000-char caps, the French copy, the named timing constants, the dual crash-recovery sweep), the ports/registries, the Drizzle `GenerationsPort` with the same-transaction launch (`sendGenerationJobInTransaction` over pg-boss 12.36 `fromDrizzle(tx, sql)` + the null-jobId guard) and guarded transitions, the generation/generation-cancel queues (payload shape guards, `localConcurrency: 10`), the Scaleway StoragePort adapter (lazy env, PUT + GET-only presign), the worker handlers (vault idiom, never-throw, outputs uploaded BEFORE `succeeded`, cancel-during-submit race closed, code:null for internal crashes), the crash-recovery sweeper (stuck-running 35 min AND stuck-queued 45 min with a terminal/absent pg-boss job check), the launch/cancel server actions, the poll endpoint, and the minimal static restore grid with the wired Generate button.

### Files changed

- `drizzle/0004_sleepy_prism.sql` + snapshot + journal -- NEW: the `generations` table (27 columns, user_id cascade, money columns, references/outputs jsonb, two indexes).
- `src/core/jobs/generation.ts` -- NEW: the core policy (machine, money, validation, sweep, display mappings, timing constants).
- `src/core/providers/validate.ts` -- EDIT: `effectiveParams` moved to core (the server recomputes the same record).
- `src/core/shared/uuid.ts` + `src/adapters/auth/uuid-v7.ts` shim -- NEW/EDIT: core-minted UUIDv7 ids.
- `src/ports/{generations,storage}.port.ts`, `src/ports/jobs.port.ts`, `src/ports/key-store.port.ts` -- NEW/EDIT: the contracts (+ `findActiveKeyIdByProvider`, id-only launch key resolution).
- `src/adapters/persistence/{schema,generations,key-store,register}.ts` -- EDIT/NEW: the table, the Drizzle port (same-tx launch, guarded transitions, LIMIT 50), the key-id lookup, the registrations.
- `src/adapters/queue/pg-boss-queue.ts` -- EDIT: the two new queues, the transactional send, the work registrations, `cancelGenerationJobs`/`getGenerationJobState`.
- `src/adapters/storage/scaleway.ts` -- NEW: the Scaleway adapter (lazy env, private-bucket put + presigned GET).
- `src/worker/{handlers,index}.ts` -- EDIT: the generation + cancel handlers (vault idiom, bounded poll loop, uploads-before-succeeded, cancel race), the sweeper interval + resilient stop chain.
- `src/app/actions/generations.ts`, `src/app/api/generations/route.ts` -- NEW: the authenticated launch/cancel actions (French error mapping, joined parameter messages, Buffer-based base64 decode) and the poll endpoint.
- `next.config.ts` -- EDIT: `serverActions.bodySizeLimit: '14mb'` (the named 10 Mo reference cap must be reachable).
- `src/components/{parameter-chips,prompt-bar,generate-button,generation-grid,generation-cancel-button}.tsx` + `creer/page.tsx` -- EDIT/NEW: the controlled lift, the wired button (submitting/error), the `<video>` branch, the cancel button surfacing failures + refreshing, the grid below the composer.
- `tests/…` (12 new suites + updates) + `tests/architecture.test.ts` + `eslint.config.mjs` -- NEW/EDIT: the full matrix coverage + the mirrored boundary exceptions (#6).

### Review findings breakdown

- Pass 1: 36 findings — 1 bad_spec (stuck-queued crash recovery) → spec amendment + full re-derivation; 6 medium patch groups folded into the amendment; 5 low patches folded; 8 rejects; 6 false; 1 defer (CI gating of the integration suite).
- Pass 2: 32 findings — 4 high (the re-derived machine had lost `queued → failed`, silently no-oping every submit failure and the sweep through the real adapter) + 8 medium + 16 low, ALL routed patch and applied (machine fix + integration sweep proof, cancel stale-read re-branch + enqueue guard, cancelled rows carry costSource=estimated, next.config bodySizeLimit, cancel refresh, prompt maxLength, joined parameter messages, Buffer base64 decode, null-schema guard, single boss close, tightened asserts, wired-launch mount test, page-with-row test); 4 false (audio unreachable, cancel-surface/grid-exactness epic-split readings); 5 carried rows from pass 1.

### Follow-up review recommendation

Recommended: true — a high-severity machine fix was patched in pass 2. Specific unverified risk: `serverActions.bodySizeLimit: '14mb'` is a framework config with no automated test (a wrong Next 16 config key would silently restore the 1 MB default); a live run with a >1 MB reference would settle it. The real-browser launch/cancel pass and the live-provider/bucket end-to-end run remain outstanding manual checks.

### Verification performed

- `npm run test` — 456 passed / 8 skipped (all skips are TEST_DATABASE_URL-gated integration suites), 51 files.
- `npm run test:arch` — 7 passed; `npm run lint` — clean; `npm run typecheck` — clean.
- `TEST_DATABASE_URL=… npm test -- tests/generations-launch.integration.test.ts` — 4/4: same-tx row+job, forced failure through `store.launch` leaves neither, queued→completed structurally impossible, AND the stuck-queued sweep landing `failed`+`stale` through the real guarded adapter.
- I/O matrix audit: all 10 rows covered by tests that ran and passed (launch wiring incl. the mounted click, no-key/invalid-input rejections, worker run + terminal completed + money map, crash recovery incl. stuck-queued, both cancel paths, grid restore incl. the page render with a row, OpenRouter data: URL outputs).
- `npm run dev` manual check not run — requires live DB, keys and bucket credentials (no human available); documented residual.

### Residual risks

- `serverActions.bodySizeLimit` is framework config, untested — a live >1 MB reference run would verify it.
- The real pg-boss `expire` interplay and the 60 s sweeper interval in `worker/index.ts` are composition wiring without a dedicated test (the sweep logic itself is tested unit + integration).
- A rolled-back launch can orphan reference objects on the private bucket (accepted residual, Design Notes).
- The end-to-end run against real WaveSpeed/OpenRouter + Scaleway, and a real-browser launch/cancel/grid pass, remain for whoever next runs the app with live data.
- Pre-existing (outside this diff): the gated integration suites never run in CI (spec-1-3 recorded posture).

### Verification

**Commands:**
- `npm run db:generate` -- expected: migration `drizzle/0004_*.sql` emitted, `npm run db:push` applies clean on a disposable DB.
- `npm run test` -- expected: all suites pass including the new generation policy/handler/grid/route tests; integration suite skipped without `TEST_DATABASE_URL`, run explicitly with `TEST_DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/nova npm test -- tests/generations-launch.integration.test.ts` (same-tx row+job atomicity, forced-tx-failure proof).
- `npm run test:arch` -- expected: 7+ green, no new boundary exception beyond the mirrored route/action entries.
- `npm run lint` / `npm run typecheck` -- expected: clean.

**Review-mandated tests (must exist and pass):**
- Scaleway adapter (mocked `@aws-sdk/client-s3` + `s3-request-presigner`, stubbed `SCALEWAY_*` env): `put` issues PutObject with the right bucket/key/contentType/body and returns `byteLength`; `signedGetUrl` presigns a GET with the TTL passthrough; env reads are LAZY (import never requires credentials); env names match `.env.example`.
- Queue-adapter layer (mocked PgBoss, `queue-balance.test.ts` idiom): `createQueue` options for both new queues; `sendGenerationJobInTransaction` sends `GENERATION_QUEUE` with `{generationId, keyId}` ONLY + pinned options; `enqueueGenerationCancel` payload keyId-only; `startGenerationWorker` registers `batchSize: 1, localConcurrency: 10` and hands the handler `[{jobId, payload}]`; payload shape guards.
- Integration atomicity THROUGH the production path: a forced failure INSIDE `store.launch` (e.g. vi.mock of the send helper via `importOriginal`, or a DB-level failure) leaves NEITHER the row NOR the `pgboss.job` row.
- Action module (`tests/generations-actions.test.ts`, `keys-actions.test.ts` idiom): unauthenticated → `SESSION_EXPIRED`; `LaunchValidationError`/`LaunchParametersError` surface their French messages (not the generic copy); unexpected → generic; success returns data (+ revalidatePath); cancel maps `GenerationAccessError`.
- Stuck-queued recovery: sweeper test for terminal/absent-job queued rows → `failed`+`stale`+`estimated`, and a live `created` job is spared.
- Closed-machine single encoding: the adapter derives its guards from the core table (test pins queued→completed impossible through `transition`).

**Manual checks (if no CLI):**
- No live provider/bucket credentials available unattended: the end-to-end worker run against real WaveSpeed/OpenRouter + Scaleway remains an outstanding manual pass for whoever runs the app with live data (same precedent as 2.3/2.4 residual risks).

</intent-contract>

## Spec Change Log

### 2026-10-04 — Review pass 1 (bad_spec loopback: crash-recovery coverage)

- **Triggering finding:** [medium] stuck-queued crash-recovery hole — the sweeper recovers `running` rows only; a process death between the pg-boss job fetch and the `running` transition (deploy kill, OOM, graceful:false stop) leaves the row `queued` forever while the provider submit may already have landed (money possibly spent, never recorded; card stuck « File d'attente » with only manual cancel as escape).
- **What was amended (outside the intent-contract):** Code Map + Design Notes + Verification — the crash-recovery contract now covers stuck-`queued` rows (terminal-or-absent pg-boss job beyond a 45 min threshold → `failed` + `stale` + `costSource: estimated`, never a live `created` backlog job), the closed machine has ONE encoding (SQL guards derived from the core transition table, `canTransition` used, never a hand-copied status list), the cancel-during-submit race is closed (post-transition status re-check + best-effort `port.cancel`), video outputs render `<video>`, references carry a byte cap, and the review's test obligations (Scaleway adapter, queue-adapter layer, `store.launch` forced-failure proof, action module) are pinned in Verification.
- **Known-bad state avoided:** a launch whose worker dies mid-submit leaving a permanently queued row and a possibly-billed provider task with no record — the exact "money possibly spent is never silently unrecorded" violation this story exists to prevent.
- **KEEP instructions (must survive re-derivation):** the overall architecture and its green tests — core policy module (`src/core/jobs/generation.ts`) + ports/registries + `launch` = `db.transaction` + `sendGenerationJobInTransaction` (`fromDrizzle`) with the null-jobId guard; guarded conditional-UPDATE transitions with the core money mapping (`moneyFromUsage`); worker handlers' vault idiom (unwrap → decrypt → zeroize) and never-throw posture; outputs uploaded BEFORE the `succeeded` transition; `localConcurrency: 10`; stale sweeper shape (interval + threshold constants in core); minimal static grid (no aria-live, « Remboursé » iff `billed=false`); controlled PromptBar lift; the four named timing constants; core-minted UUIDv7 ids via `core/shared/uuid` (adapter shim); pg-boss 12.36 `send(..., { db: fromDrizzle(tx, sql) })` is the verified AD-4 mechanism.

## Review Triage Log

### 2026-10-04 — Review pass
- verdicts: 36 findings — high 0, medium 8, low 22, false 6, maybe-false 0
- findings:
  - `[medium]` `[bad_spec]` Stuck-queued crash-recovery hole (blind) — sweeper covers `running` only; process death between job fetch and the `running` transition (deploy kill/OOM) leaves the row queued forever, possibly-billed task unrecorded — spec amendment before re-derivation (see Change Log).
  - `[medium]` `[patch→folded]` Dual encoding of the closed machine (blind) — core `canTransition` forbids queued→completed but the adapter's `succeeded`/`failed`/`cancelled` guards allow `inArray(["queued","running"])`; `canTransition` never called in production — verified in source; amendment: guards derived from the core table.
  - `[medium]` `[patch→folded]` Video outputs render as `<img>` (blind) — completed video generations produce broken media in the restore grid; video is a supported launch (catalog search includes video rows) — amendment: `<video controls>` branch.
  - `[medium]` `[patch→folded]` Cancel-during-submit race (edge) — the `running` transition no-ops on a cancelled row, the poll loop aborts, and NO remote stop happens: the provider task runs on while the row displays « Remboursé » — amendment: post-transition status re-check + best-effort `port.cancel`.
  - `[medium]` `[patch→folded]` Scaleway adapter ships with zero verification (verification-gap, pre-verified) — every consumer test mocks StoragePort; a config regression fails every launch with generic copy while all suites stay green — amendment: mocked-SDK adapter test pinned in Verification.
  - `[medium]` `[patch→folded]` Generation + cancel queue-adapter layer untested (verification-gap, pre-verified) — send options, transactional send, work registrations (`localConcurrency: 10`) and payload mapping unpinned; a wiring regression leaves rows queued forever silently — amendment: mocked-PgBoss test extension pinned in Verification.
  - `[medium]` `[patch→folded]` Atomicity proof never calls `store.launch` (verification-gap pre-verified + intent D5) — the forced-failure test re-implements the transaction; the anchor's rollback is proven by replica, not by the production path — amendment: integration case through `store.launch` with a forced send failure.
  - `[low]` `[reject]` Orphaned references on rollback (blind + edge ×2 + intent) — uploads precede the tx and a rollback orphans bucket objects — rare failure path, negligible harm (private bucket, no operator surface), and the smallest fix adds a `StoragePort.delete` public surface → not patch-grade; recorded as accepted residual in Design Notes.
  - `[low]` `[reject]` Poll endpoint has no consumer (blind + intent D3) — true today, but the intent itself assigns live tracking to Story 2.6 (« Suivi live — job strip… »); the 2.5 grid reads the row at page load (AC 3 delivered) and the endpoint lands for 2.6's consumer — the epic split, not this diff, excludes it.
  - `[low]` `[patch→folded]` `listForUser` unbounded + serial presigning (blind + edge) — amendment: LIMIT + parallel minting.
  - `[low]` `[patch→folded]` Cancel rejection swallowed in the UI (blind + edge) — no `.catch`, no operator feedback on a failed cancel — amendment: surfaced French error, promise caught.
  - `[low]` `[patch→folded]` No byte cap on reference uploads (blind) — amendment: named cap constant + rejection copy.
  - `[low]` `[patch→folded]` Duplicate-slot rejection shows the count copy (blind) — unreachable from the shipped client (slots are single-reference) but the server action is callable — amendment: dedicated copy.
  - `[low]` `[patch→folded]` Queue payloads accepted by bare cast (blind) — the file's own balance path ships a runtime shape guard; both new queues get one.
  - `[low]` `[patch→folded]` `generationMoneyMicros` dead, untested, semantically divergent (blind) — delete.
  - `[low]` `[patch→folded]` Outer catch classifies internal crashes as `provider_error` (verification-gap other) — the port's own comment says `null` for internal failures.
  - `[low]` `[reject]` Unbounded output download into memory (edge) — real only at video scale; streaming-cap hardening exceeds a direct correction; transient memory on a solo node — rejected, recorded residual.
  - `[low]` `[patch→folded]` Missing final newlines (blind) — 3 files.
  - `[low]` `[patch→folded]` Generation action module never executed by any test (verification-gap, pre-verified) — session denial + French error mapping unprotected — amendment: `tests/generations-actions.test.ts` pinned in Verification.
  - `[low]` `[defer]` Gated integration never runs in CI (verification-gap other) — pre-existing, documented posture (spec-1-3 residual), not caused by this story.
  - `[low]` `[reject]` Spec Code Map omits `pricedAt`/`touch`/`get` (blind) — the fix edits this build's spec; the sections are rewritten by this loopback anyway.
  - `[false]` `signedGetUrl` TTL unclamped (edge) — the only caller passes the core constant `SIGNED_URL_TTL_SECONDS = 300`; no reachable path mints a long TTL; AD-9 governs callers.
  - `[false]` Non-base64 `data:` URL decoded as base64 (edge) — the adapter contract (OpenRouter `b64_json`) produces base64 data URLs; no shipped producer emits another form.
  - `[false]` Cancel handler skips the remote stop on a running row (edge) — unreachable ordering: the action commits the `cancelled` transition BEFORE enqueueing the cancel job, so the handler observes `cancelled`.
  - `[false]` Reference-injection mechanism absent (edge) — today's synced schemas declare no image-input field; the no-op is the spec's recorded deferral (2.4 deferral family); a future capability story owns the mechanism.
  - `[false]` Sweeper vs the epic's « pg-boss `expire` sweep » mechanism (intent) — surface-anchoring: the observable contract (stuck rows recover to failed/stale/estimated) is delivered and tested; pg-boss `expire` (`expireInSeconds: 2400`) remains the job-level backstop that makes the sweeper's observation sound.
  - `[false]` `billed` untouched on provider-side cancellation (intent) — cancelled rows remain Story 2.7 reconciliation targets (the epic's own « mid-run cancels may still incur charges » rule is finalized there); the flag exists on every terminal state as the epic requires.

### 2026-10-04 — Review pass 2 (re-derivation review)
- verdicts: 32 findings — high 4, medium 8, low 16, false 4, maybe-false 0
- findings:
  - `[high]` `[patch]` The re-derived machine forbids `queued → failed` (blind + edge + verification-gap ×2) — `TRANSITIONS.queued` lost `failed`, so EVERY submit failure on a still-queued row (submit ProviderError, key_invalid, internal crash) AND the stuck-queued sweep no-op silently through the real guarded adapter (guard sources = `["running"]`); the contract's own I/O matrix requires « row queued → submit ProviderError → row failed » — FIX: add `failed` to `TRANSITIONS.queued`, update the unit pin, add the integration sweep case through the real adapter (carried into the patch list).
  - `[high]` `[patch]` Sweep untestable through the fake port (blind) — carried member of the group above; the fake records events unconditionally so the sweep tests cannot observe the guard.
  - `[high]` `[patch]` No test drives the sweep through the real guarded adapter (verification-gap, pre-verified) — carried member; integration sweep case required.
  - `[high]` `[patch]` Machine decision behind the gap (verification-gap other) — carried member of the group above.
  - `[medium]` `[patch]` `cancelGeneration` branches on a stale read (blind + edge) — a queued→running flip between the read and the transition routes the cancel down the queued branch: pg-boss job unrecoverable, no provider stop, action returns ok — FIX: branch on a post-transition re-read (the worker's cancel-race idiom).
  - `[medium]` `[patch]` Cancelled terminal rows never get `costSource` (blind + intent observation) — contradicts the contract's Always (« every terminal row carries costSource »); `patchFor("cancelled")` writes neither — FIX: `costSource: "estimated"` on the cancelled patch.
  - `[medium]` `[patch]` The 10 MB reference cap is unreachable over the wire (blind + edge ×2, claim verified) — Next's default `serverActions.bodySizeLimit` is 1 MB, so oversized references die framework-level with the generic copy, never the named French cap — FIX: `serverActions.bodySizeLimit: '14mb'` pinned in next.config with the tie-back comment.
  - `[medium]` `[patch]` The wired launch click is never executed by any test (verification-gap, pre-verified) — dropping `onLaunch` would revert the button to inert with all suites green — FIX: happy-dom mount test (click → action payload → clear + refresh).
  - `[low]` `[patch]` A successful cancel doesn't refresh the grid (blind) — FIX: `router.refresh()` on success.
  - `[low]` `[patch]` No client-side prompt cap (blind) — FIX: `maxLength` mirroring the core constant.
  - `[low]` `[patch]` `enqueueGenerationCancel` failure after the committed transition loses the stop permanently (edge) — FIX: catch + warn log (the v1 guard, restored).
  - `[low]` `[patch]` `LaunchParametersError.errors` computed but never consumed — only the first message surfaces (blind) — FIX: surface the joined list (the matrix's plural « messages »).
  - `[low]` `[patch]` Tautological assertions (blind) — `port.touched >= 0`, the scaleway env test asserting its own stubs, the lazy test asserting nothing — FIX: tighten each.
  - `[low]` `[patch]` Graceful stop double-closes the shared boss (blind) — second `boss.stop({close:true})` can reject inside the SIGTERM chain — FIX: close once.
  - `[low]` `[patch]` Per-character base64 decode on the server (blind) — FIX: `Buffer.from(base64, "base64")`.
  - `[low]` `[patch]` Latent null-schema cast in the launch path (verification-gap other) — unreachable with both shipped adapters — FIX: reject a model without a schema in French instead of casting.
  - `[low]` `[patch]` Créer page → grid restore unverified with rows (verification-gap, pre-verified) — FIX: one page-render case registering a queued row.
  - `[low]` `[reject]` Submit-success → DB-failure loses a submitted task (blind) — narrow DB-failure window; the row lands terminal-failed (operator never stuck) and 2.7 reconciliation owns the money — fix would thread taskId into the outer catch for a race not demonstrated.
  - `[low]` `[reject]` No DB-level CHECK on status/kind/cost_source (blind) — the single app-layer encoding is the guarded contract; a CHECK is a new migration surface for no demonstrated harm.
  - `[low]` `[reject]` Spec « Money map » bullet duplicated (blind) — the fix edits this build's spec; the duplication is corrected as finalization housekeeping.
  - `[low]` `[reject]` Post-completed downloads can outlive the stale threshold (edge) — needs a >35-minute silent download+upload phase; not demonstrated.
  - `[low]` `[reject]` A later output upload failure orphans earlier uploads (edge) — same accepted residual family as the pass-1 orphan rejection (private bucket, no operator surface).
  - `[low]` `[reject, carried]` Poll endpoint consumer-less (intent D2) — same location and claim as the pass-1 row; verdict and route carried: Story 2.6 owns the live consumer.
  - `[low]` `[reject, carried]` Production-path evidence limited + e2e manual (intent D5) — carried: the atomicity proof now runs through `store.launch` (pass-1 fix applied); the live-credential run remains the documented manual residual.
  - `[false]` Audio half-modeled (blind) — no synced catalog row carries the audio modality and Créer lists image models only; the vocabulary member is unreachable in 2.5 (provider.port's closed GenerationKind).
  - `[false, carried]` Sweeper vs « pg-boss expire sweep » mechanism (intent D1) — carried from pass 1: the observable contract is delivered; `expire` stays the job-level backstop.
  - `[false]` Cancel surface « card or job strip » (intent D3) — the card path is delivered and mount-tested; the strip is Story 2.6 by the epic's own split.
  - `[false]` « The exact grid restores » (intent D4) — under the boundary-split reading the faithful server-state render qualifies; the minimal card is SSR-pinned.
- actions: all patch entries re-engaged with the implementation subagent (run 58011168); rejects carry their refutations above; the two carried rows keep pass-1 verdicts.
