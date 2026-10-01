# Adversary Review — Architecture Spine (Nova Studio v1)

**Reviewer:** adversary lens (architecture spine review gate)
**Date:** 2026-10-01
**Scope:** `ARCHITECTURE-SPINE.md` (2026-10-01, draft) against itself: its ADs, conventions table, and structural seed.
**Method:** for each pair below, both units are shown obeying the ADs *to the letter* — every cited clause is quoted — and still producing an incompatible build artifact. Each pair maps to a new or tightened AD. Cross-references to sibling reviews (`review-security.md`, `review-webverify.md`) are marked where a hole overlaps but is not duplicated by them.

**Verdict: OK with notes (conditional)** — the spine's shape is sound and the convention table is doing real work. But AD-2 as written cannot enforce its own prevention claim (A-1, P0), and four P1 pairs show compliant units clashing on shared-data shape, field ownership, and AD interpretation. **Gate condition: A-1 must be amended into the spine (and A-2…A-5 accepted as one-line AD edits) before any connector, jobs, or schema story is sliced.**

## A-1 [P0] — `adapters/wavespeed` vs `adapters/openrouter`: the ProviderPort is a name, not a contract

**Units:** `src/adapters/wavespeed/` and `src/adapters/openrouter/`
**ADs obeyed:** AD-2 (both "implement ProviderPort v1", both "translate provider responses into core types", both pinned + fixture-tested), conventions (naming, adapters `<provider>-adapter`).

**The letter each follows.** AD-2 specifies the port only as method names: "`estimateCost(params)`, `submit(job)`, `poll(taskId) → status | outputs`, `cancel(taskId)`, `getBalance()`, `getBillingRecords(range)`". It never defines the DTOs. The structural seed lists `ports/provider.port.ts` but the spine nowhere says what is in it.

**Two compliant implementations:**

- The wavespeed dev, mirroring WaveSpeedAI's `/result` shape: `poll(taskId) → { status: "processing" | "completed" | "failed", outputs: string[] }` and `submit(job: { generationId, prompt, model, width, height, seed })`.
- The openrouter dev, mirroring the video-generation API (2026-08): `submit(job: { requestId, modelId, input: Record<string, unknown> })` and `poll(taskId) → { state: "succeeded" | "failed", output: { url, mimeType, durationSec } }`.

**The clash.** `core/jobs` is written first against wavespeed's dialect. It checks `status === "completed"` and assigns `outputs` as `string[]`. On the day the openrouter adapter lands: `"succeeded"` never matches, outputs is an object not an array. The fix each dev reaches for is exactly what AD-2 forbids: either `core/jobs` special-cases the provider, or the adapter exports its local types and core imports them to compile — either way **`src/core` now knows a provider shape**, silently violating AD-1 ("core … knows no provider shape") and voiding AD-2's own "Prevents" claim.

**Smallest fix (tighten AD-2):** ProviderPort v1 must pin its DTOs in `ports/provider.port.ts` as the single definition, named in the spine: `GenerationRequest` (neutral param container + `providerModelId`), a closed `ProviderStatus` vocabulary mapping to the DB state machine, `ProviderOutputs` (see A-5), `BalanceReport`, `BillingRecord`. Add a type-level contract test asserting both adapters satisfy the same `satisfies ProviderPort` with identical DTO instantiations.

## A-2 [P1] — money units: AD-2's own signatures contradict the conventions table

**Units:** `adapters/openrouter` vs `adapters/wavespeed` + `core/cost`
**ADs obeyed:** AD-2 ("`estimateCost(params) → USD µ-unit estimate`", "`getBalance() → USD | null`") vs the conventions table ("Integer micro-USD (µUSD) in DB and core; format to USD at UI edges only").

**The clash.** AD-2 literally types `getBalance()` as **USD**; the conventions say core money is integer **µUSD**. A compliant openrouter adapter returns `getBalance() → 12.40` (dollars, per AD-2's letter); a compliant wavespeed adapter returns `12400000` (µUSD, per the conventions). `core/spend` or the `/keys` page sums/displays them: one key shows $12.40, the other $12,400,000.00. The same ambiguity hits rounding: OpenRouter's `usage.cost` of `0.003412` USD must become `3412` µUSD — exact — but a balance like `12.40567` needs a rounding rule nobody wrote, and two adapters will truncate vs round differently.

**Smallest fix (tighten AD-2 + conventions):** every money value crossing a port boundary is a branded `MicroUsdInt` (integer); conversion from provider floats happens exactly once, in the adapter, with a documented rule (round half-even, and record the raw provider value alongside for audit). Fix the AD-2 signatures to `getBalance() → MicroUsdInt | null`.

## A-3 [P1] — `estimated_cost` has two writers and no snapshot rule

**Units:** `app/create` server action vs `core/jobs` launch path (and `core/cost` vs `ProviderPort.estimateCost`)
**ADs obeyed:** AD-5 ("`estimated_cost` (written before launch, **recalculated on every parameter change**)"), AD-4 (launch "inserts a `generations` row … in the same Postgres transaction"), AD-2 (`estimateCost` lives on the port, i.e., in adapters), NFR-cost-accuracy ("catalog price × parameters").

**The clash — three layers of it:**

1. **Two valid estimate sources.** NFR-cost-accuracy says the estimate is "catalog price × parameters" (core/cost over `provider_models`); AD-2 simultaneously mandates `ProviderPort.estimateCost`, which a compliant adapter implements from the provider's live pricing endpoint. The form's param-change recalculation (server action → port → live price) and the enqueue-time estimate (core → synced catalog) are both compliant and will disagree whenever the catalog sync (daily, FR-6) lags a provider price change.
2. **No row exists at param-change time.** AD-5's "recalculated on every parameter change" cannot write to `generations` before launch (the row is created at launch, AD-4) — so the displayed estimate lives client-side while the row's estimate is a second, separately computed number.
3. **No freeze rule.** The worker's reconciliation (AD-6) compares `real_cost` against `estimated_cost` — but nothing says whether that is the param-change-time value, the enqueue-time value, or a worker-recomputed value. NFR-cost-accuracy's "< 2% gap" metric is unmeasurable until the comparison baseline is pinned.

**Smallest fix (tighten AD-5):** one estimator — `core/cost.estimate()` — is the **sole writer** of `estimated_cost`; `ProviderPort.estimateCost` is either removed from the port or defined as the catalog-backed implementation behind it (core calls it through one wrapper only). The estimate is **frozen at enqueue** (`estimated_cost` immutable post-launch; add `priced_at`), and reconciliation always compares against the enqueue-time snapshot.

## A-4 [P1] — `billed` on failed jobs: two owners, two timings, one field

**Units:** `core/jobs` (error path of the status machine) vs `core/errors` + worker reconciliation
**ADs obeyed:** conventions ("`ProviderError { …, billed, retryable }`; adapters only classify" — so a compliant openrouter adapter sets `billed` from `usage` present even in some error responses); AD-6 (worker "reconciles against billing records **before marking terminal**"); FR-13a ("billed-or-not flag on every failed job"); AD-4 ("`billed` flag on every terminal state").

**The clash.** Compliant path (a), the conventions letter: the adapter classifies the failure, sets `ProviderError.billed` (OpenRouter: from `usage`; WaveSpeed: an educated guess, e.g., "content refused → not billed"), core translates, the row is marked `failed` **immediately** — AD-4's machine allows nothing between `running` and `failed`. Compliant path (b), AD-6's letter: before marking terminal, the worker runs `billings/search`, which for WaveSpeed is eventually consistent and may report a charge (video rendered, delivery 500) minutes later — flipping `billed` to true. Result: the persisted `ProviderError` + translated plain message say "you were not charged" while the row's `billed` flag — and the spend dashboard (AD-5: dashboard = queries over these rows) — say the opposite. One field, two owners, contradictory surfaces; FR-13a's flag is unstable.

**Smallest fix (tighten AD-6 + conventions):** `billed` on the `generations` row is set **only** by (i) response usage or (ii) reconciliation, and reconciliation runs on **both** terminal states (`completed` and `failed`) for providers without response-cost. Rename the `ProviderError` field to `providerClaimsBilled` — a classification-time hint, never the displayed truth; translation renders "charge being determined" until the row is terminal.

## A-5 [P1] — what the generation row stores for outputs: expiring URL vs durable key

**Units:** `worker` generation flow vs `app/gallery` read path
**ADs obeyed:** AD-4 ("moves outputs to object storage… UI reads status from the row"); AD-7 (browser "fetch outputs" from Scaleway via signed URLs).

**The clash.** AD-4 says the worker "moves outputs to object storage" but never says what the **row** then holds. Compliant worker: uploads to S3 and stores in the row the thing it has in hand — a **signed URL** (7-day TTL, minted at upload) or even the provider's result URL, with the S3 copy as backup. Compliant gallery: expects **durable object keys** and mints fresh short-TTL signed URLs per request (the correct pattern, and what `review-security.md` F-6 implies but does not pin as a data shape). Both obey AD-4's text. Result: after TTL expiry the gallery renders dead links and nobody can tell whether the artifact exists (the S3 object is fine); alternatively two devs ship two `outputs` column shapes (`text[]` of URLs vs `jsonb` objects) in the same migrations directory.

**Smallest fix (new AD-9):** the `generations` row stores **durable Scaleway object keys only** — pinned shape `outputs jsonb: [{ key, contentType, bytes }]`; the worker uploads and records keys **before** marking `completed`; signed URLs are minted per-request server-side and never persisted. (Complements, does not duplicate, security F-6's URL-property rules.)

## A-6 [P2] — the wallet balance has two derivations

**Units:** `app/keys` vs `core/spend`
**ADs obeyed:** AD-2 (`getBalance()` "where the provider exposes it" — live call); AD-5 (spend is "derived, never a ledger" — so a compliant dev also derives "remaining balance" = last known balance − Σ `real_cost` of that key's generations, purely from rows).

**The clash.** Nothing forbids a `api_keys.balance` column in the drizzle schema (the spine governs tables only by name). A compliant keys page persists/refreshes the live balance; a compliant spend dashboard derives remaining spend from rows. The two diverge whenever the same key is used outside Nova (PRD explicitly assumes the operator's own keys) or between refreshes: `/keys` shows $12.40, dashboard shows $14.90.

**Smallest fix (new AD-10 clause):** balance is **never persisted**; one read path (`core` function wrapping `getBalance()`, executed wherever AD-3's decrypt location lands — see security F-1 option (a) if routed via worker job); spend surfaces show "spend to date", never a derived "remaining".

## A-7 [P2] — parameter validation has two authorities

**Units:** `app/create` (schema-driven forms) vs `adapters/*` (pinned specs)
**ADs obeyed:** capability map FR-6 ("schema-driven forms" over the synced `provider_models` catalog); AD-2 (each adapter's "known response shapes … in the adapter module").

**The clash.** Form Zod schemas are generated from catalog rows; adapters validate `submit()` against their pinned module docs. When OpenRouter's models endpoint exposes `resolution: "1K"|"2K"` and the adapter's pinned spec expects `width`/`height` integers, the form passes, the adapter rejects — after payment. Both sides are compliant; no AD says which schema is authoritative.

**Smallest fix (new AD-10 clause):** the adapter's parameter schema is the **single validation authority**, exported from the adapter and consumed by both the form builder and `core/jobs` pre-enqueue validation; catalog rows carry display metadata only.

## A-8 [P2] — "spend by day": which day?

**Units:** `core/spend` (query layer) vs `app/spend` (render layer)
**ADs obeyed:** conventions ("`timestamptz` UTC"); FR-10 ("dashboard by day").

**The clash.** A generation at 23:30 UTC (00:30 in the operator's EU timezone) belongs to two different days depending on which layer buckets. A compliant core/spend groups by UTC (conventions); a compliant UI labels it "today" in local time. Dashboard tiles and the future CSV export (FR-13c) will disagree on day totals.

**Smallest fix (conventions line):** day-bucketing timezone is one named constant in `core/spend` (default UTC), applied in queries only; the UI labels the bucket, never re-buckets.

## Proposed amendments (consolidated)

| ID | Severity | Change |
|----|----------|--------|
| A-1 | P0 | Tighten AD-2: pin ProviderPort v1 DTOs + status vocabulary in `ports/provider.port.ts`; type-level contract test both adapters |
| A-2 | P1 | Tighten AD-2 + conventions: branded `MicroUsdInt` on all port money; single conversion point in adapters; documented rounding |
| A-3 | P1 | Tighten AD-5: single estimator (core/cost), estimate frozen at enqueue, reconciliation uses the snapshot; resolve catalog-vs-port estimate source |
| A-4 | P1 | Tighten AD-6 + conventions: reconciliation on both terminal states; `billed` set only there; `ProviderError.billed` → `providerClaimsBilled` hint |
| A-5 | P1 | New AD-9: row stores durable object keys only (`outputs jsonb [{key, contentType, bytes}]`); signed URLs minted per request |
| A-6 | P2 | New AD-10 clause: balance never persisted, one read path; spend shows "to date" only |
| A-7 | P2 | New AD-10 clause: adapter schema is the single parameter-validation authority; catalog is display-only |
| A-8 | P2 | Conventions line: single spend day-bucket TZ constant in core/spend |

## Cross-references (overlaps acknowledged, not duplicated)
Security F-1 (web-process decrypt) constrains where A-6's balance read may execute; security F-6 (signed-URL properties) complements A-5's row-shape rule; webverify F1 (WaveSpeed `/result` cost claim unverified) gates A-4's reconciliation design — if `/result` does carry cost, A-4 simplifies.

## Merge verdict
**OK with notes (conditional)** — gate passes only with the A-1 amendment merged into AD-2 and A-2…A-5 accepted as one-line edits; no finding changes the hexagonal shape, the stack, or the AD set's count beyond one added AD.

*Persistence note: the reviewer subagent had no write-capable tool; the parent persisted this file verbatim from the reviewer's inline return.*