---
title: 'API key add & immediate test'
type: 'feature'
created: '2026-10-03'
status: 'done'
review_loop_iteration: 0
followup_review_recommended: true
baseline_revision: '861b6af6fc30719ebb3b609f940dbcd792409f57'
context:
  - '{project-root}/_bmad-output/implementation-artifacts/epic-1-context.md'
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** The operator can sign in (Story 1.2) but cannot connect a provider API key — the money-bearing credential. Story 1.3 delivers the first journey step: adding a WaveSpeedAI or OpenRouter key, guided to the provider's key-creation page, tested immediately (FR-1, under 2 minutes), with the key protected like a card number (AD-3: AEAD envelope encryption, worker-only plaintext, key never re-displayed).

**Approach:** A Key panel (UX-DR14) replaces the Connect/Clés placeholder on the protected landing. The add flow is **row-first**: a server action validates the input, inserts a `pending` row (no key material), and enqueues a single **ingest job** — the one sanctioned key-material transit ("the key transits once, at entry", addendum flow note). The worker (the only process holding `NOVA_MASTER_KEY`) wraps the key (per-key data key, XChaCha20-Poly1305 envelope via `@noble/ciphers`), finalizes the row, then runs the connect-time test **as a second job carrying only `keyId`** by calling the provider adapter's `getBalance()` with the decrypted key. The panel polls a session-scoped server action; the terminal state lands as a toast (key-error style distinct from job failures). Listing/renaming/deleting are session-scoped core operations over a key-store port; every mutation is a server action or route handler (AD-8).

## Boundaries & Constraints

**Always:**
- Storage is AEAD envelope encryption: XChaCha20-Poly1305 via `@noble/ciphers`, per-key random 32-byte data key, data key wrapped by the env master key; master key lives **only** in the worker's environment (`requireEnv("NOVA_MASTER_KEY")` in the worker composition root — never read by web code, `.env.example` and deploy docs already commit to this). Web never decrypts; web never stores or calls wrap/unwrap.
- The ingest job is the single transit of key material: payload `{ keyId, key }` on a dedicated queue with `deleteOnComplete` and **no retries/no retained failed payload** (the worker deletes the failed job and marks the row `failed`); every job created after storage — connect-time test, and all later jobs — carries `keyId` only. Wrap/decrypt events log who/what/when (jobId, keyId, userId) with no key material, via the logger wrapper.
- Every key read/writes goes through core over a port (`KeyStore`); core returns a closed safe shape `{ id, provider, label, last4, status, lastTestCode, createdAt }` — ciphertext and wrapped data key never leave the persistence adapter, and `/keys` API responses never include them (FR-2). All tables carry `user_id` (snake_case plural, `timestamptz`, UUIDv7 text ids); every operation verifies row ownership against the session.
- Key deletion: cancel in-flight ingest/test jobs for that keyId first, then delete the row (and with it ciphertext + wrapped data key) immediately, in the same core function.
- Provider test errors are classified by the adapters into the normalized `ProviderError { code, providerMessage, plainMessage, providerClaimsBilled, retryable }` shape; plain-language translation lives in core (French); raw provider response bodies never propagate to user-visible messages, logs, or fixtures. Key errors are visually distinct from job failures in toast styling (key icon + error color + label; never color alone).
- UI is French, native dark, locked tokens: status icon+label pairing, mono for last-4, 2 px accent focus ring, `prefers-reduced-motion` honored, 150–200 ms transitions. The panel recommends a dedicated capped key when the provider allows it (OpenRouter: per-key credit limit — yes; WaveSpeedAI: unknown → generic recommendation line).
- Hexagonal boundary stays enforced: ports in `src/ports/`, policy in `src/core/vault/` + `src/core/keys/` + `src/core/errors/` + `src/core/providers/`, adapters in `src/adapters/{persistence,queue,wavespeed,openrouter}/`; new scoped exceptions are mirrored in `eslint.config.mjs` ↔ `tests/architecture.test.ts` (same mechanism as Story 1.2).

**Never:**
- No balance pill, no persisted balance, no spend limit display (Story 1.4 — the test job discards the `getBalance()` value; balance is never persisted, AD-10).
- No generation jobs, no model catalog, no full ProviderPort behavior (adapters stub non-key-test methods `TODO(Epic 2)` throwing a core NotImplemented error).
- No plaintext key in the database outside the single ingest transit, no plaintext in any log/error/fixture, no raw `console.*`, no client-side provider calls, no key re-display in clear (paste field only, `type=password`-style masking).
- No new top-bar destination: the Key panel lives on the protected landing surface (the Balance pill opens it from Story 1.4).
- No master key in the web process env, even wrap-only; no KMS (deferred to opening).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Add a valid key | Key panel: provider + label + pasted key, session active | Pending row + « Test en cours… » toast/inline state; ingest+test jobs run in the worker; row → `active`; success toast (status-success icon+label) | If the job is lost (no worker), the row stays `pending` and the operator can delete it — no silent dead state |
| Add an invalid/revoked key | Provider returns 401/403 on the test call | Row → `failed` with classified code `key_invalid`; failure toast (role=alert, key-error style) with French copy « La clé a été refusée par le fournisseur. » | No raw provider body anywhere; row stays deletable |
| Provider outage during test | 5xx / network error | Row → `failed` with code `provider_error` (retryable hint); failure toast « Le fournisseur est momentanément indisponible. » | Not classified as a key problem — distinct copy |
| Invalid add input | Unknown provider, blank/overshort key, oversized label, or wrong provider key prefix | Server action rejects with inline French validation error before any row/job is created | No pending row, no job, no DB write |
| List keys | Key panel renders (or `GET /api/keys`) | Rows show provider, label, last-4 (mono), status icon+label — never the key in clear | Response contains only the safe shape; ciphertext absent from every response |
| Rename inline | Operator edits a label | Server action updates the label; UI reflects it | Ownership check; empty label rejected with French error |
| Delete with queued/running job | Confirm deletion while an ingest/test job exists for the key | Jobs cancelled first, then row + wrapped key deleted immediately | No orphan job resurrects a deleted row (handlers re-check row existence) |
| Unauthenticated access | Key mutation or `GET /api/keys` without session | Denied — server actions throw/redirect, API returns 401 | No key data leaks |
| Another operator's key (future-proofing) | keyId owned by another user | Operation rejected (ownership check) | Same behavior as not-found |

</intent-contract>

## Code Map

Continuity from spec-1-2 (status: done): better-auth wired with the two scoped exceptions (auth route composition root + layout register import), `users_singleton_unique` DB guard, hexagonal registry pattern on `globalThis`, mirrored lint ↔ arch-test rules, disposable-Postgres e2e smoke procedure. Reuse points below.

- `src/adapters/persistence/schema.ts` -- EDIT: add `api_keys` (house conventions: snake_case plural, text UUIDv7 PK, `user_id` FK cascade + `api_keys_user_id_idx`, `timestamptz`): `provider`, `label`, `last4`, `ciphertext` (base64 blob), `wrapped_data_key` (base64), `status` (`pending|active|failed`), `last_test_code` (nullable classification code). No unique on `(user_id, provider)` — multiple keys per provider.
- `drizzle/` -- generate `0002_*.sql` via `npm run db:generate` (drizzle.config.ts glob picks the adapter schema).
- `src/adapters/persistence/db.ts` -- EDIT: export the pool getter if the worker/queue needs it (worker must NOT import `db` directly — see exceptions below); keep the existing pool singleton shape.
- `src/ports/session-reader.ts`, `src/core/auth/registry.ts`, `src/adapters/auth/register.ts` -- READ: the port/registry/globalThis template to copy for `KeyStore` (registration via side-effect module).
- `src/core/auth/session.ts` -- READ: `getOptionalSession()` (React `cache()`d) — every key action/route guards with it.
- `src/core/shared/env.ts` -- READ: `requireEnv`/`optionalEnv`; `src/core/observability/logger.ts` -- READ: logger + redaction contract (REDACTED_KEYS + key-shaped regex already cover key material).
- `src/core/shared/micro-usd.ts` -- READ: `MicroUsdInt` + `microUsd()` (round half-even) for `getBalance()` conversion.
- `eslint.config.mjs` -- READ: `HEXAGONAL_BOUNDARY_*` constants and the two file-scoped exceptions (regex-narrowed) — extend, don't duplicate.
- `tests/architecture.test.ts` -- READ: `FORBIDDEN_RULES`/`CALLER_RULES`/`CALLER_EXCEPTIONS` + layout register pin test — mirror every new exception here.
- `src/app/(protected)/page.tsx` -- EDIT: replace the Connect/Clés placeholder with the Key panel (placeholder text explicitly announces Story 1.3 as its owner).
- `src/app/actions/sign-out.ts` -- READ: server-action pattern (thin action → core function, French errors, never traps the operator).
- `src/components/top-bar.tsx` -- READ-ONLY: balance-pill slot stays a placeholder (Story 1.4); no nav changes.
- `src/worker/index.ts` + `src/worker/README.md` + `tsconfig.worker.json` -- EDIT: the worker becomes the pg-boss composition root (registers key-store, queue, provider adapters; runs ingest+test handlers). CommonJS build — verify `@noble/ciphers` (pure ESM) loads via require(esm) on Node ≥ 22.12, else lazy `await import()`.
- `.env.example` + `deploy/nova-worker.env.template` + `deploy/README.md` -- EDIT: finalize `NOVA_MASTER_KEY` wording (generation: `openssl rand -base64 32`; worker-only; no value in web env) — lines already pre-written "à partir de la Story 1.3".
- `fixtures/` -- EDIT: synthetic/sanitized provider fixtures; CI greps the repo for key-shaped strings (`.github/workflows/ci.yml` — pattern covers `sk-…`/`sk-or-v1-` shapes; keep fixtures placeholder-shaped and inert — never a real key shape with a long tail (the CI regex would trip on it and on this spec itself, as caught during the 2026-10-03 implementation run).
- `tests/` -- house idiom: story-labeled doc comments, `vi.mock` of adapter deps, `renderToString` + `vi.mock("next/navigation")` for UI, env save/restore in `afterEach`, pure helpers exported for unit-testing.

Provider facts (used as per-provider metadata constants; flagged assumptions must be verified at implementation with fixtures):
- OpenRouter: key-creation page `https://openrouter.ai/settings/keys`; key test = `GET https://openrouter.ai/api/v1/key` (Bearer) — 200 proves validity, 401/403 → `key_invalid`; per-key credit limit supported → explicit capped-key recommendation [documented facts; confirm against installed-docs/fixtures at implementation].
- WaveSpeedAI: key-creation page `https://wavespeed.ai/dashboard/api-keys` [UNVERIFIED — verify before shipping the link]; key test = `GET /api/v3/balance` (Bearer) — verified in planning with a fixture; capped-key support unknown → generic recommendation line.
- Unknown provider responses: adapters classify only — bounded message or none, never raw bodies.

## Tasks & Acceptance

**Execution:**
- `package.json` -- add `pg-boss@^12`, `@noble/ciphers@^2` -- queue + AEAD land on the adopted stack
- `src/adapters/persistence/schema.ts` + `drizzle/` -- `api_keys` table + migration 0002 -- first domain table, user_id from day one
- `src/core/vault/aead.ts` + `src/core/vault/index.ts` -- pure envelope policy (wrap/unwrap taking master key as argument), `last4` derivation, decrypt-access-log contract -- core/vault owns the policy (Structural Seed); no secret read in core
- `src/ports/key-store.port.ts` + `src/core/keys/registry.ts` + `src/adapters/persistence/key-store.ts` + `src/adapters/persistence/register.ts` -- safe-shape CRUD over Drizzle, registered via side-effect module -- persistence stays behind the boundary
- `src/app/layout.tsx` + `eslint.config.mjs` + `tests/architecture.test.ts` -- register the key store via a second side-effect import; narrow both mirrors to the two register modules -- exceptions stay scoped and mirrored
- `src/core/providers/catalog.ts` + `src/ports/provider.port.ts` (satisfies-AD-2 shape) + `src/core/providers/registry.ts` -- provider metadata (key-creation URL, capped-key support) + ProviderPort definition + per-process provider registry -- one catalog, adapters implement the port
- `src/core/errors/index.ts` -- `ProviderError` taxonomy + French plain-language table (`key_invalid`, `provider_error`, `network_error`, `not_implemented`) -- classification in core, adapters only classify
- `src/adapters/openrouter/adapter.ts` + `src/adapters/wavespeed/adapter.ts` (+ `fixtures/` per adapter) -- implement `getBalance()` (key-test primitive: authenticated GET, 200 → valid, 401/403 → classified) + stub other port methods `TODO(Epic 2)`; contract fixtures synthetic -- Epic 2 fills the rest without moving files
- `src/ports/jobs.port.ts` + `src/adapters/queue/pg-boss-queue.ts` -- enqueue/cancel port over pg-boss (dedicated `key-ingest` queue: `deleteOnComplete`, no retry, failed job deleted by the worker) -- queue infra stays in adapters
- `src/worker/index.ts` -- composition root: registers store/queue/providers, `requireEnv("NOVA_MASTER_KEY")`, pg-boss start, ingest handler (wrap → finalize row → log) + test handler (decrypt → log → `getBalance()` → classify → terminal row state); scoped adapter exception mirrored in lint ↔ arch test -- worker is the only decrypting process
- `src/core/keys/index.ts` + `src/core/keys/service.ts` -- `addKey` (validate, insert pending row, enqueue ingest), `listKeys` (safe shape), `renameKey`, `deleteKey` (cancel in-flight → delete row), `keySnapshot` for polling; ownership checks everywhere -- all mutations through core
- `src/app/actions/keys.ts` -- server actions: `addKeyAction`, `renameKeyAction`, `deleteKeyAction`, `keysSnapshotAction` -- AD-8 mutation surface, French errors
- `src/app/api/keys/route.ts` -- GET returning the safe shape (401 unauthenticated) -- pins the FR-2 contract once for later surfaces
- `src/components/key-panel.tsx` + `src/components/toast.tsx` + `src/app/(protected)/page.tsx` -- Key panel (guided link, paste field, capped-key recommendation, pending state, list rows, inline rename, delete confirm) + toasts (aria-live, role=status/alert, key-error vs job-failure styling) -- UX-DR14 on the landing surface
- `.env.example` + `deploy/nova-worker.env.template` + `deploy/README.md` -- `NOVA_MASTER_KEY` generation + worker-only note -- deployment envelope stays executable by docs
- Tests (`tests/`) -- AEAD roundtrip + tamper + last4; classification table; key-store adapter (mock db); add/rename/delete service with ownership checks; ingest+test worker handlers (wrap→store→test, deleted-mid-test abort, failed-job cleanup); provider adapters contract fixtures (200/401/5xx); `/api/keys` safe shape + 401; panel UI (render, pending, toasts, delete confirm); matrix edge cases -- regressions caught in CI, not review

**Acceptance Criteria:**
- Given the Key panel, when the operator adds a key for a provider, then a guided link opens that provider's key-creation page, the key is pasted into a masked paste field, a test-in-progress state runs on add, and the result lands as a toast (success or failure, key errors visually distinct from job failures, icon+label never color alone)
- Given a submitted key, when it is stored, then it is AEAD ciphertext (XChaCha20-Poly1305, per-key data key wrapped by the master key), plaintext exists only in the worker (ingest transit + provider-call time), post-storage jobs carry `keyId` only, and every decrypt is logged without key material
- Given the key list or `GET /api/keys`, when it renders/responds, then only provider, label, and last-4 appear (plus status) — the key is never re-displayed in clear and no wrapped-key ciphertext is included
- Given a confirmed deletion, when it executes, then in-flight jobs using the key are cancelled first, then the row and wrapped key are removed immediately
- Given a provider error during the test, when classified, then the user sees the French plain-language message for the code — never a raw provider response body
- Given the interface, when the provider allows capped keys, then a dedicated capped key is recommended (OpenRouter explicit, WaveSpeedAI generic line)
- Given the whole story, when lint/tests/arch-test/build run, then the hexagonal boundary holds with the new exceptions mirrored, the logger contract passes, and the CI key-shaped grep is clean

## Spec Change Log

<!-- Append-only. Empty until the first review loopback. -->

## Auto Run Result

Status: done

Summary: implemented Story 1.3 — API key add & immediate test — as a row-first flow: the Key panel (UX-DR14) on the protected landing validates input, inserts a `pending` row (no key material) and enqueues a single `key-ingest` pg-boss job carrying `{ keyId, key }` (the one sanctioned key-material transit per the evidence-recorded ingestion reading in Design Notes); the worker (the only holder of `NOVA_MASTER_KEY`) wraps the key (per-key data key, XChaCha20-Poly1305 via `@noble/ciphers`), finalizes the row, then runs the connect-time test as a second job carrying `keyId` only, via the provider adapter's `getBalance()` (value discarded, AD-10). Listing/renaming/deleting are session-scoped core operations over a Drizzle KeyStore port; `/api/keys` pins the safe-shape contract (FR-2). The review pass (35 findings) then drove 16 patch groups (8 medium + 17 low rows patched).

Files changed (grouped):
- `package.json` / `package-lock.json` / `tsconfig.worker.json` — pg-boss 12.36 + @noble/ciphers 2.4 (+ @opentelemetry/api peer); worker tsconfig excludes adapters/auth, includes ports/adapters
- `src/adapters/persistence/schema.ts` + `drizzle/0002_unusual_young_avengers.sql` — `api_keys` table (user_id FK cascade, safe columns + vault columns, pending/active/failed)
- `src/core/vault/` — pure AEAD envelope policy (wrap/unwrap take the master key as argument; last4; `vaultAccessMeta` decrypt-log contract; zeroize)
- `src/core/errors/` — `ProviderError` taxonomy + French plain-language table + bounded provider messages
- `src/core/providers/` + `src/ports/provider.port.ts` — catalog (key-creation URLs, capped-key support) + AD-2 ProviderPort + per-process registry
- `src/core/keys/` + `src/ports/key-store.port.ts` — lifecycle service (add/list/rename/delete with cancel-before-delete, ownership checks) + KeyStore registry
- `src/core/jobs/` + `src/ports/jobs.port.ts` — jobs registry + queue port
- `src/adapters/persistence/key-store.ts` + `register.ts` + `db.ts` — Drizzle KeyStore (safe-shape mapping; vault columns on the worker path only) + side-effect registration
- `src/adapters/queue/pg-boss-queue.ts` — key-ingest/key-test queues (retryLimit 0, deleteAfterSeconds 1, expireSeconds 120, 5 s sweeps, rejected-promise cache reset, cancelKeyJobs over pgboss.job)
- `src/adapters/openrouter/adapter.ts` + `src/adapters/wavespeed/adapter.ts` — getBalance() key-test primitive with full classification (HTTP status + in-body envelope codes, disabled keys, negative balances); Epic-2 stubs
- `src/worker/index.ts` + `src/worker/handlers.ts` — composition root (worker-only `NOVA_MASTER_KEY`) + ingest/test handlers (wrap→finalize→keyId-only test; decrypt→test→terminal; deleted-mid-flight aborts)
- `src/app/layout.tsx` + `eslint.config.mjs` + `tests/architecture.test.ts` — mirrored scoped exceptions (layout registers, worker composition root, key route/actions)
- `src/app/actions/keys.ts` + `src/app/api/keys/route.ts` — server actions + GET route (safe shape, 401 French)
- `src/components/key-panel.tsx` + `toast.tsx` + `src/app/(protected)/page.tsx` — UX-DR14 panel (guided links, masked paste, capped-key recommendation, per-key polling, toast routing, inline rename, delete confirm)
- `.env.example` + `deploy/*` — NOVA_MASTER_KEY worker-only wording + generation instructions
- `fixtures/openrouter/*.json`, `fixtures/wavespeed/*.json` — sanitized 200/401/5xx contract fixtures
- tests (11 new suites + arch/landing updates) — 156 unit tests + 2 TEST_DATABASE_URL-gated integration tests (retention sweep + cancel)

Review findings breakdown (pass of 2026-10-03, 35 findings — high 0, medium 8, low 23, false 4):
- Patched: 25 rows across 16 fix groups — medium 8 (OpenRouter disabled-key classification; WaveSpeed non-OK envelope codes; single-flight poll starvation → per-key polling; snapshot-error collapse → rethrow + retryable toast; pg-boss rejected-promise cache reset) and low 17 (stale pending toast, dangling ••••, spurious deleted-toast, negative-balance handling, Windows regex, stray spin-pg.mjs removal, require(esm) README note, 5xx fixtures, tsconfig worker scope, retention+cancel integration tests, poll-pipeline unit tests)
- Rejected (low): enqueue-failure pending degradation (spec-documented, eventual toast), no DB CHECK on closed vocabularies (closed TS writers only), finalize→enqueue crash window (rare, row deletable per matrix), eslint sandwich duplication (developer-only, refactor), STATUS_LABELS crash on out-of-vocabulary status (same closed-writer argument), spec `deleteOnComplete` wording (fix = spec edit, rejected by triage rules)
- Rejected (false, with refutations): `pgboss.job` vs `job_common` (job_common IS a partition of job — parent queries see it, verified by probe), `deleteAfterSeconds` failed-job retention (plans.js `deletion()` sweeps any terminal row past deletion_seconds; failed re-inserts set completed_on), no-code-path-deletes-failed-jobs (same predicate; crash window bounded by the new expireSeconds), WaveSpeed 401 fixture "provider sentence" (sanitized, no key/account material — the norm is synthetic-or-sanitized, CI grep passes)

Follow-up review recommendation: true — unverified risks: (1) the key-panel polling/toast lifecycle rework (per-key polling, connection-lost vs expiry distinction, locally-deleted suppression) is verified by unit tests and SSR renders only — no interactive browser pass was performed; (2) the new integration tests are `TEST_DATABASE_URL`-gated and skip in default `npm test`/CI — the retention sweep and cancel contract are verified in this run's disposable-Postgres run but not continuously.

Verification performed (all passing after patches): `npm run lint` exit 0; `npm run test:arch` 7/7; `npm run typecheck` exit 0; `npm test` 156/156 passed + 2 skipped (integration, env-gated) in 23 files; integration suite with `TEST_DATABASE_URL` on a disposable Postgres: 2/2 (completed key-ingest row swept from `pgboss.job`; `cancelKeyJobs` cancels a live job); `npm run db:generate` no drift + `npm run db:push` applied (`api_keys` verified in psql); `npm run build` clean (standalone routes incl. `/api/keys`, worker dist rebuilt); dev-server curl: unauth `/api/keys` → 307 (proxy), forged cookie → 401, sign-up → 200, authed `/api/keys` → 200 `[]`; live worker smoke: ingest wrap (log jobId/keyId/userId, no material) → keyId-only test job → real OpenRouter 401 classified `key_invalid` → row `failed` with last4 sealed, `pgboss.job` fully swept; CI key-shaped grep reproduced locally: clean over src/fixtures/tests/deploy.

Residual risks: interactive browser behaviors (focus ring, `prefers-reduced-motion`, toast announcement timing, delete-confirm round trip) attested by SSR renders and unit tests only; WaveSpeedAI key-creation URL remained UNVERIFIED (kept the documented value per spec); CI grep hits only planning artifacts if the spec doc is committed with a long key-shaped placeholder (redacted during this run).

## Review Triage Log

### 2026-10-03 — Review pass (blind-hunter 16 · edge-case-hunter 13 · verification-gap 6 · intent-alignment 0)

- verdicts: 35 findings — high 0, medium 8, low 23, false 4, maybe-false 0
- intent-alignment: descriptive audit, 0 findings — confirms Reading B (ingest payload = single sanctioned transit; post-storage jobs carry keyId only) implemented traceably; the audit's observations about mock-seam tests are captured by the verification-gap rows below.
- findings (each row: verdict — route — evidence):
  - `[medium]` `[patch]` OpenRouter adapter ignores `disabled` on a 200 key-info response (`src/adapters/openrouter/adapter.ts`) — a disabled key answers 200 and is marked active — fix: classify `disabled === true` as `key_invalid` — applied
  - `[medium]` `[patch]` WaveSpeed adapter treats a 200 envelope with a non-OK in-body `code` (≠0/200, ≠401/403) as valid (`src/adapters/wavespeed/adapter.ts`) — fix: classify non-OK envelope codes — 401/403 → `key_invalid`, others → `provider_error` — applied
  - `[medium]` `[patch]` single-flight poll guard silently drops the second key's terminal toast (`src/components/key-panel.tsx` `runPoll`) — fix: per-key polling (no global early-return) — applied
  - `[medium]` `[patch]` `keysSnapshotAction` collapses every error into `null`, read as session-expiry; a transient DB failure silently strands the row at « Test en cours » (`src/app/actions/keys.ts` + `key-panel.tsx`) — fix: propagate unexpected errors; the poller surfaces a retryable French toast — applied
  - `[medium]` `[patch]` `getBoss()` caches a rejected promise forever after one transient DB outage (`src/adapters/queue/pg-boss-queue.ts`) — the process never recovers without restart — fix: clear the cached promise on rejection — applied
  - `[low]` `[patch]` stale « Test en cours… » pending toast never cleared on terminal push (`src/components/toast.tsx`/`key-panel.tsx`) — fix: drop pending toasts on terminal push — applied
  - `[low]` `[patch]` pending rows render a dangling « •••• » until ingest finalizes (`last4: ""`) — fix: render the last-4 slot only when non-empty — applied
  - `[low]` `[patch]` poller pushes « La clé a été supprimée pendant le test. » right after the operator's own confirmed deletion — fix: skip the deleted-row toast for locally deleted key ids — applied
  - `[low]` `[patch]` a negative provider balance reaches `microsFromUsd` (RangeError) → row failed without a classified code — fix: a negative balance still proves validity; return `balanceMicroUsd: null` — applied
  - `[low]` `[patch]` arch-test worker regex uses `[/]` for the second separator — the exception never matches Windows paths (suite fails loudly, boundary cannot be verified) — fix: use `[\\/]` throughout — applied
  - `[low]` `[patch]` stray `spin-pg.mjs` committed at the repo root (leftover of this run's verification; undeclared `embedded-postgres` dependency, hardcoded credentials/port) — fix: delete the file (the disposable-PG procedure lives outside the repo) — applied
  - `[low]` `[patch]` the Code Map's `@noble/ciphers` require(esm) verification happened (live smoke ran the CJS bundle) but is recorded nowhere — fix: one line in `src/worker/README.md` — applied
  - `[low]` `[patch]` spec promised 200/401/5xx contract fixtures; only 200/401 files exist (5xx bodies inline in tests) — fix: add `key-test-503.json` / `balance-500.json` fixtures and reference them — applied
  - `[low]` `[patch]` `tsconfig.worker.json` compiles all of `src/adapters/**` including the better-auth adapter the worker never imports — fix: exclude `src/adapters/auth` (uuid-v7 still compiles via the import graph) — applied
  - `[low]` `[patch]` (verification-gap, pre-verified) `deleteAfterSeconds: 1` retention and the raw `pgboss.job` SQL in `cancelKeyJobs` are never executed by any test — fix: `TEST_DATABASE_URL`-gated integration test asserting a completed key-ingest row disappears from `pgboss.job` and that `cancelKeyJobs` cancels a live job (+ `expireSeconds` bounding the crash window of an active ingest job) — applied
  - `[low]` `[patch]` (verification-gap, pre-verified) the key panel terminal-state pipeline (`pollKeyTerminalState` → toast kind routing) is never executed — fix: export the poller and unit-test the five terminal branches (active→success, key_invalid→key-error, null code→job-error, deleted→row toast, exhausted→timeout toast) — applied
  - `[low]` `[reject]` enqueue failure is masked as a pending row the panel polls until the 60 s timeout — rejected: the spec explicitly chose the pending-row-deletable degradation (Design Notes; I/O matrix row 1) and the poll timeout eventually surfaces a distinct toast; an enqueue failure requires a queue outage — rare, recoverable
  - `[low]` `[reject]` no DB CHECK constraints on `status`/`provider` closed vocabularies — rejected: every writer is core-only with closed TS literals; reaching an out-of-vocabulary value requires a manual DB edit — not everyday harm, and the fix adds a schema constraint for a state no code path can reach
  - `[low]` `[reject]` crash window between `finalizeIngest` and `enqueueKeyTest` strands a pending row with vault material — rejected: a worker crash inside a millisecond-scale window; the row stays pending and deletable exactly as the spec's I/O matrix prescribes; startup reconciliation adds a new subsystem
  - `[low]` `[reject]` three near-identical eslint "sandwich" builders invite drift — rejected: developer-only consistency; a parameterized refactor is more than a direct correction and the arch-test narrowness suite already pins the semantics
  - `[low]` `[reject]` `STATUS_LABELS[row.status]` crashes the panel render on an out-of-vocabulary status — rejected: same as the CHECK row — all writers use closed TS literals; a manual DB edit is required to reach the state
  - `[low]` `[reject]` spec text says `deleteOnComplete` while the code uses `deleteAfterSeconds: 1` — rejected: the fix is a spec edit (rejected by triage rules); the code documents the v12 semantics correctly in place
  - `[false]` `[reject]` `cancelKeyJobs` queries `pgboss.job` but jobs physically live in `pgboss.job_common`, so cancel silently no-ops — refuted empirically: `job_common` is the DEFAULT partition of the LIST-partitioned `pgboss.job`; a probe job inserted into `probe-q` landed in `job_common` and was visible via a parent query (`SELECT ... FROM pgboss.job` scans all partitions)
  - `[false]` `[reject]` `deleteAfterSeconds` deletes only completed jobs, so failed/stalled ingest jobs retain the plaintext payload indefinitely — refuted by pg-boss v12 source: the maintenance `deletion` sweep deletes ANY row with `deletion_seconds > 0 AND completed_on + deletion_seconds < now()`, and terminal re-inserts (including the failed branch in `reinsertFailedJobs`) set `completed_on`; a hard worker crash leaves the row `active` only until the expiry sweep (default 15 min) re-inserts it failed, after which the 1 s deletion window applies
  - `[false]` `[reject]` (same root as above) "no code path ever deletes a failed job" — refuted by the same `plans.js deletion()` predicate; the residual crash-window bound is hardened by the integration-test patch (`expireSeconds`)
  - `[false]` `[reject]` `fixtures/wavespeed/balance-401.json` embeds a provider-style error sentence, violating "raw bodies never reach fixtures" — refuted: the norm (F-5/AD-3) is synthetic-or-sanitized fixtures with no key material or account identifiers; a 401 message sentence carries neither, and the CI key-shaped grep passes

## Design Notes

- **Ingestion reading (evidence-recorded):** AD-3's four committed lines (master key worker-only in AD-3/AD-7/`.env.example`/deploy docs; web never decrypts; job payloads carry no key material; plaintext never in DB) are jointly unsatisfiable at ingestion unless one bends. The addendum flow note "the key transits once, at entry" (addendum.md:80) selects the implemented reading: the worker wraps (worker-only master key), and the **ingest job payload is the single transit of key material**. The payload rule ("never key material") is scoped to post-storage jobs — its own examples (test, balance) and the story AC ("the connect-time test runs as a pg-boss job carrying `keyId`") are all post-storage. Residual hazard: the ingest payload sits transiently in the pg-boss table while queued/running — mitigated by a dedicated queue with `deleteOnComplete`, no retries, and immediate failed-job deletion, so key material never persists past the job's active life. If a reviewer challenges this reading, the alternatives (master key in web env wrap-only, or web-side plaintext storage) are strictly worse and reverse adopted hardening (security review F-2).
- **Row-first add:** the web inserts the `pending` row itself (no key material) so the panel has an instant anchor for the test-in-progress state; the ingest job payload then carries `{ keyId, key }`. Handlers re-check row existence before acting — a deleted pending row aborts the job silently.
- **Key test = `getBalance()`:** the cheapest authenticated provider call that proves key validity; the balance value is discarded (never persisted — AD-10 keeps one read path for Story 1.4, which re-uses this exact call through the worker).
- **Worker exception shape:** `src/worker/index.ts` is a composition root like the auth route handler: one scoped eslint override + one `CALLER_EXCEPTIONS` entry (`allowedSource` limited to the four register/adapter-composition modules), mirrored and narrowness-tested — same mechanism as Story 1.2's two exceptions.

## Verification

**Commands:**
- `npm run lint` -- expected: passes with the new mirrored exceptions; a scratch adapter import elsewhere still fails
- `npm run test:arch` -- expected: boundary + narrowness tests pass with the new exceptions
- `npm run typecheck && npm run build` -- expected: clean; standalone routes include `/api/keys`; worker dist builds (`npm run build:worker`)
- `npm run db:generate && npm run db:push` (disposable Postgres) -- expected: `api_keys` created, no drift
- `npm test` -- expected: new + existing suites pass
- `npm run dev` + curl: `GET /api/keys` unauth → 401; authed → `[]` (safe shape); add flow with a sandbox OpenRouter key → pending → `active` toast, then `GET /api/keys` shows label/last-4 only; invalid key → failed row + failure toast copy; delete → row gone; `grep -rEni 'sk-or-v1-[A-Za-z0-9_-]{16,}' src/ fixtures/` over committed content → no real key shapes (fixture placeholders must not match)
- Worker smoke: run the worker against the disposable DB and observe the ingest+test job terminal state and the decrypt/wrap log lines (jobId/keyId only, no material)

**Manual checks:**
- Key panel French copy, focus ring (2 px accent), `prefers-reduced-motion`, toast roles (`status`/`alert`), inline rename and delete confirmation round trip
- `NOVA_MASTER_KEY` absent from the web process env → web still functions (add/list/rename/delete of pending rows) — web never reads it
