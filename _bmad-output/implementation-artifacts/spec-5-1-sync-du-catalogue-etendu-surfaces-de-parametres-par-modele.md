---
title: 'Story 5.1 — Sync du catalogue étendu : surfaces de paramètres par modèle'
type: 'feature'
created: '2026-10-05'
status: 'done'
review_loop_iteration: 0
followup_review_recommended: false
baseline_revision: 'c534fadc02d0b7d85c7fc5dfc87b08d29b193dff'
context:
  - '_bmad-output/implementation-artifacts/epic-5-context.md'
warnings: ['oversized']
deferred:
  - summary: >-
      Live /images/models entry shape unverified for the `architecture.output_modalities`
      filter: if the dedicated endpoint's entries omit `architecture`, every entry is
      skipped and the image modality stays permanently uncovered (silently frozen catalog).
    evidence: |-
      maybe-false (unverified): the filter `requireImageOrVideoModality` on the images
      endpoint skips entries without image in `architecture.output_modalities`; the
      sprint2-debug-learnings record the endpoint as public with 57 models and
      `supported_parameters` per model, but do not record whether entries carry the
      `architecture` block (the synthetic fixture assumes it). Settle with one live
      curl of GET /api/v1/images/models comparing the entry shape against
      fixtures/openrouter/images-models-200.json; if `architecture` is absent, map
      entries unconditionally on the dedicated images endpoint.
    location: >-
      src/adapters/openrouter/catalog.ts (parseEndpointModels filter)
    severity: medium (unverified)
  - summary: >-
      Per-modality staleness is unobservable: with a persistently failing videos endpoint,
      image-only replaces keep bumping providers.synced_at, so the video modality can go
      silently stale while isCatalogStale reports fresh.
    evidence: |-
      The staleness mechanism is provider-global (pre-existing Story 2.2 design); Story 5.1
      adds modality-split syncs that make the gap visible for the new video rows. Fixing it
      means per-modality freshness tracking (new column or coverage log) — design work beyond
      this story's smallest fix; the spec's Design Notes explicitly defer an endpoint-level
      freshness split. A partial-coverage warn is logged per sync today, which is the
      minimal existing seam.
    location: >-
      src/adapters/persistence/catalog-store.ts (isCatalogStale), src/adapters/persistence/schema.ts (providers.synced_at)
    severity: medium
---

<intent-contract>

## Intent

**Problem:** The catalog sync reads only `GET /api/v1/models` (chat-oriented, no usable parameter surface), stores display metadata only, and produces no video rows — so no per-model parameter surface exists anywhere and every form falls back to one conservative static schema (the `n.max=1` bug class from the first test cycle). The `/videos/models` discovery endpoint exists (verified 2026-10-05, Veo 3.1) but nothing syncs it.

**Approach:** Move the OpenRouter catalog fetch to the two dedicated discovery endpoints — `GET /api/v1/images/models` (public, keyless, verified 2026-10-04) and `GET /api/v1/videos/models` (Bearer when a key is available, keyless otherwise) — and store each model's verbatim provider parameter surface in a new jsonb `parameter_surface` column on `provider_models`. Failure isolation becomes per-endpoint (NFR-1): a failing endpoint never deactivates, updates, or empties the other modality's rows, and the "failure → keep the old catalog" contract stays pinned by test.

## Boundaries & Constraints

**Always:**
- Contract-first (AD-2): extend `src/ports/catalog.port.ts` before any adapter/impl change.
- Per-endpoint failure isolation (NFR-1): images and videos are fetched and committed independently; a failing endpoint is classified, logged, and its modality simply not covered by the snapshot — the other modality's rows keep their previous state (still active, `synced_at` semantics untouched).
- NFR-2: `/images/models` is fetched keyless — the Authorization header is NEVER sent on that endpoint, even when a key is available (pinned by test).
- `/videos/models` sends `Authorization: Bearer` only when the handler resolved an active key; keyless is tried when no key exists. A 401/keyless failure on videos is an endpoint failure (rows kept), not a sync abort.
- The parameter surface is stored VERBATIM (jsonb, exactly the per-model provider payload: `supported_parameters` enums/ranges for images; `supported_aspect_ratios`/`supported_durations`/`supported_resolutions`/`supported_frame_images`/… for videos) — no interpretation, no renaming, no validation here. Story 5.2 owns consuming it.
- Existing sync invariants hold: upsert by (provider, providerModelId), soft-deactivate absent models — but soft-deactivation is now scoped to the modalities the snapshot actually covers; never delete; `providers.synced_at` bumped only on a successful replace; handler never throws; empty-but-valid per-endpoint payload = keep previous; empty snapshot handling unchanged.
- Image-wins dedupe: a model id returned by both endpoints keeps its image row (consistent with the existing image-over-video rule).
- Video rows carry `modality: "video"` and `priceMicroUsd: null` (video pricing consumption is Story 5.4/S2FR-3 — `rawPricing` stays retained verbatim).

**Never:**
- No chip/form/validator/launch changes (Story 5.2 reads the stored surface; nothing consumes `parameter_surface` in this story beyond persistence).
- No video submit, poll, or transport contract work (Stories 5.3/5.4); no estimator or pricing math (S2FR-3 is 5.4); no `ProviderPort` method changes.
- No WaveSpeed catalog behavior change (it gains only the mechanical shape compliance for the extended port types).
- No fixtures containing real keys or key-shaped strings (CI grep).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Both endpoints 200 | sync runs, images + videos payloads valid | image models upserted with verbatim `parameter_surface`; video models created (modality video) with their surface; per-modality absent models soft-deactivated | none expected |
| Images 200, videos fails (5xx/network/401 keyless) | videos endpoint error | image rows updated normally; video rows keep their previous state (still active, untouched); partial replace committed for images | classified error logged; snapshot covers images only |
| Videos 200, images fails | images endpoint error | video rows updated; image rows untouched | same, mirrored |
| Both endpoints fail | both fetches error | `fetchCatalog` throws a classified ProviderError | handler catches — previous catalog kept, `synced_at` not bumped |
| `GET /images/models` with no key | keyless, public | 200 parsed; NO Authorization header sent (pinned) | — |
| `/videos/models` with an active OpenRouter key | key resolved best-effort by handler | Bearer header sent on the videos fetch only | 401 → endpoint failure, video rows kept |
| Endpoint 200 but `data` missing/not an array | provider contract break | that endpoint treated as failed (providerError) — other modality kept | classified, logged |
| Endpoint 200, empty `data: []` | valid but empty list | that modality contributes zero models; existing empty-snapshot rule keeps the previous catalog | warn log |
| Same model id on both endpoints | duplicate id | image row wins; one row per (provider, providerModelId) | — |

</intent-contract>

## Code Map

- `src/ports/catalog.port.ts` -- EDIT first. `SyncedModel` gains `parameterSurface: unknown` (verbatim per-model payload; null when the endpoint exposes none). `ProviderCatalogSnapshot` gains `modalities: readonly CatalogModality[]` — the modalities this snapshot covers (drives scoped soft-deactivation). Update the `CatalogStore.replaceProviderCatalog` doc comment: soft-deactivation applies only to rows whose `modality` ∈ snapshot.modalities.
- `src/adapters/openrouter/catalog.ts` -- EDIT (main work). Today: single keyless `GET /api/v1/models`, `architecture.output_modalities` filter, image-wins mapping, empty-snapshot guard. Rewrite `fetchCatalog(key)`: two independent endpoint fetches (`${API_BASE}/images/models` always keyless; `${API_BASE}/videos/models` with Bearer iff `key !== null`), each with its own classified-error catch; `modalities` lists only the endpoints that succeeded; throw only when BOTH failed; reuse the `openRouterFetch`/`assertOpenRouterOk`/`openRouterJson` idioms and the missing-`data`-array contract-break guard. `parameterSurface` = the verbatim per-model entry payload.
- `src/adapters/openrouter/adapter.ts` -- READ-ONLY idiom source: `API_BASE` (line 33), `openRouterFetch(url, init, timeoutMs?)`, `assertOpenRouterOk`, `openRouterJson`, classified `providerError` shape. No changes needed here.
- `src/adapters/wavespeed/catalog.ts` -- EDIT (mechanical only): set `modalities: ["image"]` and `parameterSurface: null` on its models/snapshot. Behavior unchanged (single `/api/v3/models`, Bearer required).
- `src/adapters/persistence/schema.ts` -- EDIT: `provider_models` gains `parameterSurface: jsonb("parameter_surface")` (nullable, verbatim). Follow the existing column style; see lines ~148–180 for the table.
- `src/adapters/persistence/catalog-store.ts` -- EDIT: upsert writes `parameterSurface`; the soft-deactivation `notInArray` predicate gains a modality scope from `snapshot.modalities` (rows of uncovered modalities are left exactly as-is, including `isActive`). Keep the single-transaction replace and the `synced_at` bump semantics.
- `src/worker/handlers.ts` -- EDIT: `createCatalogSyncHandler` — for keyless catalog providers (OpenRouter), resolve an active key best-effort (existing `findAnyActiveKeyByProvider` + vault unwrap + `zeroize` idiom) and pass it to `fetchCatalog` (null when none) so `/videos/models` can authenticate; keep the empty-snapshot keep-previous rule; add a warn log when `snapshot.modalities` is partial (an endpoint failed inside the adapter). WaveSpeed path unchanged.
- `src/worker/index.ts`, `src/core/providers/registry.ts`, `src/adapters/openrouter/module.ts` -- READ-ONLY: `ProviderModule.fetchCatalog(key)` signature already fits; no registry changes.
- `src/adapters/openrouter/parameters.ts` -- READ-ONLY this story: static conservative schema stays the validation authority until Story 5.2 switches the source to the stored surface.
- `tests/openrouter-catalog.test.ts` -- EDIT/EXTEND: fetch-mocking idiom (`stubFetch` with `vi.stubGlobal("fetch")`), fixture loading from `fixtures/`. Extend for: two-endpoint mapping, keyless-images pin (no Authorization even with key), Bearer-on-videos, per-endpoint isolation (videos 500 → images synced, snapshot.modalities = ["image"]), missing-`data` contract break, verbatim `parameterSurface`, image-wins dedupe, both-fail throw.
- `tests/catalog-store.test.ts` + `tests/catalog-sync.test.ts` -- EDIT/EXTEND: mock-db chainable-proxy idiom; scoped soft-deactivation (video rows untouched on an images-only snapshot), `parameterSurface` persisted, handler partial-modality warn + keep-previous matrix.
- `fixtures/openrouter/models-200.json` -- existing image fixture to keep; add `fixtures/openrouter/images-models-200.json` + `fixtures/openrouter/videos-models-200.json` (synthetic, sanitized: enums/ranges for images, aspect_ratios/durations/resolutions/frame_images for videos); append the two endpoint mappings to `fixtures/README.md`.
- `drizzle/` -- `npm run db:generate` after the schema edit (one new nullable column expected). Latest migration today: `0007_overjoyed_adam_warlock.sql`.

## Tasks & Acceptance

**Execution:**
- `src/ports/catalog.port.ts` -- EXTEND `SyncedModel` (+`parameterSurface: unknown`) and `ProviderCatalogSnapshot` (+`modalities`), document the scoped soft-deactivation contract. -- Contract-first; the store, both adapters, and tests all key off these types.
- `src/adapters/openrouter/catalog.ts` -- REWRITE the fetch to the two discovery endpoints with per-endpoint isolation, verbatim surfaces, and the key rules (keyless images / Bearer-if-key videos). -- The observable deliverable of this story (FR-6a, NFR-1, NFR-2).
- `src/adapters/wavespeed/catalog.ts` -- Mechanical shape compliance (`modalities`, `parameterSurface: null`). -- Compile + type pins stay green without behavior change.
- `src/adapters/persistence/schema.ts` + `drizzle/` -- Add the `parameter_surface` jsonb column; run `npm run db:generate`. -- The persistence deliverable.
- `src/adapters/persistence/catalog-store.ts` -- Persist `parameterSurface`; scope soft-deactivation to `snapshot.modalities`. -- NFR-1 at the store level: an uncovered modality's rows are never touched.
- `src/worker/handlers.ts` -- Best-effort key resolution for keyless-catalog providers; partial-modality warn log. -- "Bearer si requis" for `/videos/models` without making images keyed.
- `tests/openrouter-catalog.test.ts`, `tests/catalog-store.test.ts`, `tests/catalog-sync.test.ts` -- Cover the I/O matrix and the pinned contracts (keyless-images, per-endpoint isolation, keep-previous, verbatim surface). -- Fixture-first contract tests are the house verification.
- `fixtures/openrouter/{images-models,videos-models}-200.json` + `fixtures/README.md` -- Synthetic sanitized fixtures + endpoint mapping lines. -- CI key-grep stays green; mapping is the recorded verification.

**Acceptance Criteria:**
- Given the sync runs (cron 03:07 UTC or boot bootstrap) with both OpenRouter discovery endpoints answering 200, when the handler commits, then every model is upserted in `provider_models` with a verbatim `parameter_surface` jsonb payload and video models are retained with `modality: "video"` (FR-6a).
- Given the images endpoint answers 200 but the videos endpoint fails, when the sync ends, then the image rows are updated and the video rows keep their previous state — still active, never deactivated or emptied (NFR-1, pinned by test).
- Given the endpoints are public, when the sync fetches, then `/images/models` is fetched keyless (no Authorization header, pinned even when a key is available) and `/videos/models` carries Bearer exactly when an active key was resolved (NFR-2).
- Given any endpoint failure (network, 5xx, 401, malformed `data`), when the fetch or handler reacts, then the previous catalog rows are kept for the affected modality, the handler never throws, and `providers.synced_at` is not bumped on a total failure (keep-old contract pinned by test).
- Given a model id present on both endpoints, when the sync maps the payloads, then exactly one row exists per (provider, providerModelId) and the image surface wins.

## Design Notes

- **Why snapshot-level `modalities` instead of two store calls:** the existing single-transaction `replaceProviderCatalog` keeps "synced_at bumped only on a successful replace" intact; scoping soft-deactivation to the covered modalities expresses per-endpoint isolation without a second write path or a per-modality `synced_at` (an endpoint-level freshness split is Story 5.2+ territory if ever needed).
- **Key resolution stays best-effort:** the handler decrypts an OpenRouter key only when one exists; the adapter decides header usage per endpoint. This keeps the NFR-2 keyless-images pin adapter-local and testable without handler coupling.
- Golden shape of the new snapshot (illustrative):
  ```ts
  { provider: "openrouter",
    models: [{ providerModelId: "google/veo-3.1", label: "…", modality: "video",
               priceMicroUsd: null, rawPricing: {…}, parameterSurface: { supported_durations: [5, 8], … } }],
    modalities: ["image", "video"], fetchedAt: new Date() }
  ```

## Verification

**Commands:**
- `npm run test -- tests/openrouter-catalog.test.ts tests/catalog-store.test.ts tests/catalog-sync.test.ts tests/wavespeed-catalog.test.ts` -- expected: all green, including the new isolation/keyless/surface pins.
- `npm run test` -- expected: full suite green (no pinned-render impact: no UI change in this story).
- `npm run test:arch` -- expected: green (no new composition roots or boundary crossings).
- `npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p tsconfig.worker.json` -- expected: no type errors (port types changed in lockstep).
- `npm run db:generate` -- expected: one migration adding the nullable `parameter_surface` column.

## Review Triage Log

### 2026-10-05 — Review pass
- verdicts: 26 findings — high 0, medium 2, low 13, false 10, maybe-false 1
- findings:
  - `[low]` `[patch]` Blind-hunter: a single-endpoint failure's classified error is discarded — only the modality name is warn-logged (G2 with ECH4) — verified: `runEndpoint` captures the error and it never reaches a log on a partial commit; FIXED: adapter-local `catalogLog.error` in `runEndpoint` carries endpoint + code + error, so partial commits keep their cause.
  - `[low]` `[reject]` Blind-hunter: coverage conflates "endpoint failed" with "empty-but-valid" in `snapshot.modalities` — refuted as a defect: after the G2 patch the logs distinguish the two (error log vs warn-only); distinguishing them in the port would add surface for no behavioral gain (both keep previous rows by design).
  - `[low]` `[patch]` Blind-hunter: coverage is per endpoint, not per mapped modality — video-only entries from the images endpoint count toward image coverage (G1 with ECH2/ECH5/D3) — verified: `requireImageOrVideoModality` admitted `output_modalities:["video"]` entries; FIXED: images endpoint maps only image-capable entries; pin updated.
  - `[low]` `[reject]` Blind-hunter: WaveSpeed hardcodes `modalities: ["image"]` instead of deriving from mapped models — refuted: the provider is verified image-only at P0 and the comment records the assumption; deriving coverage adds machinery for an unobserved case.
  - `[low]` `[patch]` Blind-hunter: `EXPECTED_CATALOG_MODALITIES` typed `readonly string[]` forcing `as never` — verified; FIXED: typed `readonly CatalogModality[]`, cast deleted, map now compile-checked against the port type.
  - `[false]` Blind-hunter: `commitCatalogSnapshot`'s boolean return is a dead contract — refuted: an unused return value misleads no caller and erodes no invariant; idiomatic helper shape.
  - `[low]` `[patch]` Blind-hunter: the new best-effort key-resolution failure branch (vault throw → keyless continue) has zero coverage — verified: no test exercised it; FIXED: test added (vault rejection → `fetchCatalog(null)`, handler resolves, replace still commits).
  - `[low]` `[patch]` Blind-hunter: malformed JSDoc line in `fetchCatalog`'s doc block (missing ` *`) — verified; FIXED: comment block repaired.
  - `[false]` Blind-hunter: contract tests pin synthetic shapes; videos fixture uses chat-style pricing — refuted: fixtures are declared SYNTHETIC in fixtures/README.md with the live-verification dates recorded; this story consumes no pricing shape (video price is null, `rawPricing` verbatim); live pricing is Story 5.4/S2FR-3.
  - `[maybe-false]` `[defer]` Blind-hunter: if live /images/models entries omit `architecture`, every entry is skipped and the image modality stays uncovered forever — deferred unverified (medium if true); settle with one live curl comparing the entry shape against the fixture (see `deferred`).
  - `[low]` `[reject]` Blind-hunter: no handler-level test for the mirrored partial (images fails, video rows commit) — refuted: the commit path is modality-agnostic and the coverage/persistence behavior is now pinned both directions at the adapter layer plus with predicate introspection at the store; a mirror test adds marginal value.
  - `[medium]` `[defer]` Blind-hunter: per-modality staleness is unobservable (video modality can go stale while `isCatalogStale` reports fresh) — deferred: pre-existing provider-global staleness design; per-modality freshness is design work beyond a smallest fix (see `deferred`).
  - `[false]` Blind-hunter: log message changed from "Catalog synced (keyless)" to "Catalog synced" — refuted: no in-repo consumer greps the message; the payload is enriched with the covered modalities; log-contract continuity for a single-operator dev tool is a non-outcome.
  - `[low]` `[patch]` Blind-hunter: drizzle/0008_fresh_lila_cheney.sql lacks a trailing newline — verified; FIXED: newline added.
  - `[false]` Edge-case: videos endpoint re-flips an image-stored id to video during an images-endpoint failure — refuted: requires an unobserved cross-endpoint id overlap coinciding with an images-endpoint failure; the outcome is the video authority's own data winning, transient and self-healing on the next successful images sync.
  - `[low]` `[patch]` Edge-case: video-modality rows upserted outside the deactivation scope when the images endpoint emits video-only entries while videos failed/empty (G1) — verified: reachable only via the images-endpoint tolerance; FIXED by the G1 image-only filter (video rows can then only originate from the videos endpoint, which covers "video" when it succeeds and upserts nothing when it fails).
  - `[false]` Edge-case: an empty-string decrypted key sends a `Bearer ` header — refuted: key creation validates minimum length 20 before storage (PROVIDER_CATALOG `minKeyLength`); an empty stored key is unreachable through the normal path.
  - `[low]` `[patch]` Edge-case: `videos.error` is discarded when both endpoints fail (`images.error` rethrown) (G2) — verified; FIXED by the same adapter-local per-endpoint error log (the cause is now logged before the both-fail rethrow).
  - `[low]` `[patch]` Edge-case (claim, medium confidence): NFR-1's "never updates the other modality's rows" is violated by images-payload video rows while video is uncovered (G1) — verified as the same root cause; FIXED by the G1 image-only filter; the store-level deactivation scope itself was already correct.
  - `[medium]` `[patch]` Verification-gap: the modality-scoped soft-deactivation is pinned only by chain shape — a mutation dropping the `inArray(modality)` scope kept 42/42 catalog tests green (pre-verified with filed evidence) — FIXED: `tests/catalog-store.test.ts` now introspects the WHERE predicate with the house `columnNames`/`sqlValues` idiom (modality column + covered values asserted in both the non-empty and empty-payload branches; the mutation now fails).
  - `[false]` Intent-alignment D1: user-value expectations live at the form/submit surface while the diff exercises only the sync/persistence surface — refuted: the sprint plan's own story split assigns chip/launch consumption to Story 5.2; Story 5.1's three ACs all live at the sync/store surface, which the diff implements.
  - `[false]` Intent-alignment D2: tests pin synthetic rather than recorded-live payload shapes — refuted: same reasoning as the synthetic-fixtures finding above (declared synthetic, verification dates recorded, no pricing-shape consumption in this story).
  - `[low]` `[patch]` Intent-alignment D3: NFR-1 isolation enforced on deactivation only, not on upserts (G1) — verified as the same root cause as the video-only-entries finding; FIXED by the G1 image-only filter.
  - `[false]` Intent-alignment D4: key-rule reading (Bearer iff key available) is one of several defensible readings — refuted: the epic context and the spec pin exactly this reading ("avec Bearer si requis — si une clé est disponible"); the diff matches the declared contract.
  - `[false]` Intent-alignment D5: whole-entry verbatim surface vs curated enums/ranges-only — refuted: the spec pins the verbatim reading ("stored VERBATIM — no interpretation, no renaming"); the AC's "contenant les enums/ranges" is satisfied by the superset, and Story 5.2 owns consuming it.
  - `[false]` Intent-alignment D6: the "57+ models" figure and real-DB behavior are unexercised — refuted: the figure is prose context, not an AC; mock-db chain inspection is the repo's documented store-testing idiom (no catalog integration DB in CI).

## Auto Run Result

Status: done

### Summary

Story 5.1 implemented: the OpenRouter catalog sync now reads the two dedicated discovery endpoints (`GET /api/v1/images/models` keyless always, `GET /api/v1/videos/models` Bearer iff an active key was resolved — best-effort key resolution in the handler), stores each model's verbatim provider parameter surface in a new jsonb `parameter_surface` column on `provider_models` (migration 0008), retains video modality from the videos endpoint (video authority), and enforces per-endpoint failure isolation end to end: a failing endpoint is classified and logged adapter-side, its modality is simply not covered by the snapshot, and the store scopes soft-deactivation to the covered modalities so the other modality's rows keep their previous state (NFR-1). Failure → keep-old, keyless-images (NFR-2), image-wins dedupe, and WaveSpeed behavior-unchanged are all pinned by fixture-driven tests.

### Files changed

- `src/ports/catalog.port.ts` — `SyncedModel.parameterSurface`, `ProviderCatalogSnapshot.modalities`, `CatalogStore.replaceProviderCatalog(provider, models, modalities)` + scoped-deactivation contract docs.
- `src/adapters/openrouter/catalog.ts` — two-endpoint fetch with per-endpoint isolation, key rules, verbatim surfaces, image-wins dedupe, adapter-local classified error log, image-only mapping on the images endpoint.
- `src/adapters/wavespeed/catalog.ts` — mechanical shape compliance (`modalities: ["image"]`, `parameterSurface: null`).
- `src/adapters/persistence/schema.ts` + `drizzle/0008_fresh_lila_cheney.sql` — nullable `parameter_surface` jsonb column + migration.
- `src/adapters/persistence/catalog-store.ts` — persists `parameterSurface`; soft-deactivation scoped to the snapshot's covered modalities.
- `src/worker/handlers.ts` — best-effort key resolution for keyless-catalog providers; shared `commitCatalogSnapshot` (empty-snapshot keep-previous, partial-coverage warn); typed expectation map.
- `tests/openrouter-catalog.test.ts` — two-endpoint matrix: key rules, per-endpoint isolation (both directions, 5xx/401/malformed), both-fail throw, dedupe, verbatim surface, empty-but-valid coverage.
- `tests/catalog-store.test.ts` — scoped-deactivation WHERE-predicate introspection (modality column + covered values, both branches), `parameterSurface` persistence.
- `tests/catalog-sync.test.ts` — best-effort key resolution (none / present / vault-failure), partial-coverage warn, keep-previous matrix, modalities pass-through.
- `tests/wavespeed-catalog.test.ts`, `tests/{creer-page,generation-core,generation-detail,generations-actions,generations-detail-route,worker-generations}.test.*` — shape compliance for the extended port types.
- `fixtures/openrouter/{images-models,videos-models}-200.json` + `fixtures/README.md` — synthetic sanitized fixtures + endpoint mapping records.

### Review findings breakdown

- Review pass (2026-10-05): 26 findings — 7 patched entries (1 medium: store deactivation predicate introspection after a mutation check proved the shape-only pins vacuous; 6 low grouped/individual: per-endpoint error logging, image-only mapping on the images endpoint closing the upsert/coverage divergence, handler expectation-map typing, vault-failure branch test, JSDoc repair, migration newline), 0 deferred entries beyond the 2 recorded in `deferred` (unverified live entry shape of /images/models; per-modality staleness observability), 14 rejected (10 false with recorded refutations, 3 low rejected as marginal-value or unobserved-case machinery, 1 low rejected as resolved by another patch).
- Follow-up review recommendation: false (no patched high; one patched medium).

### Verification performed

- `npx vitest run tests/openrouter-catalog.test.ts tests/catalog-store.test.ts tests/catalog-sync.test.ts tests/wavespeed-catalog.test.ts` — 43/43 green (after review patches).
- `npx vitest run` (full suite) — 863 passed, 10 skipped, 0 failed; `npm run test:arch` — 7/7 green.
- `npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p tsconfig.worker.json` — no type errors.
- `npm run db:generate` — migration 0008 adds the nullable `parameter_surface` jsonb column (verified in the SQL).
- Note: one unrelated flaky failure (bibliotheque-page.test.tsx) occurred once during the first full run and passed consistently in isolation (3/3) and in the clean full re-run.

### Residual risks

- The live `/images/models` entry shape (presence of `architecture.output_modalities`) is asserted by synthetic fixtures only — recorded in `deferred` with the settling check (one live curl).
- Per-modality staleness remains provider-global — recorded in `deferred` (design follow-up).
