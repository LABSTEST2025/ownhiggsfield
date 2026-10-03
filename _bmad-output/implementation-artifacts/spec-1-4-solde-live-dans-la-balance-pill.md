---
title: 'Live balance in the balance pill'
type: 'feature'
created: '2026-10-03'
status: 'done'
review_loop_iteration: 0
followup_review_recommended: true
baseline_revision: 'fd6a5fd341540822ad0e98ad1326fe0110d44e6d'
context:
  - '{project-root}/_bmad-output/implementation-artifacts/epic-1-context.md'
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** The operator connects keys (Story 1.3) but never sees the money behind them outside the panel's test flow. Story 1.4 delivers the always-visible live balance pill in the Top bar (FR-3): the provider balance of the connected key, French-formatted, with the no-balance fallback and the low-balance warning — read through the worker per AD-3 and never persisted per AD-10 (one read path).

**Approach:** A new `key-balance` pg-boss queue (payload `{ keyId }` only — no key material, no new exceptions to the transit rule). A core function `balanceSnapshot(userId)` (core/keys) picks the operator's most recently added **active** key (ownership-scoped), enqueues one balance job through the JobsPort, waits (bounded, server-side) for the job result, and maps it to a closed `BalanceView` vocabulary. The worker's balance handler decrypts (the only decrypting process), calls the existing provider adapter `getBalance()`, and **returns the outcome as the job output** (verified: pg-boss v12 records a batch-1 work handler's return value in `pgboss.job.output`) — the web reads it with `boss.getJobById` through the JobsPort; the row is swept by retention (transient infra transit, same reading as the 1.3 ingest payload; no domain table ever holds a balance). A new client `BalancePill` replaces the Top-bar placeholder and renders the four states; it links to `/` where the Key panel lives.

## Boundaries & Constraints

**Always:**
- Balance is fetched by `getBalance()` executed in the **worker** (AD-3): the web never decrypts, never calls providers, never holds key material; the balance job carries `keyId` only. Every decrypt is logged via `vaultAccessMeta` (jobId/keyId/userId, no material); `zeroize` in a `finally`.
- Balance is **never persisted** (AD-10): no column, no table, no domain write of the value. The result lives only in `pgboss.job.output` under a short retention (`deleteAfterSeconds`), swept like every other terminal balance job — the documented infra-transit reading, never a domain record.
- One read path: the ONLY code path producing a balance is core/keys `balanceSnapshot` → worker handler → adapter `getBalance()`. (Story 1.3's test handler keeps discarding its value — unchanged.)
- Hexagonal boundary: the JobsPort grows (`enqueueKeyBalance` returning the job id, `getBalanceJobResult` returning a closed shape); core never imports pg-boss; no new scoped eslint/arch-test exceptions are expected (balance worker code lives inside the already-excepted `src/worker/index.ts` composition root; the new server action lives in the already-excepted `src/app/actions/keys.ts`).
- Pill UI per UX-DR4/§4.4: always visible on every surface, mono 12 px (`font-mono text-xs`), `bg-surface` + 1 px `border-border` + `rounded-control`, success dot 7 px; money formatted by `formatUsd` (French, USD). Low balance = `{colors.status-warning}` + icon + **label** (never color-only); every state carries a French `title` tooltip. Focus ring 2 px accent, `prefers-reduced-motion` honored, transitions 150–200 ms.
- The pill opens the Key panel on click from any surface: a `Link` to `/` (the protected landing = Connect / Clés surface).
- Low-balance threshold is a **named core constant**: `LOW_BALANCE_THRESHOLD_MICRO_USD = 1_000_000` (1,00 $) in `src/core/keys/balance.ts` — planning left the value open; this story pins the default and the constant makes it reviewable.

**Never:**
- No balance persisted anywhere in the domain schema; no new table/column/migration (db:generate must show no drift).
- No spend-limit display, no spend-to-date in the pill (Dépenses surface, later epics; AD-10 forbids a derived "remaining" beyond the provider-reported balance).
- No client-side provider calls, no plaintext key outside the worker, no raw provider bodies in messages, no raw `console.*`.
- No per-key balance rows in the Key panel list (§4.8 row-level balance is a later concern; this story scopes the pill only), no nav changes, no new top-bar destinations.
- No polling of the provider outside the job; no background daemon refreshing balances (the pill refreshes on a fixed client interval while the page is visible).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Live balance | Active key, provider exposes a balance; pill renders | Success dot 7 px + mono 12 px « 12,40 $ » (`formatUsd`), surface + 1 px border; tooltip « Solde · {provider} · {label} » | None expected |
| No balance exposed | Active key, `getBalance()` returns `balanceMicroUsd: null` (OpenRouter uncapped key, WaveSpeed without figure) | « — » + tooltip « Solde non exposé par ce fournisseur » | Not an error — distinct from the unavailable state |
| Low balance | Balance < `LOW_BALANCE_THRESHOLD_MICRO_USD` | Warning color + ⚠ icon + « Solde bas » label + tooltip; still a Link to `/` | Never color-only |
| No active key | All keys pending/failed, or none | « — » + tooltip « Connectez une clé pour consulter votre solde » (current placeholder copy) | No job is enqueued |
| Fetch failure / timeout | Provider 5xx/network, or job result not terminal within the bounded wait | « — » + tooltip « Solde temporairement indisponible — réessayez dans un instant » | Retryable; next client refresh retries; job completes with classified code (handler never throws) |
| Key deleted mid-flight | Row gone when the balance job runs | Handler aborts, returns a `deleted` outcome; the action maps it to « no-key » | No resurrect, no error surface |
| Key revoked since test | `getBalance()` classifies `key_invalid` | « — » + unavailable tooltip (the key row itself still shows its stored status; row state is NOT rewritten by the balance path) | Classification logged, no raw body |
| Unauthenticated call | `balanceSnapshotAction()` without session | `{ ok: false, error: SESSION_EXPIRED }` | No key data leaks |
| Refresh cadence | Page open | Pill calls the action on mount then every `PILL_REFRESH_INTERVAL_MS` (60 000) while visible | A slow/failed refresh never blocks navigation (action errors keep the last state, then retry) |

</intent-contract>

## Code Map

Continuity from spec-1-3 (status: done): ingest → wrap → keyId-only test flow; ports/registries registered by side-effect imports (`src/adapters/persistence/register.ts`, imported from `src/app/layout.tsx` AND `src/app/actions/keys.ts`); pg-boss v12 adapter with lazily-started `getBoss()` (rejected-promise cache reset already handled).

- `src/ports/jobs.port.ts` -- EDIT: add `KeyBalanceMessage { jobId, payload: { keyId } }`, `BalanceJobHandler`, the closed job-output vocabulary `BalanceJobOutput = { kind: "balance"; balanceMicroUsd: MicroUsdInt | null } | { kind: "error"; code: ProviderErrorCode } | { kind: "deleted" }`, a closed read shape `BalanceJobResult = { state: "pending" } | { state: "done"; output: BalanceJobOutput } | { state: "lost" }`, and two `JobsPort` methods: `enqueueKeyBalance(keyId): Promise<string | null>` (returns the job id) and `getBalanceJobResult(jobId): Promise<BalanceJobResult>`.
- `src/adapters/queue/pg-boss-queue.ts` -- EDIT: `KEY_BALANCE_QUEUE = "key-balance"` created alongside the others in the idempotent loop; per-job options for balance: `retryLimit: 0, deleteAfterSeconds: 30, expireInSeconds: 120` (30 s result retention > the bounded server wait + client poll; swept automatically — documented infra transit). `enqueueKeyBalance` = `boss.send(KEY_BALANCE_QUEUE, { keyId }, opts)` returning the id. `getBalanceJobResult` = `boss.getJobById(KEY_BALANCE_QUEUE, jobId)` mapped: state `created/retry/active` → pending; `completed` → done(output); `cancelled/failed`/row gone → lost. `startKeyJobsWorker` registers `boss.work(KEY_BALANCE_QUEUE, { batchSize: 1 }, ...)` — **return the handler outcome** so pg-boss stores it as the job output (manager.js:306-308: batch-1 return value = output).
- `src/worker/handlers.ts` -- EDIT: `createBalanceHandler(deps)` mirroring the test handler's shape: `getEncryptedRecord` → missing → `{ kind: "deleted" }`; no vault material → `{ kind: "deleted" }`; unwrap+decrypt with `vaultAccessMeta` log + `zeroize` finally; `getProviderPort(provider).getBalance(key)` → `{ kind: "balance", balanceMicroUsd }`; caught `ProviderError` → `{ kind: "error", code }`; catch-all → log + `{ kind: "error", code: "provider_error" }`. Never throws. Register in `src/worker/index.ts` via the worker composition root.
- `src/core/keys/balance.ts` -- NEW: balance policy + the one read path. Exports `LOW_BALANCE_THRESHOLD_MICRO_USD = 1_000_000`, `BalanceView` (closed UI vocabulary: `no-key | value | not-exposed | unavailable` — `value` carries `micros: MicroUsdInt` + `lowBalance: boolean` + `provider`/`label` for the tooltip), and `balanceSnapshot(userId, opts?: { jobs?, store?, pollIntervalMs?, maxPolls? })`: list active keys (newest first — `listForUser` order), none → `no-key`; pick the first (most recently added active key); `enqueueKeyBalance`; poll `getBalanceJobResult(jobId)` (default 500 ms × 16 = 8 s, injectable for tests): done+balance → `value`/`not-exposed` (null micros), done+error/deleted → map (`deleted` → `no-key`, errors → `unavailable`), lost/pending-exhausted → `unavailable`. Enqueue failure → `unavailable` (retryable, same as queue outage).
- `src/core/keys/index.ts` + `src/core/keys/service.ts` -- EDIT: export the new symbols; `service.ts` unchanged except nothing (balance lives in its own file).
- `src/app/actions/keys.ts` -- EDIT: `balanceSnapshotAction(): Promise<ActionResult<BalanceView>>` — session guard (`SESSION_EXPIRED`), thin call into `balanceSnapshot`, `UNEXPECTED_FAILURE` catch-all. Same file already registers the ports.
- `src/components/balance-pill.tsx` -- NEW (client): `PILL_REFRESH_INTERVAL_MS = 60_000` exported; fetch on mount + interval (visibility-gated); renders the four states per the matrix (dot 7 px only in `value`; warning state = `text-status-warning` + ⚠ + « Solde bas »); whole pill is a `Link` to `/` with `title`/`aria-label` per state; keep the existing placeholder classes (mono 12 px, surface, 1 px border).
- `src/components/top-bar.tsx` -- EDIT: replace the hardcoded placeholder `<span>` pill slot with `<BalancePill />`; no nav/identity/sign-out changes.
- `src/core/shared/micro-usd.ts` -- EDIT: `formatUsd` adds `currencyDisplay: "narrowSymbol"` so the UI edge prints « 12,40 $ » (default fr-FR prints « 12,40 $US », which violates the story's format example and the mockups « 24,18 $ »).
- `tests/micro-usd.test.ts` -- EDIT: pin `formatUsd(microUsd(12_400_000))` → `"12,40 $"`.
- `tests/` -- house idiom (story-labeled doc comments, injected fake ports/stores, `renderToString` + `vi.mock("next/navigation")` for UI, env save/restore): new suites `keys-balance.test.ts` (view mapping: value/not-exposed/low/no-key/unavailable/deleted; threshold boundary; pick-newest-active; enqueue-failure; poll-exhaustion with injected delay=0), `worker-balance-handler.test.ts` (decrypt→getBalance→output; deleted row; vault material missing; ProviderError classification; catch-all; decrypt log has no material), queue result-mapping tests inside a `queue-balance.test.ts` (mocked boss: pending/completed/cancelled/missing), `balance-pill.test.tsx` (four states rendered, refresh interval honored with faked action, link href), plus updates to `top-bar.test.tsx`, `keys-actions.test.ts`.
- `_bmad-output/implementation-artifacts/spec-1-3-ajout-et-test-immediat-d-une-cle-api.md` -- READ-ONLY: continuity (vault, handler shape, queue options semantics, poll pipeline patterns).

## Tasks & Acceptance

**Execution:**
- `src/ports/jobs.port.ts` -- add balance message/handler/output/result types + 2 JobsPort methods -- the port stays the single definition; queue infra out of core
- `src/adapters/queue/pg-boss-queue.ts` -- key-balance queue (send/getJobById mapping/work registration returning the outcome) -- transport verified against pg-boss v12 typings + manager.js
- `src/worker/handlers.ts` + `src/worker/index.ts` -- balance handler (decrypt → getBalance → returned outcome) registered at the composition root -- worker is the only decrypting process (AD-3)
- `src/core/keys/balance.ts` + `src/core/keys/index.ts` -- threshold constant, BalanceView, bounded-poll `balanceSnapshot` over injected ports -- the one read path (AD-10) lives in core
- `src/app/actions/keys.ts` -- `balanceSnapshotAction` server action -- AD-8 mutation-free read surface, session-guarded, French errors
- `src/components/balance-pill.tsx` + `src/components/top-bar.tsx` -- BalancePill (4 states, tooltips, warning icon+label, 7 px dot, mono 12 px, Link to /) replacing the placeholder -- UX-DR4/§4.4 on every surface
- `src/core/shared/micro-usd.ts` + `tests/micro-usd.test.ts` -- `currencyDisplay: "narrowSymbol"` -- the story's « 12,40 $ » format and the mockups
- Tests (`tests/keys-balance.test.ts`, `tests/worker-balance-handler.test.ts`, `tests/queue-balance.test.ts`, `tests/balance-pill.test.tsx`, updates to top-bar/keys-actions suites) -- I/O matrix + handler/queue contracts covered in CI

**Acceptance Criteria:**
- Given an active key whose provider exposes a balance, when the pill renders, then it shows the live balance as French-formatted mono 12 px dollars on surface with a 1 px border and a 7 px success dot — fetched via `getBalance()` executed by the worker through a `keyId`-only job, with no balance value ever written to any domain table
- Given a provider that exposes no balance (OpenRouter uncapped key, or a null WaveSpeed figure), when the pill renders, then it shows « — » with the tooltip « Solde non exposé par ce fournisseur »
- Given a balance below `LOW_BALANCE_THRESHOLD_MICRO_USD`, when the pill renders, then it signals the warning with status-warning color + icon + label (never color alone) and keeps its link role
- Given no active key (none, or all pending/failed), when the pill renders, then it shows « — » with the tooltip « Connectez une clé pour consulter votre solde » and enqueues no job
- Given a provider outage, revoked key, or a job that never completes within the bounded wait, when the pill renders or refreshes, then it shows « — » with a retryable French tooltip and retries on the next interval — the pill never blocks navigation
- Given any surface, when the operator clicks the pill, then it opens the Key panel (navigation to the protected landing where the Connect / Clés panel lives)
- Given the whole story, when lint/arch-test/typecheck/build/tests run, then the hexagonal boundary holds with NO new scoped exceptions, no DB migration drift, the logger contract passes (decrypt logged without material), and the CI key-shaped grep stays clean

## Spec Change Log

<!-- Append-only. Empty until the first review loopback. -->

## Auto Run Result

Status: done

Summary: implemented Story 1.4 — live balance in the balance pill — as the ONE balance read path (AD-3/AD-10): core/keys `balanceSnapshot` picks the operator's most recently added active key (ownership-scoped, never summed across providers), enqueues a `key-balance` pg-boss job carrying `keyId` only, and polls the job result within a bounded server-side wait (500 ms × 16, injectable). The worker's balance handler (the only decrypting process) unwraps/decrypts with the `vaultAccessMeta` log (jobId/keyId/userId, no material) and `zeroize` in `finally`, calls the existing adapter `getBalance()`, and RETURNS the closed outcome as the job output (pg-boss v12 batch-1 contract, verified in `manager.js`/`types.d.ts`); the web reads it back through `getBalanceJobResult` under a 30 s retention sweep — no domain table ever holds a balance (no migration, no drift). The new `BalancePill` client component renders the four states of the I/O matrix (live value with 7 px success dot and mono 12 px French dollars, « — » + « Solde non exposé par ce fournisseur », low balance = warning color + ⚠ + « Solde bas », no-key/« Connectez une clé… »), refreshes on mount + every 60 s while visible (extracted, unit-tested single-flight driver), and links to `/` where the Key panel lives. `formatUsd` now emits « 12,40 $ » (`currencyDisplay: "narrowSymbol"` — the default printed « 12,40 $US »).

Files changed (grouped):
- `src/ports/jobs.port.ts` — balance message/handler/output/result types + `enqueueKeyBalance`/`getBalanceJobResult` on the JobsPort
- `src/adapters/queue/pg-boss-queue.ts` — `key-balance` queue (retryLimit 0, deleteAfterSeconds 30, expireSeconds 120), job-id-returning send, validated `getJobById` mapping (malformed output → lost, never a throw), batch-1 work registration returning the handler outcome
- `src/worker/handlers.ts` + `src/worker/index.ts` — `createBalanceHandler` (decrypt → `getBalance()` → returned closed outcome; row gone/missing material → `deleted`; ProviderError → classified error; never-throwing catch-all) registered at the composition root
- `src/core/keys/balance.ts` + `src/core/keys/index.ts` — `LOW_BALANCE_THRESHOLD_MICRO_USD = 1_000_000`, closed `BalanceView` vocabulary, bounded-poll `balanceSnapshot` over injectable ports (mid-poll throws stay inside the contract → `unavailable`)
- `src/app/actions/keys.ts` — `balanceSnapshotAction` (session-guarded, thin, French generic errors)
- `src/components/balance-pill.tsx` + `src/components/top-bar.tsx` — BalancePill (4 states, tooltips, composed accessible name announcing the amount + « Solde bas », Link to `/`) replacing the placeholder slot
- `src/core/shared/micro-usd.ts` — `formatUsd` narrowSymbol golden « 12,40 $ »
- tests: `keys-balance`, `worker-balance-handler`, `queue-balance`, `balance-pill` (incl. the refresh-driver suite), `queue-retention.integration` (+2 gated key-balance cases: output readable + retention sweep + cancelKeyJobs on a balance job), updates to `micro-usd`/`top-bar`/`keys-actions`/`keys-service`/`worker-handlers` fakes

Review findings breakdown (pass of 2026-10-03, 21 findings — high 0, medium 5, low 15, false 1):
- Patched: 9 entries across 5 fix groups — medium 4 (mid-poll throw escapes the BalanceView contract; pill refresh driver untested → extracted injectable single-flight driver + tests; aria-label hid the amount/« Solde bas » from assistive tech; pg-boss transport contract uncovered by CI → gated integration cases) and low 5 (first-poll sleep floor, unchecked output cast → shape guard, concurrent-refresh overlap guard, low-balance fixture at 0,95 $, comment re-flow + env hygiene)
- Rejected (low): batch-overwrite outcome variable (unreachable — batchSize 1 pinned + tested), unused `initialView` prop/SSR first-paint flash (injected test seam; alternatives strictly worse — recorded as residual risk), low-balance tooltip wording (fix = spec edit, rejected by triage rules), tooltip punctuation (cosmetic, preserves 1.3 placeholder copy), design-note load model + action-level value path (spec edit / thin wrapper, core path unit-tested), standalone cancelKeyJobs unit claim (folded into the gated integration patch)
- Rejected (false, with refutation): missing focus ring — the global `:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px }` rule in `src/app/globals.css:72-75` covers the pill's Link

Follow-up review recommendation: true — unverified risks: (1) the real-DB transport integration (balance output readable via `getBalanceJobResult`, 30 s sweep, balance-job cancellation) is `TEST_DATABASE_URL`-gated and skipped in this environment (no Postgres server/binary available); the pg-boss batch-1 output contract was verified against library source, not a live run; (2) no worker smoke or interactive browser pass was performed — the pill's runtime refresh behaviors are verified by the new driver unit tests and SSR renders only.

Verification performed (all passing): `npm run lint` exit 0 (no new scoped exceptions); `npm run test:arch` 7/7; `npm run typecheck` exit 0; `npm test` 210/210 passed + 4 skipped (the TEST_DATABASE_URL-gated integration file: 2 pre-existing ingest cases + 2 new key-balance cases) in 27 files; `npm run build` clean (standalone routes + worker dist); `git status drizzle/` empty after `npm run db:generate` attempt (no DATABASE_URL in this environment — no-drift proven by the empty migration diff and untouched `schema.ts`); CI key-shaped grep reproduced locally: clean over src/fixtures/tests.

Residual risks: interactive browser behaviors (SSR first-paint shows the no-key tooltip until the first client fetch lands, focus ring via the global rule, tooltip hover) attested by SSR renders + unit tests only; the balance value transits `pgboss.job.output` for ≤ 30 s (documented infra-transit reading, consistent with the 1.3 ingest-payload precedent); the 8 s bounded server wait holds one server-action request per refresh while the job runs.

## Review Triage Log

### 2026-10-03 — Review pass (blind-hunter 14 · edge-case-hunter 4 · verification-gap 3 · intent-alignment 0)

- verdicts: 21 findings — high 0, medium 5, low 15, false 1, maybe-false 0
- intent-alignment: descriptive audit, 0 findings — confirms the diff implements a coherent reading (story-AC scope, Top-bar-by-construction, client interval cadence, newest-active key, link-to-landing, infra-transit transport, worker-only decrypt); its divergences D1–D4 are surface-of-evidence notes folded into the verification-gap patches below, D5 is the documented transport reading.
- findings (each row: verdict — route — evidence):
  - `[medium]` `[patch]` a `getBalanceJobResult` rejection mid-poll escapes the closed `BalanceView` contract (`src/core/keys/balance.ts` poll loop) — only the enqueue is try/caught, so a queue outage during the poll surfaces as the action's generic `UNEXPECTED_FAILURE` instead of the retryable `unavailable` view (and keeps a stale balance) — verified in code: the poll loop has no catch; fix: wrap the poll read → `unavailable` — applied
  - `[medium]` `[patch]` the pill's client refresh driver (mount fetch, interval, visibility gate, keep-last-state) is never executed by any test — `renderToString` cannot run effects and the constant assertion is static; deleting `setInterval` or inverting the visibility gate would keep every suite green (verification-gap, pre-verified) — fix: extract an injectable refresh driver (house 1.3 `pollKeyTerminalState` idiom) and unit-test the four behaviors — applied
  - `[medium]` `[patch]` the pg-boss transport contract (batch-1 return value stored as `pgboss.job.output`, readable via `getBalanceJobResult`, swept after 30 s) is covered only by mocked passthroughs; no CI-executed test proves it (verification-gap, pre-verified) — fix: extend the `TEST_DATABASE_URL`-gated integration suite with a key-balance case (output readable + retention sweep + `cancelKeyJobs` cancels a balance job, folding the separate cancel-coverage finding) — applied
  - `[medium]` `[patch]` `aria-label={tooltip}` overrides the pill's content for assistive tech: the value state announces « Solde · provider · label » without the amount and the low state never announces « Solde bas » (`src/components/balance-pill.tsx:76`) — verified in code — fix: compose the accessible name to include the formatted amount and the low-balance label — applied
  - `[low]` `[patch]` the first poll always sleeps 500 ms before reading (`src/core/keys/balance.ts`) — every refresh pays a latency floor even for a fast job — fix: read before sleeping, sleep only between polls — applied
  - `[low]` `[patch]` `getBalanceJobResult` casts `job.output as BalanceJobOutput` unchecked; an undefined/malformed output would reach `mapBalanceOutput` and throw (`undefined.kind`) into the action's generic handler instead of mapping to retryable `unavailable` (`src/adapters/queue/pg-boss-queue.ts:126-136`) — unreachable today (the never-throwing handler always returns an outcome) but the guard is a direct correction that makes the closed vocabulary real — applied
  - `[low]` `[patch]` concurrent refreshes can overlap (visibilitychange firing while an interval refresh is in flight) — duplicate balance jobs and a stale overwrite (`src/components/balance-pill.tsx:47-69`) — fix: an in-flight guard inside the extracted refresh driver — applied
  - `[low]` `[patch]` the low-balance fixture in `tests/balance-pill.test.tsx` pairs `micros: microUsd(9_500_000)` with `lowBalance: true` (9,50 $), which the real core mapping would never produce (threshold 1,00 $) — fix: fixture at 0,95 $ — applied
  - `[low]` `[patch]` comment re-flow artifacts in `src/adapters/queue/pg-boss-queue.ts` (dangling « pg-boss » / « balance » fragments reading as broken sentences) — fix: re-flow the two doc comments — applied
  - `[low]` `[patch]` `tests/queue-balance.test.ts` sets `process.env.DATABASE_URL` at module scope without save/restore, deviating from the house env-hygiene idiom — fix: save/restore in beforeAll/afterAll — applied
  - `[low]` `[reject]` the balance handler reassigns a single `outcome` across the batch, so a batchSize bump would drop earlier outputs — rejected: unreachable — `batchSize: 1` is pinned in the adapter's work registration and asserted by `tests/queue-balance.test.ts`; pg-boss never delivers an empty batch; the port docs state the batch-1 output contract
  - `[low]` `[reject]` `initialView` is never passed in production, so SSR/hydration first-paint shows the no-key tooltip for operators with an active key — rejected: the prop is the injected test seam per house idiom; the alternatives (server-side `balanceSnapshot` in the layout = an up-to-8 s render stall; removing the prop) are strictly worse; the pre-first-fetch window is bounded and recorded as a residual risk
  - `[false]` `[reject]` the pill ships without a visible focus indicator — refuted: the global `:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px }` rule in `src/app/globals.css:72-75` (« Visible accent focus ring on every interactive element ») applies to the pill's `Link` — no pill-local class needed
  - `[low]` `[reject]` the low-balance row's tooltip text is ambiguous between spec and implementation — rejected: the AC requires warning color + icon + label (delivered, visible text); the tooltip text is not pinned by the intent and the fix would be a spec edit (rejected by triage rules)
  - `[low]` `[reject]` tooltip punctuation inconsistency (no-key ends with a period, others do not) — rejected: cosmetic; the no-key copy deliberately preserves Story 1.3's exact placeholder copy
  - `[low]` `[reject]` the design note under-counts the load model (8 s held server action per refresh) and the action-level value path is untested — rejected: the former is a spec-edit fix (rejected by triage rules); the latter is a thin session-guarded wrapper whose core path is directly unit-tested
  - `[low]` `[reject]` `cancelKeyJobs` balance coverage asserted nowhere as a standalone unit claim — rejected: folded into the gated integration patch (same queue-table SQL covers all queues; the integration test now executes it for a balance job)

## Design Notes

- **Result transport without persisting (evidence-recorded):** AD-10's "never persisted" targets domain storage; the result transits `pgboss.job.output` under `deleteAfterSeconds: 30` — the same infra-transit reading the 1.3 review pass adopted for the ingest payload (transient, swept, no domain table). Verified in pg-boss v12: a batch-1 work handler's return value is stored as the job's output (`manager.js`), and `getJobById(name, id)` exposes `state` + `output` (`types.d.ts`). If a reviewer challenges this, the alternatives (a Redis/side-channel service, or a persisted balance cache) are strictly worse: new infra, or a direct AD-10 violation.
- **Which key does the pill show?** The story is silent when several keys are active. Pinned reading: the **most recently added active key** (`listForUser` is newest-first), tooltip names it (« Solde · OpenRouter · OpenRouter principal »). Summing across providers would mix separate wallets; a provider picker is not in the story. The Key panel remains the per-key surface.
- **Refresh cadence:** one job per pill refresh (60 s while visible) — at v1 single-operator scale this is ~60 provider reads/hour per open tab, acceptable; no caching layer is added (a cache would create a second balance authority, AD-10).
- **The balance path never rewrites the key row:** a revoked key keeps its stored `active` status until the operator re-tests or the row states change in a later story — the pill's unavailable state is the signal, not a row mutation (keeps the test path the only writer of `status`/`last_test_code`).
- **Golden format:** `formatUsd(microUsd(12_400_000))` → `"12,40 $"` (narrowSymbol), matching the AC example and every mockup pill (« 24,18 $ »).

## Verification

**Commands:**
- `npm run lint && npm run test:arch && npm run typecheck && npm test` -- expected: clean; NO new eslint/CALLER exceptions; new suites pass
- `npm run db:generate` -- expected: **no drift** (no migration file created) — proves the never-persisted constraint
- `npm run build` -- expected: clean; worker dist includes the balance worker registration
- Worker smoke (disposable Postgres + sandbox key, as in 1.3): run the worker; load the landing; observe the key-balance job complete with output `{ kind: "balance", balanceMicroUsd }` in `pgboss.job` (before the 30 s sweep), the pill showing « 12,40 $ »-style text, the decrypt log line (jobId/keyId/userId, no material), and the row swept after retention
- `grep -rEni 'sk-or-v1-[A-Za-z0-9_-]{16,}' src/ fixtures/ tests/` -- expected: clean (CI key-shaped grep unchanged)

**Manual checks:**
- Pill on the landing: each of the four states (with a real OpenRouter capped key vs uncapped key), tooltips, 2 px focus ring on Tab, warning state icon+label, `prefers-reduced-motion`
- Click the pill → navigates to `/` (Key panel); repeat from a non-landing surface once those routes exist (nav links already point there)
