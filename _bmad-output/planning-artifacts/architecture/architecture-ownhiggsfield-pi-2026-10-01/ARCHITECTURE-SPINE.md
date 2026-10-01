---
name: 'Nova Studio — Architecture Spine v1 (solo-first)'
type: architecture-spine
purpose: build-substrate
altitude: initiative
paradigm: 'Hexagonal (ports & adapters) — server-first monolith'
scope: 'Nova Studio v1: web studio for AI generation (image, video) over the user''s own API keys (WaveSpeedAI, OpenRouter), with cost-before/cost-after on every generation'
status: final
created: 2026-10-01
updated: 2026-10-01
binds: [FR-1, FR-2, FR-3, FR-4, FR-5, FR-6, FR-7, FR-8, FR-9, FR-10, FR-13, FR-13a, FR-14, NFR-key-security, NFR-cost-accuracy, NFR-performance, NFR-data]
sources:
  - _bmad-output/planning-artifacts/prds/prd-ownhiggsfield-pi-2026-10-01/prd.md
  - _bmad-output/planning-artifacts/prds/prd-ownhiggsfield-pi-2026-10-01/addendum.md
companions: []
---

# Architecture Spine — Nova Studio v1

## Design Paradigm

**Hexagonal (ports & adapters)**, as a server-first monolith. One Next.js application and one worker process share a single TypeScript core. Provider integrations, the key vault, and object storage sit behind ports; the core (jobs, cost, spend, error translation) knows no provider shape.

```text
src/
  core/          # domain: jobs, cost, spend, errors, vault policy — no provider imports
  ports/         # interfaces the core depends on (ProviderPort, VaultPort, StoragePort)
  adapters/      # <provider>-adapter/, key vault, S3 storage, pg-boss wiring
  app/           # Next.js: UI, server actions, route handlers — calls core only
  worker/        # pg-boss worker entrypoint — calls core only
```

## Inherited Invariants

From the PRD (2026-10-01), settled there and not re-decided: solo-first single operator (10 concurrent jobs); WaveSpeedAI + OpenRouter connectors only at P0; no Stripe, no multi-account, no presets in v1; EU hosting; moderation = provider-side + refusal translation; transition to opening phase = author's go decision.

## Invariants & Rules

### AD-1 — Hexagonal monolith [ADOPTED direction]

- **Binds:** all
- **Prevents:** per-provider logic leaking into UI or job handling; premature service split; duplicated domain rules across web and worker.
- **Rule:** the web app and the worker are two entrypoints over one `src/core`; UI, route handlers, and worker code call core functions only — never adapters, the database, or provider SDKs directly. One deployable codebase, two processes.

```mermaid
graph TD
  UI[app/ — Next.js UI + server actions] --> CORE[core/ — domain logic]
  WK[worker/ — pg-boss worker] --> CORE
  CORE --> PORTS[ports/ — ProviderPort · VaultPort · StoragePort]
  PORTS -.implemented by.-> AD[adapters/ — wavespeed · openrouter · vault · s3]
  AD --> EXT[WaveSpeedAI API · OpenRouter API · Neon Postgres · Scaleway S3]
  UI -.never reaches.-> EXT
```

### AD-2 — One ProviderPort contract, versioned adapters [ADOPTED]

- **Binds:** FR-4, FR-5, FR-6, FR-7, FR-8, FR-9, FR-13a
- **Prevents:** WaveSpeedAI vs OpenRouter response shapes diverging inside core logic; silent breakage on provider API changes; connector code impossible to test.
- **Rule:** every connector implements `ProviderPort` v1, whose DTOs are pinned in `ports/provider.port.ts` as the single definition: `GenerationRequest` (neutral param container + `providerModelId`), a closed `ProviderStatus` vocabulary mapped onto the DB state machine, `ProviderOutputs`, `BalanceReport`, `BillingRecord`. Methods: `submit(GenerationRequest) → providerTaskId`, `poll(taskId) → ProviderStatus + ProviderOutputs`, `cancel(taskId)`, `getBalance() → MicroUsdInt | null`, `getBillingRecords(range) → BillingRecord[]` (estimation is NOT on the port — see AD-5). A type-level contract test asserts every adapter `satisfies ProviderPort` with identical DTO instantiations; fixtures are synthetic or sanitized, never recorded from a live account. Adapters convert provider floats to branded `MicroUsdInt` exactly once (round half-even, raw provider value retained alongside). **Video generation is served by the OpenRouter connector** (video-generation API, published 2026-08); the WaveSpeedAI connector's P0 scope is image generation [ADOPTED — PRD delta: FR-4 audio was already P1 via FR-15, video re-homed to OpenRouter].

### AD-3 — Key vault: envelope encryption, worker-only plaintext [ADOPTED]

- **Binds:** FR-1, FR-2, FR-3, NFR-key-security
- **Prevents:** any path where a plaintext API key reaches logs, errors, the browser, the database, or the web process.
- **Rule:** keys are stored as AEAD ciphertext (XChaCha20-Poly1305, `@noble/ciphers` [ADOPTED]) with a per-key data key wrapped by a master key that lives only in the worker's environment file (KMS at the opening phase). Plaintext exists in exactly one process: **the worker**, at provider-call time. Everything that needs plaintext goes through a pg-boss job carrying `keyId`, never key material — including the connect-time key test (FR-1) and balance fetch (FR-3); the web process never decrypts. Job payloads and contract fixtures never contain key material (fixtures sanitized; CI greps the repo for key-shaped strings). Every decrypt is logged (who/what/when, no key material); deletes cancel in-flight jobs, then remove the row and wrapped key immediately. The API returns only `last4`. All logging goes through one logger wrapper (the only allowed sink; lint forbids raw `console.*` in `src/`), redaction happens before persistence, and adapters never propagate raw provider response bodies into `providerMessage` — classify, extract a bounded message, drop the rest.

### AD-4 — Server owns every generation: pg-boss jobs, Postgres as state of truth

- **Binds:** journey steps 3–5, FR-7, FR-13, NFR-performance (10 concurrent jobs)
- **Prevents:** client-side provider calls (key exposure + dead jobs on tab close); two sources of truth for job status; lost generations on restart.
- **Rule:** a launch enqueues a pg-boss job and inserts a `generations` row (status `queued`) in the same Postgres transaction (pg-boss native Drizzle adapter, same-DB connection; exactly-once delivery is the guarantee the machine assumes). The worker polls the provider, streams status updates into the row, and uploads outputs to object storage before marking `completed` (row shape: AD-9). The UI reads status from the row (poll endpoint), never from provider APIs. Status machine is closed: `queued → running → completed | failed | cancelled`, with `billed` flag on every terminal state (`cancelled` included — mid-run cancels may still incur charges). Crash recovery: pg-boss `expire` semantics sweep stuck-`running` rows to `failed` with `cost_source: estimated` and a `stale` flag — money possibly spent is never silently unrecorded.

### AD-5 — Cost lives on the generation row; spend is derived, never a ledger

- **Binds:** FR-8, FR-9, FR-10
- **Prevents:** dashboard totals drifting from gallery records; cost data duplicated across tables.
- **Rule:** one estimator — `core/cost.estimate()` over the synced catalog (`provider_models` prices × parameters, NFR-cost-accuracy) — is the **sole writer** of `estimated_cost`, recalculated on every parameter change in the form and frozen at enqueue (`estimated_cost` immutable post-launch; `priced_at` column). Each `generations` row carries `estimated_cost` and, at terminal state, `real_cost` + `cost_source ∈ {provider, estimated}`; reconciliation always compares against the enqueue-time snapshot. The spend dashboard, CSV export, and per-project views are queries over these rows — no separate spend table, no manual entries.

### AD-6 — Real-cost reconciliation, per provider capability

- **Binds:** FR-9, NFR-cost-accuracy
- **Prevents:** silently displaying an estimate as if billed; cost accuracy varying invisibly between providers.
- **Rule:** when the provider returns cost in the generation response (OpenRouter `usage.cost`), store it as `provider` — but `usage.cost` semantics under BYOK `[ASSUMPTION: verify with a fixture before build; capture is_byok on the row]`; if BYOK cost is not the upstream model cost, reconcile OpenRouter via billing records too. When the provider does not return cost in-response (WaveSpeedAI `/result` carries no cost field `[ASSUMPTION: verify /result schema with a fixture; contract-test asserts it]`), the worker reconciles against `POST /api/v3/billings/search` — on **both** terminal states (`completed` and `failed`). The row's `billed` flag is set **only** by (i) response usage or (ii) reconciliation — never by adapter classification (`ProviderError.providerClaimsBilled` is a hint; translation renders "charge being determined" until terminal). If neither path yields a real figure, store `estimated` and surface the flag in UI and dashboard. Balance display (FR-3) uses `getBalance()` where the provider exposes it (verified: WaveSpeedAI `/api/v3/balance`).

### AD-7 — Deployment envelope: one EU VPS, always-on worker

- **Binds:** NFR-performance, NFR-data (EU hosting)
- **Prevents:** serverless assumptions that silently break pg-boss (Neon scale-to-zero kills in-process workers); non-EU data residency by accident.
- **Rule:** the operator's existing VPS runs Next.js (standalone) and the pg-boss worker under systemd, always on [ADOPTED]. PRD requires EU hosting — the VPS must be EU-resident `[ASSUMPTION: confirm region]`. **Process isolation (key-vault hardening):** web and worker run as separate systemd users; the master-key `EnvironmentFile` is root-owned mode 0600, readable only by the worker user; `LimitCORE=0` (heap dumps contain decrypted keys), `PrivateTmp=yes`; the master key has one encrypted off-host backup. Solo perf targets (< 200 ms p95 outside generation) are met by this shape — no CDN, no autoscaling in v1. **Environments:** local dev uses a disposable Postgres (docker or Neon branch) with sandbox provider keys; prod is Neon EU (TLS `sslmode=require`; no casual branching of the vault schema). **Durability:** Neon point-in-time restore + Scaleway object versioning cover the gallery — the product's memory.

```mermaid
graph LR
  B[Browser] -->|HTTPS| VPS[VPS EU — Next.js + worker, systemd]
  VPS -->|pg-boss / Drizzle| DB[(Neon Postgres, EU)]
  VPS -->|decrypt at call time| P1[WaveSpeedAI API]
  VPS --> P2[OpenRouter API]
  VPS -->|S3 API, signed URLs| S[Scaleway Object Storage EU]
  B -.fetch outputs.-> S
```

### AD-8 — Single-user auth, server-only money paths [ADOPTED]

- **Binds:** FR-14, FR-1, FR-10
- **Prevents:** client-side access to keys, costs, or provider credentials; auth complexity growing ahead of the opening phase.
- **Rule:** authentication via better-auth (stable v1.6 [ADOPTED]), one operator account (email or Google sign-in, FR-14 unchanged). Every key/job/spend mutation is a server action or route handler; no provider secret, vault key, or decrypted key ever reaches client code. The `/keys` API returns only id/label/provider/last4/balance — never wrapped-key ciphertext. Multi-account stays a schema-compatible extension (all tables carry `user_id` from day one).

### AD-9 — Durable output keys; signed URLs are ephemeral [ADOPTED via review]

- **Binds:** FR-13, FR-7, NFR-data
- **Prevents:** gallery dead links after URL expiry; two `outputs` column shapes in the same migrations; signed URLs leaking as bearer credentials.
- **Rule:** the `generations` row stores durable Scaleway object keys only — pinned shape `outputs jsonb: [{ key, contentType, bytes }]`; the worker uploads and records keys **before** marking `completed`. Signed URLs are GET-only, short TTL (minutes), minted per-request server-side for authenticated gallery views, never persisted and never logged. The bucket is private — no public ACLs, no list/write scope in issued URLs.

### AD-10 — One authority per derived value [ADOPTED via review]

- **Binds:** FR-3, FR-6, FR-10
- **Prevents:** two derivations of the same number drifting across surfaces (balance, parameter validity, day totals).
- **Rule:** **balance** is never persisted — one read path (core function wrapping `getBalance()`, executed via the worker per AD-3); spend surfaces show "spend to date", never a derived "remaining". **Parameter validation** has one authority — the adapter's exported parameter schema, consumed by both the form builder and pre-enqueue validation; catalog rows carry display metadata only. **Day bucketing** uses one named timezone constant in `core/spend` (default UTC), applied in queries only; the UI labels the bucket, never re-buckets.

## Consistency Conventions

| Concern | Convention |
| --- | --- |
| Naming | DB tables `snake_case` plural (`api_keys`, `generations`); TS `camelCase`; adapters `<provider>-adapter`; ports `*Port` |
| Ids | UUID v7, `text` columns |
| Money | Branded `MicroUsdInt` (integer micro-USD) in DB, core, and every port boundary; provider floats converted exactly once in adapters (round half-even, raw retained); format to USD at UI edges only |
| Timestamps | `timestamptz` UTC; ISO 8601 at API edges |
| Errors | One normalized shape: `ProviderError { code, providerMessage, plainMessage, providerClaimsBilled, retryable }` — `providerClaimsBilled` is a classification hint, never the displayed truth (row `billed` is, per AD-6); plain-language translation lives in core (`FR-13a`), adapters only classify and never propagate raw provider bodies |
| State & cross-cutting | All mutation through core functions; config/secrets via env only; ALL logging through one logger wrapper (only allowed sink; lint forbids raw `console.*` in `src/`), redaction before persistence; provider calls never made client-side |
| Fixtures & secrets hygiene | Contract-test fixtures are synthetic/sanitized, never recorded from a live account; CI greps the repo (including `fixtures/`) for key-shaped strings |

## Stack

| Name | Version |
| --- | --- |
| TypeScript | 5.x |
| Node.js (LTS) | 22 (≥ 22.12 for pg-boss) [ADOPTED] |
| Next.js | 16.x |
| React | 19.x (ships with Next 16) |
| better-auth | 1.6.x |
| Drizzle ORM / drizzle-kit | 0.31.x |
| Neon Postgres | EU region, PG ≥ 13 (pg-boss minimum); confirm current major at provision |
| pg-boss | current (Node ≥ 22.12, PG 13+, native Drizzle adapter, exactly-once; verify exact version at install) |
| @noble/ciphers | current (AEAD) |
| Tailwind CSS | 4.x |
| shadcn/ui | current CLI/registry |
| Zod | current |
| Scaleway Object Storage | S3-compatible, EU |
| Deployment | Existing operator VPS (EU-resident `[ASSUMPTION: confirm region]`) + systemd [ADOPTED] |

## Structural Seed

```text
nova-studio/
  src/
    core/
      jobs/        # enqueue, status machine, reconciliation
      cost/        # sole estimator (AD-5), cost_source, µUSD math
      spend/       # dashboard queries over generations, day-bucket TZ constant
      errors/      # ProviderError taxonomy + plain-language translation
      vault/       # encrypt/decrypt policy, last4, access log
      llm/         # FR-5 prompt improvement (chat completions, server-side)
    ports/         # provider.port.ts (pinned DTOs), llm.port.ts, vault.port.ts, storage.port.ts
    adapters/
      wavespeed/   # ProviderPort impl, fixtures
      openrouter/  # ProviderPort impl, fixtures
      storage/     # Scaleway S3
    app/           # Next.js App Router: (auth), keys/, create/, gallery/, spend/
    worker/        # pg-boss entrypoint, generation flow
  drizzle/         # schema + migrations
  fixtures/        # synthetic/sanitized provider responses for contract tests
```

Core entities (names + relationships only):

```mermaid
erDiagram
  users ||--o{ api_keys : owns
  users ||--o{ projects : owns
  users ||--o{ generations : launches
  api_keys ||--o{ generations : pays
  projects ||--o{ generations : groups
  providers ||--o{ provider_models : catalogs
  providers ||--o{ api_keys : authenticates
  generations ||--o| generation_costs : "embedded (estimated/real/cost_source)"
```

`providers` and `provider_models` form the synced catalog (FR-6, daily sync via pg-boss cron); costs are columns on `generations` (AD-5), not a separate entity.

## Capability → Architecture Map

| Capability / Area | Lives in | Governed by |
| --- | --- | --- |
| FR-1/FR-2 keys | `core/vault` + `app/keys` | AD-3, AD-8 |
| FR-3 balance | worker job wrapping `getBalance()` (AD-3) | AD-2, AD-3, AD-10 |
| FR-4/FR-5 connectors | `adapters/wavespeed` (image), `adapters/openrouter` (image + video) | AD-2 |
| FR-5 prompt improvement | `core/llm` via `LlmPort` (OpenRouter chat) | AD-1, AD-2 |
| FR-6 catalog + forms | catalog sync job + forms consuming adapter parameter schemas | AD-2, AD-10, conventions |
| FR-7 generation | `core/jobs` + worker; video via OpenRouter | AD-2, AD-4 |
| FR-8/FR-9 cost | `core/cost` (sole estimator), worker reconciliation | AD-5, AD-6 |
| FR-10 spend | `core/spend` queries | AD-5 |
| FR-13 gallery/projects | `app/gallery`, `projects` table | AD-4 |
| FR-13a failure UX | `core/errors` translation | conventions (ProviderError) |
| FR-14 auth | better-auth + `user_id` everywhere | AD-8 |

## Deferred

- **KMS-backed master key** (AWS/GCP KMS) — env master key is fine for one operator; migrate at opening prep with a re-wrap script.
- **fal.ai / Replicate connectors, spend caps (FR-11), multi-model compare (FR-12), notifications (FR-13b), CSV export + per-project spend (FR-13c)** — opening-prep features; ports already accommodate them.
- **Stripe billing, multi-account, team spaces** — opening phase; schema carries `user_id` to keep the door open.
- **Moderation machinery, AI Act labeling, ToS/legal review** — opening phase per PRD.
- **Audio / upscale / lip-sync / variant batches (FR-15)** — P1, on demand; no architectural impact (just adapters/models). Audio is unassigned at P0 (PRD delta on FR-4, adopted with the video re-homing).
- **Metrics (PRD F20 reduction "logs/metrics")** — structured logs are the v1 surface; per-provider error metrics join the observability stack at opening.
- **CDN, autoscaling, observability stack** — solo targets met by the single-VPS shape; revisit at opening.