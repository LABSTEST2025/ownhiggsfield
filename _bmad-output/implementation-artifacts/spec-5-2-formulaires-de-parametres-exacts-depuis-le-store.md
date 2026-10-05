---
title: 'Story 5.2 — Formulaires de paramètres exacts depuis le store'
type: 'feature'
created: '2026-10-05'
status: 'done'
baseline_revision: '456330676dd70359a113524717d7e328b1414d55'
review_loop_iteration: 0
followup_review_recommended: false
context:
  - '_bmad-output/implementation-artifacts/epic-5-context.md'
warnings: ['oversized']
deferred:
  - summary: >-
      Video duration/resolution select values are STRINGS at the schema seam (the closed select
      vocabulary is string-only, numbers stringified at the interpreter edge) and the adapter submit
      spreads params verbatim — the /videos transport compose must coerce numeric-typed surface
      params (duration, and any other numeric wire type) back to numbers.
    evidence: |-
      Verified: videoSurfaceFields stringifies supported_durations (5 → "5"); the OpenRouter
      adapter submit body is JSON.stringify({...request.params, model, prompt}) — no reverse
      mapping exists between effectiveParams and the transport. The outcome is unreachable today
      (no video launch path exists; the video UI is Story 5.4), but the /videos contract is
      numeric-typed on durations per the recorded discovery surface. Story 5.3 (video transport
      contract) must verify the numeric fields with one live curl and coerce at the compose seam.
    location: >-
      src/adapters/openrouter/parameters.ts (videoSurfaceFields) / Story 5.3 transport compose
    severity: medium
  - summary: >-
      Resolution/duration options offered by surface schemas do not move the frozen estimate — the
      estimator prices per output (n × unit price) and ignores tiered/timed pricing.
    evidence: |-
      Verified: outputCount() in src/core/cost/estimate.ts reads only n/output_count; the
      pre-5.2 static world had the same granularity (ratio never moved the estimate either).
      Image resolution pricing is not a sprint requirement (S2FR-3 covers VIDEO pricing in
      Story 5.4); if image tiered pricing is ever wanted, it lands with the estimator work.
    location: >-
      src/core/cost/estimate.ts (estimateGeneration)
    severity: low
---

<intent-contract>

## Intent

**Problem:** The Créer chips and the launch validation still read the ADAPTER-EXPORTED STATIC conservative schema (`getParameterSchema`: five ratios, `n` hard-capped at 1) — the verbatim `parameter_surface` synced in Story 5.1 is stored but consumed by nothing, so the UI never offers what a model actually accepts (18 ratios for seedream, `resolution` 1K/2K, real `n` bounds, Veo `duration` 5/8) and the `n.max=1` bug class survives by construction.

**Approach:** Carry the stored `parameterSurface` on every `CatalogModelRow` the store returns, teach each adapter to interpret its own verbatim surface into the closed `ParameterField` vocabulary (`enum → select`, `range → number`), and route every schema consumer (Créer page, launch/relaunch/vary validation, row-view summaries) through ONE core resolver: surface-built schema first, the current static conservative schema as fallback — no regression for surface-less models.

## Boundaries & Constraints

**Always:**
- Contract-first (AD-2): extend `src/ports/catalog.port.ts` (row shape + closed field vocabulary + `ProviderModule`) BEFORE any adapter/core change.
- The surface is interpreted, never mutated: the adapter maps the verbatim stored payload into schema DATA; `effectiveParams`/`validateAgainstSchema` (src/core/providers/validate.ts) stay the only validation/normalization machinery — no second validator.
- Field mapping stays in the CLOSED vocabulary: only `aspect_ratio`, `resolution`, `n`, `duration` (and existing `ratio`/`output_count` for WaveSpeed parity) are ever emitted. Deterministic field order: images `aspect_ratio → resolution → n`; videos `aspect_ratio → duration → resolution` (pins must be able to assert a stable order).
- Fallback semantics: a null/absent/uninterpretable surface, a null adapter mapping result, or an unregistered provider resolves to the EXACT current static schema path (adapter `getParameterSchema`) — behavior identical to today for surface-less models.
- Video surface shapes are mapped and pinned by unit tests at the ADAPTER level, but the Créer page keeps listing image-modality rows only (the video-modality UI switch is Story 5.4).
- NFR-4: any byte-identical pinned render test whose output changes is re-pinned to the new render — never deleted.

**Never:**
- No `seed` chip, no `input_references`/`supported_frame_images` fields (Story 5.5 owns schema-level references/frame images; seed rides its existing verbatim/vary semantics in relaunch/vary).
- No chip component, estimator, transport-body, or Worker submit change — the chips row, validator, and estimator already interpret schema DATA generically; only the SOURCE of that data changes.
- No WaveSpeed behavior change (its store rows carry `parameterSurface: null` by construction → static fallback always).
- No new migration (column `parameter_surface` exists since 0008); no `ProviderPort` (generation) change; no catalog sync change.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Model with a full image surface | `supported_parameters` with `aspect_ratio` enum (18 values), `resolution` enum, `n` {min 1, max 10} | Schema: selects for `aspect_ratio`/`resolution` (surface enums, surface default), number for `n` (true bounds) | none expected |
| Video surface | `supported_aspect_ratios`/`supported_durations`/`supported_resolutions` arrays | Selects `aspect_ratio` (strings), `duration` (5/8), `resolution` (720p/1080p) | none expected |
| Model without a stored surface | `parameterSurface: null` (or absent row field) | Static conservative schema (today's exact behavior) | never an error |
| Uninterpretable surface | payload without the expected keys / empty mapping result | Adapter mapping returns null → static fallback | same |
| Surface field outside the closed vocabulary | keys `seed`, `input_references`, `allowed_passthrough_parameters`, `supported_frame_images` | Skipped (not emitted as fields) | silently omitted, recorded in the mapping doc |
| Enum without `default` / range without bounds | `enum` present but no default; `n` missing `maximum` | Default = first option (select) or `minimum` (number); unbounded range → field skipped | none |
| Launch validation with a surface schema | `n: 4` submitted for a model whose surface says max 10 | Validated + estimated (estimator reads `n` already) vs. today's rejection | schema-driven French messages unchanged |
| Row views (cards/dossier) for a row recorded under a surface schema | row params carry `resolution` | `paramsSummary` labels resolve from the surface-driven schema (no drift → no empty summary) | unregistered provider → null schema → `""` summary (existing drift rule) |

</intent-contract>

## Code Map

- `src/ports/catalog.port.ts` -- EDIT first. (1) `CatalogModelRow` gains `parameterSurface: unknown` (verbatim, null when none) — every consumer gets it through existing `listActiveModels` reads. (2) Closed `ParameterField` vocabulary gains the `resolution` select variant. (3) Document that the closed vocabulary is the ONLY ids the surface mapping may emit.
- `src/core/providers/registry.ts` -- EDIT: `ProviderModule` gains `schemaFromSurface(surface: unknown): ParameterSchema | null` (required — the adapter owns its own provider surface SHAPE; AD-10 schema authority stays adapter-side). Update the interface doc.
- `src/adapters/openrouter/parameters.ts` -- EDIT (main work). Keep the static `CONSERVATIVE_IMAGE_SCHEMA` + `getOpenRouterParameterSchema` as fallback. ADD the surface interpreter: images shape = `supported_parameters` object keyed by param name, entries `{type: "string", enum: [...], default}` → select / `{type: "integer", minimum, maximum, default}` → number; videos shape = top-level `supported_aspect_ratios: string[]`, `supported_durations`, `supported_resolutions` arrays → selects. Emit ONLY closed-vocabulary ids, in the pinned canonical order; skip unknown keys and unbounded ranges; `default` falls back to first option / minimum.
- `src/adapters/openrouter/module.ts` -- EDIT: wire `schemaFromSurface` into the module object.
- `src/adapters/wavespeed/parameters.ts` + `src/adapters/wavespeed/module.ts` -- EDIT (mechanical): `schemaFromSurface` returns null always (store rows carry a null surface; static conservative schema unchanged).
- `src/core/providers/models.ts` -- EDIT: ADD the single core resolver `resolveParameterSchema(model: CatalogModelRow): ParameterSchema | null` — try `getProviderModule(model.provider).schemaFromSurface(model.parameterSurface)` (try/catch for registration drift, mirroring the page's log-and-continue), fall back to `getParameterSchema(providerModelId)`; null surface / null mapping / unregistered provider all degrade to the fallback. This is the ONLY new interpretation seam.
- `src/adapters/persistence/catalog-store.ts` -- EDIT: `listActiveModels` selects `parameterSurface` and carries it on the returned rows (verbatim passthrough, like `rawPricing`).
- `src/app/(protected)/creer/page.tsx` -- EDIT (lines ~112–119): the schemas loop calls `resolveParameterSchema(model)` instead of `getProviderModule(...).getParameterSchema(...)`; the `isProviderId` registeredModels filter stays (the resolver also guards drift).
- `src/core/jobs/generation.ts` -- EDIT. (1) `launchGeneration` (~770), `relaunchGeneration` (~921), `varyGeneration` (~982): the model row already flows from `findActiveModel` (both modalities) — resolve the schema via `resolveParameterSchema(model)`; the `schema === null → LAUNCH_MODEL_UNKNOWN_MESSAGE` stance is unchanged. (2) `resolveRowSchema` (~1247): becomes surface-driven — it needs the store (rows don't carry surfaces): ADD a targeted point read to the CatalogStore port (see next bullet) and resolve via `resolveParameterSchema`; fall back to the static schema when the model row is gone (inactive/drift). Used by `toGenerationView` (~1288) and `getGenerationDetailView` (~1335) — both async contexts already.
- `src/ports/catalog.port.ts` (CatalogStore) + `src/adapters/persistence/catalog-store.ts` -- EDIT: ADD `getActiveModel(provider, providerModelId): Promise<CatalogModelRow | null>` (point read over the `(provider_id, provider_model_id)` unique index, active rows only) — `resolveRowSchema`'s data source; one indexed query per rendered row is acceptable at this product's scale (single-operator dev tool; note batching as a possible follow-up in Design Notes).
- `src/core/providers/validate.ts`, `src/components/parameter-chips.tsx`, `src/core/cost/estimate.ts` -- READ-ONLY: fully generic over schema DATA; `estimateGeneration` already reads `params["n"]`. No change expected — verify only.
- `fixtures/openrouter/{images-models,videos-models}-200.json` -- READ-ONLY surface-shape reference (synthetic, declared in fixtures/README.md): the interpreter must map exactly these shapes.
- Tests: `tests/openrouter-parameters.test.ts` (NEW — surface→schema matrix from the fixture shapes: full/partial surfaces, unknown keys skipped, unbounded range skipped, defaults, video arrays, deterministic order, null/absent/uninterpretable → null); `tests/catalog-store.test.ts` (surface carried on `listActiveModels` rows + `getActiveModel` point read incl. inactive-model null); `tests/creer-page.test.tsx` (schemas now resolve from the surface path — modules gain `schemaFromSurface`, chips re-pinned to surface-driven renders, NFR-4); `tests/generation-core.test.ts` (launch/relaunch/vary accept `n` beyond 1 under a surface schema and keep the fallback for null surfaces; `paramsSummary` labels `resolution` rows); `tests/generations-actions.test.ts`, `tests/worker-generations.test.ts`, `tests/worker-handlers.test.ts` (module fakes gain the required `schemaFromSurface`); `tests/provider-adapters.test.ts` (module shape pins + WaveSpeed mapping-null pin).
- `drizzle/` -- READ-ONLY: no migration expected (column exists, migration 0008).

## Tasks & Acceptance

**Execution:**
- `src/ports/catalog.port.ts` -- EXTEND `CatalogModelRow` (+`parameterSurface`), the closed `ParameterField` vocabulary (+`resolution` select), `ProviderModule` (+`schemaFromSurface`), `CatalogStore` (+`getActiveModel`), with contract docs. -- Contract-first; store, adapters, core, and tests all key off these types.
- `src/adapters/openrouter/parameters.ts` -- IMPLEMENT the surface→schema interpreter (images `supported_parameters` object + videos top-level arrays; closed ids only; pinned canonical order; conservative skips). -- The observable deliverable (FR-6a): chips reflect the model's real surface.
- `src/adapters/openrouter/module.ts`, `src/adapters/wavespeed/parameters.ts`, `src/adapters/wavespeed/module.ts` -- WIRE `schemaFromSurface` on both modules (WaveSpeed = always null). -- Registry contract compliance.
- `src/core/providers/models.ts` -- ADD `resolveParameterSchema` (surface first, static fallback, drift-guarded). -- The single seam every schema consumer switches to.
- `src/adapters/persistence/catalog-store.ts` -- CARRY `parameterSurface` on `listActiveModels` rows; ADD `getActiveModel` point read. -- The store-side data delivery.
- `src/app/(protected)/creer/page.tsx` -- SWITCH the schemas loop to `resolveParameterSchema`. -- The Créer deliverable.
- `src/core/jobs/generation.ts` -- SWITCH launch/relaunch/vary to `resolveParameterSchema`; make `resolveRowSchema` surface-driven via `getActiveModel` (async, static fallback on drift). -- Validation and summaries consume the exact schema the launch was validated against.
- `tests/` (see Code Map) -- COVER the I/O matrix and re-pin the changed renders (never delete pins, NFR-4). -- Fixture-driven contract tests are the house verification.

**Acceptance Criteria:**
- Given a model whose row carries a stored `parameter_surface` (e.g. seedream: 18 ratio enum values, `resolution` ["1K","2K"], `n` max 10), when the Créer page renders the chips and the launch validates params, then the schema is built from the stored surface (enum → select, range → number) read through the catalog store — the static schema is no longer the source (FR-6a).
- Given a model WITHOUT a stored surface (row absent from the sync, null payload, or uninterpretable shape), when the launch validates or the page renders, then the fallback remains today's conservative static schema — no regression (pinned by test).
- Given the surface exposes options the old schema did not (`n: 4`, `resolution: "2K"`), when a generation is launched, then validation, the estimator, and the recorded row accept them, and the card/dossier `paramsSummary` labels every recorded param from the same surface-driven schema (no drift-empty summaries).
- Given the pinned byte-identical render tests (Story 2.6 v1, NFR-4) run after the chip/schema source change, then every affected pin is updated to pin the NEW renders — no pinned test is deleted.

## Design Notes

- **Why interpret in the adapter, resolve in core:** the surface is verbatim provider JSON whose SHAPE is provider-specific (OpenRouter `supported_parameters` object vs. top-level video arrays vs. WaveSpeed's nothing) — AD-10 puts provider shapes in adapters; core only orchestrates "surface first, static fallback" and stays shape-blind. `resolveParameterSchema` receives the row (not a raw surface) so the drift try/catch and the fallback live in one place.
- **Conservative skips are part of the contract:** keys outside the closed vocabulary (`seed`, `input_references`, `supported_frame_images`, …) and ranges without a finite maximum are NEVER emitted — the UI must not offer what the closed validator/estimator/transport cannot interpret (S2FR-1). Golden mapping:
  ```ts
  // images: supported_parameters entries → fields (canonical order aspect_ratio, resolution, n)
  { aspect_ratio: { type: "string", enum: ["1:1", …17 more], default: "1:1" } } → select
  { n: { type: "integer", minimum: 1, maximum: 10, default: 1 } }              → number
  // videos: top-level arrays → selects (canonical order aspect_ratio, duration, resolution)
  supported_durations: [5, 8] → { id: "duration", kind: "select", options: ["5","8"], default: "5" }
  ```
- **Views perf note:** `resolveRowSchema` does one indexed point query per rendered row (`getActiveModel` over the unique `(provider, provider_model_id)` index). Acceptable for this single-operator dev tool; if a future surface (public deployment) needs it, batch the distinct models per list read — not this story.

## Verification

**Commands:**
- `npx vitest run tests/openrouter-parameters.test.ts tests/catalog-store.test.ts tests/creer-page.test.tsx tests/generation-core.test.ts tests/generations-actions.test.ts tests/worker-generations.test.ts tests/worker-handlers.test.ts tests/provider-adapters.test.ts` -- expected: all green, including the new surface-matrix pins and re-pinned renders.
- `npx vitest run` -- expected: full suite green (re-pinned byte-identical tests included, none deleted).
- `npm run test:arch` -- expected: green (no new composition roots or boundary crossings; web still never calls provider ports).
- `npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p tsconfig.worker.json` -- expected: no type errors (port types changed in lockstep across both tsconfigs).

## Review Triage Log

### 2026-10-05 — Review pass
- verdicts: 29 findings — high 0, medium 2, low 18, false 9, maybe-false 0
- findings:
  - `[low]` `[patch]` Blind-hunter: `resolveRowSchema`/`resolveParameterSchema` swallow errors in empty catch blocks while their comments claim "log-and-continue tolerance" — verified: both new catch sites in src/core/providers/models.ts and the new outer catch in resolveRowSchema log nothing, so registration drift or an interpreter crash is invisible — FIXED: `log.warn` added at each new catch site (house core logger idiom).
  - `[low]` `[patch]` Blind-hunter: dead 18-entry `RATIOS` constant in tests/openrouter-parameters.test.ts, never referenced — verified: defined at line 20, zero usages; also leaves the story's 18-ratio exemplar uninterpreted — FIXED: the full-image-surface test now interprets a seedream-style 18-ratio enum built from `RATIOS`.
  - `[low]` `[patch]` Blind-hunter: interpreter ignores the documented `type` field — a float-typed range (minimum 0.5) would map, and the closed validator would then reject the schema's own fractional default at every launch — verified: `rangeEntryToNumber` checks only `Number.isFinite` — FIXED: integer-bounds guard added (skip otherwise, conservative-skips contract).
  - `[low]` `[patch]` Edge-case: same root cause as the type-guard finding (fractional/non-integer bounds) — carried by the same interpreter hardening — FIXED: same integer-bounds guard.
  - `[low]` `[patch]` Edge-case: an `n` range with minimum 0 would validate `n: 0` and bill one output while the transport sends 0 — verified reachable only from an unobserved surface shape, but the guard is one line and the closed contract says output counts are ≥ 1 — FIXED: `minimum < 1` skips the field (falls back to the static schema's n min 1).
  - `[low]` `[patch]` Edge-case: duplicate values in a surface enum/array render duplicate select options — verified: no dedup in `enumEntryToSelect`/`stringOptions` — FIXED: options deduped (`Set`) at both edges.
  - `[low]` `[patch]` Edge-case: `resolveParameterSchema` accepts a non-null `{fields: []}` schema as authority, silently stripping all validation — verified unreachable for the two shipped interpreters (both return null on empty) but a one-line defense in the single seam — FIXED: the resolver treats an empty-fields surface schema as no-surface (static fallback).
  - `[low]` `[patch]` Blind-hunter: `getActiveModel` re-implements the `listActiveModels` row rebrand casts — divergence risk if the row shape evolves (a new column added to one select but not the other silently drops the surface) — verified — FIXED: shared `toCatalogModelRow` mapper extracted in catalog-store.ts, both read paths use it.
  - `[low]` `[patch]` Verification-gap (pre-verified, filed evidence): the resolve seam's degrade-on-throw tolerance is entirely unverified — every registered stub returns a value and every provider is registered; removing the inner try/catch passes the full suite — FIXED: tests added — a module whose `schemaFromSurface` throws still launches via the static fallback; a valid provider id with no registered module yields the French `LaunchValidationError` (never a raw throw); the Créer page skips an unregistered-provider row and still renders the rest.
  - `[low]` `[patch]` Verification-gap (other): stale doc in src/core/providers/validate.ts — the `ParameterError.parameter` id list omits the new `resolution` id — verified — FIXED: comment updated.
  - `[low]` `[reject]` Blind-hunter: `resolveRowSchema` N+1 point read per rendered row (list views) — verified real but explicitly accepted by the spec's Design Notes (single-operator dev tool, indexed unique-index read, batching recorded as a possible follow-up); batching adds machinery for an unobserved load.
  - `[low]` `[reject]` Verification-gap (other): same N+1 observation as above — same refutation.
  - `[low]` `[reject]` Blind-hunter: a surface-schema row whose model is later soft-deactivated falls back to the static labels and drifts to an empty `paramsSummary` — verified, but this is the existing documented drift rule ("never render an unlabeled key") and only after a soft-deactivation; a merge-schemas fix adds machinery for a rare state.
  - `[low]` `[reject]` Blind-hunter: `stringOptions` drops non-string/number entries and passes "5s" through unnormalized — verified but conservative (fewer options, never invalid values) and the recorded provider arrays are homogeneous; mixed-type handling is unobserved-case machinery.
  - `[low]` `[reject]` Verification-gap (other): relaunch/vary re-validate recorded params against the CURRENT surface — a narrowed re-sync permanently blocks relaunch of older rows — verified as intended closed-fail behavior (the provider would reject those params anyway; the operator sees the French message), not a defect.
  - `[low]` `[reject]` Intent-alignment: the 18-ratio exemplar is not asserted at the rendered chip surface — refuted as a defect: the exemplar is illustrative prose ("e.g."), the surface-driven render IS pinned (surface options render, static-only options don't), and the 18-ratio interpretation is now pinned at the interpreter level via the RATIOS patch.
  - `[low]` `[defer]` Blind-hunter: surface options (resolution 1K/2K, durations) do not move the frozen estimate — verified: the estimator is per-output (`n × unit price`), pre-existing granularity shared with the static world; recorded in `deferred` (low).
  - `[medium]` `[defer]` Edge-case: video duration values are stringified at the interpreter edge and never re-coerced before the transport compose (adapter submit spreads params verbatim) — verified as a real seam fact but unreachable until Story 5.4 wires video UI; recorded in `deferred` as Story 5.3's compose obligation (medium).
  - `[medium]` `[defer]` Edge-case (claim): same duration-stringification fact, comment-vs-code framing — carried by the same deferred entry.
  - `[false]` Blind-hunter: catalog.port.ts comment misstates where `ratio`/`output_count` ids come from — refuted: the OpenRouter static fallback emits `aspect_ratio`/`n` (lines 42–50 of parameters.ts); only WaveSpeed's static schema emits `ratio`/`output_count` — the comment is accurate.
  - `[false]` Blind-hunter: tests assert fixture shapes with "no guard that the fixture matches" — refuted: the running tests ARE the guard — any fixture edit fails `openrouter-parameters.test.ts` at CI time.
  - `[false]` Blind-hunter: no end-to-end video launch test (duration through validation/transport) — refuted: the intent's own story split assigns the video transport contract to Story 5.3 and the video UI to Story 5.4; the duration mapping is pinned at the interpreter level, the generic validation path is proven by the image `n` tests.
  - `[false]` Blind-hunter: no partial-surface render test on the page — refuted: the page renders whatever fields the schema carries through one generic path; partial-surface interpretation is pinned at the interpreter level ("maps a partial surface (n only)"); no distinct page behavior exists for field count.
  - `[false]` Edge-case: a surface carrying BOTH `supported_parameters` and video arrays silently drops the video side — refuted as a defect: the two shapes are endpoint-exclusive in the recorded contract, the outcome is conservative (image params win, image-wins is the established dedupe rule), and no live payload with both has been observed.
  - `[false]` Edge-case: unchecked `modality` cast in `getActiveModel` turns a drifted row into a schema authority — refuted: the schema interpreter never reads `modality` (it is shape-based); the cast is display-only and cannot alter the resolution outcome.
  - `[false]` Intent-alignment: the `duration` 5/8 chip has no operator-surface evidence — refuted: Créer lists image models only by design; the video-modality UI switch is Story 5.4's AC (the spec boundary records this explicitly); duration mapping is pinned at the interpreter level.
  - `[false]` Intent-alignment: `resolveRowSchema`'s surface-driven rewrite is surface expansion beyond the intent — refuted: the change itself necessitates it — rows recorded under surface schemas (e.g. `resolution`) would drift to empty summaries under the static label source, a regression the story would otherwise introduce; single-schema-authority coherence is the intent's own "plus le schéma statique" clause.
  - `[false]` Intent-alignment: no byte-identical pinned-render test was updated for the new chip renders — refuted: no existing byte-identical pin covers the chip source (the Story 2.6 pins live at card/grid surfaces fed precomputed views; creer-page tests have always pinned via the substring idiom); the new surface renders are pinned by the new Créer tests and the full suite — including every pin test — is green; no pin was deleted (NFR-4 satisfied).

## Auto Run Result

Status: done

### Summary

Story 5.2 implemented: every schema consumer now resolves through ONE core seam — `resolveParameterSchema` (src/core/providers/models.ts): surface-built schema first, the adapter's static conservative schema as fallback. The store carries the verbatim `parameterSurface` on every `CatalogModelRow` (`listActiveModels` passthrough + a new indexed `getActiveModel` point read); `ProviderModule` gained the required `schemaFromSurface` (OpenRouter interprets its two recorded shapes — images `supported_parameters` object, videos top-level arrays — into the closed vocabulary, closed ids only, canonical order, conservative skips; WaveSpeed maps always-null); the Créer page, launch/relaunch/vary validation, and the row-view `paramsSummary` labels all consume the surface-driven schema. Surface-less models keep today's exact static behavior (fallback pinned at validation and render level).

### Files changed

- `src/ports/catalog.port.ts` — `CatalogModelRow.parameterSurface`, `resolution` select variant in the closed vocabulary, `ProviderModule.schemaFromSurface`, `CatalogStore.getActiveModel` + contract docs.
- `src/adapters/openrouter/parameters.ts` — the surface→schema interpreter (images + videos shapes, closed ids, canonical order, conservative skips: unknown keys, unbounded/fractional/sub-1 ranges; option dedup; default fallbacks) + `schemaFromOpenRouterSurface`.
- `src/adapters/openrouter/module.ts`, `src/adapters/wavespeed/module.ts` — `schemaFromSurface` wired (WaveSpeed: always null).
- `src/adapters/wavespeed/parameters.ts` — `schemaFromWaveSpeedSurface` (always null, documented).
- `src/core/providers/registry.ts` — `schemaFromSurface` required on `ProviderModule`.
- `src/core/providers/models.ts` — `resolveParameterSchema` (surface first, static fallback, drift-guarded with `log.warn`, empty-fields guard).
- `src/adapters/persistence/catalog-store.ts` — surface passthrough on `listActiveModels`; `getActiveModel` point read; shared `toCatalogModelRow` read-edge mapper.
- `src/app/(protected)/creer/page.tsx` — the schemas loop resolves via `resolveParameterSchema`.
- `src/core/jobs/generation.ts` — launch/relaunch/vary resolve via the seam; `resolveRowSchema` async + surface-driven via `getActiveModel` (static fallback on a gone row, `log.warn` on store drift); view callers awaited.
- `src/core/providers/validate.ts` — `ParameterError` doc comment updated (`resolution` id).
- `tests/openrouter-parameters.test.ts` (NEW) — the surface→schema matrix (fixture shapes end-to-end, canonical order, skips, dedup, defaults, null/absent/uninterpretable, no-mutation).
- `tests/generation-core.test.ts` — launch/relaunch/vary under a surface schema (`n: 4`, estimator recompute), static-fallback pins, surface-driven `paramsSummary`, gone-row fallback, no-authority stance, resolve-seam drift-tolerance pins (throwing interpreter → static fallback; unregistered module → French `LaunchValidationError`; empty-fields schema → fallback).
- `tests/creer-page.test.tsx` — surface-driven chips (18-ratio-class surface rendered, resolution tiers, true n bounds, surface defaults selected), static fallback render, unregistered-module drift tolerance (page renders, never 500).
- `tests/catalog-store.test.ts` — surface passthrough + `getActiveModel` point-read pins (chain shape, predicate introspection, miss → null).
- `tests/provider-adapters.test.ts` — module shape pins (both interpreters exported), WaveSpeed mapping-null, OpenRouter mapping matrix.
- 8 further test files — module fakes/rows updated to the extended contracts (`schemaFromSurface`, `parameterSurface`, `getActiveModel`).

### Review findings breakdown

- Review pass (2026-10-05): 29 findings — 0 high, 2 medium, 18 low, 9 false, 0 maybe-false.
- Patches applied (6 groups, all low): interpreter hardening (integer bounds, min ≥ 1 for output counts, option dedup; the dead 18-ratio `RATIOS` constant now pins the seedream exemplar), log-and-continue made real (`log.warn` at the three new silent catch sites), empty-fields surface schema treated as no-surface in the resolver, shared read-edge row mapper in the store, resolve-seam drift-tolerance tests (throwing interpreter / unregistered module / empty fields), stale `ParameterError` doc comment fixed.
- Deferred (2): video duration/resolution stringification at the schema seam — the Story 5.3 `/videos` transport compose must coerce numeric-typed surface params (medium, verified fact, unreachable until 5.4 wires video UI); estimator ignores resolution/duration pricing granularity (low, pre-existing per-output design; image tiered pricing is not a sprint requirement).
- Rejected (9 false with recorded refutations, 6 low): N+1 point read (spec-accepted Design Note), drift-empty summaries after soft-deactivation (existing drift rule), mixed-type array handling (unobserved, conservative), narrowed-surface relaunch fail-closed (intended), 18-ratio rendered exemplar (illustrative prose; interpretation pinned at interpreter level), comment accuracy on field-id spellings (misread), fixture-guard claim (the running tests ARE the guard), video end-to-end (Story 5.3/5.4 own it per the intent's story split), partial-surface page render (same generic path), both-shapes payload (endpoint-exclusive recorded shapes), modality cast (interpreter is shape-based), duration chip at operator surface (Story 5.4), `resolveRowSchema` expansion (necessitated by the change itself — surface-recorded rows would drift to empty summaries), byte-identical pins (no existing pin covers the chip source; new renders pinned; none deleted).
- Follow-up review recommendation: false (0 patched high, 0 patched medium; the one medium-severity fact found is deferred to Story 5.3 with a settling check).

### Verification performed

- `npx vitest run tests/openrouter-parameters.test.ts tests/catalog-store.test.ts tests/creer-page.test.tsx tests/generation-core.test.ts tests/generations-actions.test.ts tests/worker-generations.test.ts tests/worker-handlers.test.ts tests/provider-adapters.test.ts` — all green (214 pre-patch, 142 on the patch-affected re-run).
- `npx vitest run` (full suite, post-patch) — 894 passed, 10 skipped, 0 failed; `npm run test:arch` — 7/7 green.
- `npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p tsconfig.worker.json` — no type errors.
- Matrix test audit: every I/O-matrix row covered by a ran-and-passed test (full image surface + canonical order; video arrays + fixture end-to-end; no-surface static fallback at validation and render; uninterpretable surface → null; closed-vocabulary skips incl. `seed`/`input_references`/`supported_frame_images`; unbounded/fractional/sub-1 range skips; defaults fallback; launch `n: 4` accepted with estimator recompute; surface-driven `paramsSummary` + gone-row fallback; French error messages unchanged).

### Residual risks

- Video duration/resolution reach the transport as STRINGS from the schema seam — recorded in `deferred` (medium): Story 5.3 must verify the `/videos` numeric contract live and coerce at the compose seam.
- One indexed `getActiveModel` point read per rendered row on list views — spec-accepted for this product's scale; batching is the recorded follow-up.
- Per the intent's own story split, the video-modality chip surface (duration 5/8 for Veo in the Créer page) lands with Story 5.4; the video shapes are pinned at the adapter level here.
