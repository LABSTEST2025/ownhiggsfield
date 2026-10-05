---
title: 'Story 5.4 — Vidéo OpenRouter de bout en bout dans l''UI'
type: 'feature'
created: '2026-10-05'
status: 'done'
baseline_revision: '2baa83c872e81e6b792b58a506512ce250f3f309'
review_loop_iteration: 0
followup_review_recommended: false
context:
  - '_bmad-output/implementation-artifacts/epic-5-context.md'
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** Story 5.1–5.3 built every piece (synced video surfaces, surface-driven video chips, verified + fixed `/videos` transport), yet the Créer page still lists ONLY image models (`listActiveImageModels`) and the estimator returns `unpriced` for every video row (`priceMicroUsd: null`) — the Generate button stays disabled and all three launch paths refuse video with `LAUNCH_UNPRICED_MESSAGE`. OpenRouter video is still not generable from the UI.

**Approach:** Wire the existing pieces end-to-end: surface active VIDEO models on Créer (new core read, merged into the composer), make the sole estimator (AD-5) price video rows from the model's verbatim `pricing_skus` (S2FR-3 — see Spec Change Log: the planning-time SKU name `pricing_skus.generate` does NOT exist live), keep the poll routing and by-kind output storage as-is, and fix the ONE broken link Story 5.3 deferred to this story's e2e: the worker downloads provider outputs WITHOUT auth, while OpenRouter video `unsigned_urls` are content-endpoint URLs requiring the key.

## Boundaries & Constraints

**Always:**
- The estimator stays the sole price writer (AD-5): video pricing math lives in `src/core/cost/estimate.ts`, pure and synchronous over `CatalogModelRow.parameterSurface` (the verbatim entry already carries `pricing_skus`) — no store dependency, no second derivation, and all three launch paths (launch / relaunch / vary) inherit the fix through `estimateGeneration`.
- SKU matching is a CLOSED, documented matcher over the live-verified family vocabulary (units: `duration_seconds*` = USD per second; `cents_per_*` = cents per second), resolution-suffix matched from the selected `resolution` param case-insensitively, audio variant chosen from the surface's `generate_audio` boolean. Money conversion rides the existing round-half-even micros edge, exactly once.
- Unpriceable video states degrade to the EXISTING closed `unpriced` tolerance (button « Prix indisponible », launch refused with `LAUNCH_UNPRICED_MESSAGE`) — never a fabricated price, never a crash.
- The auth fix is additive on the port: an optional output flag set ONLY by the OpenRouter adapter for its own content URLs; the worker attaches `Authorization: Bearer <key>` ONLY for flagged outputs (the key it already polls with). WaveSpeed/`data:` paths stay byte-identical.
- Video models whose surface maps to zero fields get NO static fallback (the static schema is image-shaped — offering `n` on a video model violates S2FR-1); they degrade to no schema authority → skipped on Créer, never launchable (existing stance).
- Pinning tests are UPDATED, never deleted (NFR-4); the verified pricing contract + the content-download auth requirement are consigned in `sprint2-debug-learnings.md` (evidence captured 2026-10-05, keyless public `GET /videos/models`).

**Never:**
- No poll/status-vocabulary change (5.2/5.3 territory, verified), no catalog-sync change, no `stories`-level schema-seam change (`parameters.ts` keeps stringifying selects; `duration` coercion stays at the transport compose), no reference/frame-image slots (5.5), no WaveSpeed video, no real billable generation required by the verification (fixtures + stubbed fetch only).
- No estimator change for image rows (their math and pins stay untouched); no change to the FrozenEstimate DTO or the enqueue transaction.
- No raw key or unsanitized live payload committed; the key-shape grep stays clean.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Video row, duration family | surface `pricing_skus: {duration_seconds_720p: "0.10", duration_seconds: "0.12"…}`, params `{duration: "5", resolution: "720p"}` | priced: 0.10 USD/s × 5 s → `microUsd(0.5)`, half-even | none |
| No resolution-suffixed SKU | params `{duration: "8"}`, only unsuffixed `duration_seconds` | falls back to the unsuffixed SKU | none |
| Audio variants | surface `generate_audio: true`, keys `duration_seconds_with_audio[_<res>]` | with_audio SKU chosen; `generate_audio: false` → without_audio | none |
| Cents family | `pricing_skus: {cents_per_second_output: "3"}`, params `{duration: 5}` | priced: 3 ¢/s × 5 s = 0.15 USD in micros | none |
| Unknown family | `pricing_skus: {video_tokens: "…"}` or megapixel SKUs | closed `unpriced` result | button disabled, launch refused in French |
| Missing/non-numeric duration | params without `duration` (or `"abc"`) | `unpriced` (never fabricate a basis) | same tolerance |
| Video model, zero-field surface | `flux-video-edit`-style row (all surface fields null) | no schema authority → skipped model, never the image static schema | log-and-continue page tolerance |
| Authed output download | poll output `{kind: "video", url, requiresKeyAuth: true}` | worker fetch carries `Authorization: Bearer <key>` | non-OK download → existing row-failure classification |
| Unauthed outputs (unchanged) | WaveSpeed URL / `data:` b64 output | fetch byte-identical to today, NO auth header | unchanged |

</intent-contract>

## Code Map

- `src/core/providers/models.ts` -- EDIT: add `listActiveVideoModels()` beside `listActiveImageModels()` (line 22); make `resolveParameterSchema` (line 40) modality-aware: a `modality: "video"` row NEVER falls back to the static image schema (return null after a failed/empty surface schema).
- `"src/app/(protected)/creer/page.tsx"` -- EDIT: fetch both modalities (`listActiveImageModels` + `listActiveVideoModels`, merged in this order), keep `isProviderId`/`resolveParameterSchema` loop as-is; the stale/empty gate now sees the merged list.
- `src/core/cost/estimate.ts` -- EDIT (S2FR-3 core): keep the image branch exactly as-is; add the closed video SKU matcher reading `model.parameterSurface.pricing_skus` (strings → float, half-even micros once). Documented matcher priority: `duration_seconds` > `text_to_video_duration_seconds` > `image_to_video_duration_seconds` > `cents_per_second_output` > `cents_per_video_output_second`; suffix order `_<audio>_<res>` → `_<audio>` → `_<res>` → plain; `reference_*` never matched. Duration basis: `params.duration` (positive-integer guard, mirrors 5.3's coercion guard); no integer-coercible duration → unpriced.
- `src/ports/provider.port.ts` -- EDIT (additive): optional flag on `ProviderOutput` (e.g. `requiresKeyAuth?: true`) — the ONLY port change.
- `src/adapters/openrouter/adapter.ts` -- EDIT (1 line): `pollVideo` (~line 423) sets `requiresKeyAuth: true` on every unsigned_url output. `submitVideo`/status map/coercion: READ-ONLY (5.3 verified).
- `src/worker/handlers.ts` -- EDIT: `downloadOutput` (~line 441) gains the key (already in handler context) and attaches `Authorization: Bearer <key>` ONLY when `output.requiresKeyAuth === true`; `downloadAndUploadOutputs` passes it through. `data:`/plain-URL paths unchanged.
- `src/components/generate-button.tsx` -- EDIT (comment + zero behavior): the "Unpriced model (video rows today)" comment (line 58) is stale after this story — reword; the unpriced branch itself stays (tolerance for unknown-SKU models).
- `src/adapters/openrouter/parameters.ts` -- READ-ONLY: `videoSurfaceFields` (line 178) already builds duration/ratio/resolution chips from the surface — no change.
- `src/components/parameter-chips.tsx` / `generation-grid.tsx` / `generation-viewer.tsx` -- READ-ONLY: provider-grouped model list already renders merged rows; the `<video controls>` players (grid line 212, viewer line 319) already render by kind.
- `_bmad-output/planning-artifacts/docs/sprint2-debug-learnings.md` -- EDIT: append the verified `pricing_skus` contract (30/30 models family SKUs, NO `generate` SKU, string values, units) + the content-download auth requirement (docs: send the API key on `unsigned_urls`/content fetch).
- Tests -- EDIT: `tests/cost-estimate.test.ts` (video pricing pins incl. every matrix row), `tests/openrouter-generation.test.ts` (poll outputs carry the auth flag; image outputs don't), a worker-handler pin (auth header attached ONLY for flagged outputs — stub fetch), `tests/creer-page.test.tsx` (video rows listed; zero-field video row skipped), `tests/generate-button.test.tsx` (priced video row renders enabled + mono cost) — update, never delete, existing pins.

## Tasks & Acceptance

**Execution:**
- `src/core/providers/models.ts` -- IMPLEMENT `listActiveVideoModels` + the modality-aware fallback guard -- the Créer surface can read video rows without breaking image behavior.
- `"src/app/(protected)/creer/page.tsx"` -- IMPLEMENT the merged model list -- FR-7a: video models become proposable.
- `src/core/cost/estimate.ts` -- IMPLEMENT the closed video SKU matcher (S2FR-3) -- the estimator prices video rows from the verbatim surface, single writer.
- `src/ports/provider.port.ts` + `src/adapters/openrouter/adapter.ts` -- IMPLEMENT the additive output auth flag -- the adapter declares which outputs need the key.
- `src/worker/handlers.ts` -- IMPLEMENT the keyed download for flagged outputs -- the deferred e2e break: video bytes actually reachable.
- `src/components/generate-button.tsx` -- UPDATE the stale comment -- truth-in-comments, zero render change.
- `_bmad-output/planning-artifacts/docs/sprint2-debug-learnings.md` -- RECORD the pricing contract + auth requirement -- the story's evidence deliverable (S2FR-3 constraint, live-verified keyless 2026-10-05).
- Tests listed in the Code Map -- PIN the matrix rows and the auth-flag semantics -- house verification (NFR-4: update, never delete).

**Acceptance Criteria:**
- Given the synced catalog with video models, when the Créer page renders, then OpenRouter video models are proposable in the composer with duration/ratio/resolution chips from their stored surface (S2FR/FR-6a), and a zero-field-surface video row never receives the image static schema (S2FR-1).
- Given a video model of a matched SKU family, when the operator picks duration/resolution, then the estimator (client button AND all three server launch recomputes, AD-5) prices `rate × duration` in half-even micros from the model's `pricing_skus` (S2FR-3), pinned by test on every matrix row.
- Given an unmatched SKU family or a missing duration basis, when the estimate runs, then the closed `unpriced` tolerance applies (button « Prix indisponible », French launch refusal) — never a fabricated price.
- Given a completed video poll, when the worker persists outputs, then flagged video outputs download WITH the key's Authorization header and land in the generic by-kind storage path, served through the existing signed route and rendered by the existing grid/overlay video players; unflagged outputs (image b64, WaveSpeed URLs) fetch byte-identically to today — all pinned by tests on stubbed fetches.

## Spec Change Log

### 2026-10-05 — Planning amendment (S2FR-3 SKU name)
- Trigger: live capture of `GET /videos/models` (keyless, 2026-10-05, 30/30 models) during planning investigation.
- Amendment: S2FR-3's literal "`pricing_skus.generate`" does not exist on ANY live model — the real SKU vocabulary is family-specific (`duration_seconds*` USD/s, `cents_per_second_output*`/`cents_per_video_output_second*` cents/s, `video_tokens*`, `cents_per_megapixel_second*`) with string values, and OpenRouter's own docs page shows a different example vocabulary (`per-video-second`). This spec consumes the verbatim `pricing_skus` data through the closed matcher above instead of a nonexistent `generate` key — reading a nonexistent key would keep every video model unpriced forever and defeat the story's purpose.
- KEEP: the AC's observable outcome (video pricing from the model's per-model `pricing_skus` feeds the pre-launch estimator) is unchanged; the unmatched-family `unpriced` tolerance is the existing closed behavior, not a new one.

## Review Triage Log

### 2026-10-05 — Review pass
- verdicts: 20 findings — high 0, medium 2, low 12, false 6, maybe-false 0 (blind-hunter 14, edge-case-hunter 3, verification-gap 3 [2 gaps + 1 other], intent-alignment 0 [descriptive OK])
- findings:
  - `[low]` `[patch]` Blind-hunter: the SKU notation `duration_seconds[_<res>][_with_audio]` (res before audio) in the header comment and the learnings doc contradicts the code's audio-before-res candidates and the live capture (`duration_seconds_with_audio_720p`) — verified against the live JSON: the CODE matches live, the DOC notation is wrong — FIXED: notation corrected in both files, and an opposing-order fallback candidate (`${family}_${resolution}_with_audio`) added to `pickVideoSkuKey` after the audio-first one (grouped G1 with edge-case-hunter 1 and verification-gap 2).
  - `[false]` Blind-hunter: `redirect: "follow"` re-sends `Authorization` to a cross-origin redirect target (key leak) — refuted: the Fetch spec (implemented by undici) strips the `Authorization` header on cross-origin redirects; same-origin hops stay on the provider host.
  - `[low]` `[reject]` Blind-hunter: family priority is not generation-mode-sensitive (text vs image-to-video) — unreachable in this story's surface: video references/frame images do not exist until Story 5.5, so every launch is text-to-video; the fix adds mode-detection complexity beyond a direct correction.
  - `[low]` `[reject]` Blind-hunter: `generate_audio: true` with no `_with_audio` key falls back to the plain rate (possible under-price) — the plain SKU is the model's only published rate (not a fabrication); routing to `unpriced` instead would disable launches for such models — worse outcome.
  - `[low]` `[reject]` Blind-hunter: no magnitude cap on the rate ("1e300" would price astronomically) — a provider publishing an absurd SKU value is not a demonstrated reachable state, and the garbage estimate is VISIBLE on the button, not silent; a cap guards nothing shown reachable.
  - `[low]` `[reject]` Blind-hunter: the cents `rate / 100` float step precedes the half-even edge ("exactly once" approximate) — micro-level rounding deviation (1e-6 USD) on cents-family SKUs, cosmetic; exact-decimal integer math is more complexity than the harm.
  - `[low]` `[reject]` Blind-hunter: the spec's Verification commands omit `tests/worker-generations.test.ts` — true omission, but the fix edits this build's spec (rejected per rule).
  - `[low]` `[patch]` Blind-hunter: comment drift in `src/core/providers/models.ts` — `listActiveModels` re-annotated "Story 2.2: image + video" vs the sibling "Story 5.4" — FIXED: attributions made consistent (generic read predates 5.4; video rows joined the sync in 5.1).
  - `[low]` `[patch]` Blind-hunter: the learnings doc contradicts itself — the pre-existing PO line still lists `pricing_skus.generate` while the new section refutes it — FIXED: the stale line now carries a correction cross-reference to the pricing section.
  - `[low]` `[reject]` Blind-hunter: no launch-path-level test pins relaunch/vary pricing a video row — the three launch paths inherit pricing through the single `estimateGeneration` call (verified by reading `generation.ts`); a launch-path pricing test would duplicate the estimator pins.
  - `[medium]` `[patch]` Blind-hunter: no pin that the video branch takes precedence over `priceMicroUsd` — verification revealed this is a REAL regression (grouped G2 with verification-gap 1): WaveSpeed syncs video rows with a price and a null surface, and the unconditional matcher reroute flipped them priced → unpriced — FIXED: `estimateVideoGeneration` falls back to the synced `priceMicroUsd` (pre-5.4 per-output basis) whenever the matcher cannot price, pinned by two regression pins in `tests/cost-estimate.test.ts`.
  - `[false]` Blind-hunter: duration-guard parity ("5.0"/"05"/" 5") between estimator and 5.3 transport coercion — refuted: both seams use the identical closed expression (`Number` + `Number.isInteger` + `> 0`); the sets match by construction.
  - `[false]` Blind-hunter: case-insensitive matching unverified on the `_with_audio_<res>` candidates — refuted: ONE `toLowerCase` comparison covers every candidate; the pinned "720P" case exercises that identical code path.
  - `[false]` Blind-hunter: `warnings: ['oversized']` stale for a 113-line spec — refuted: the template threshold is TOKENS (900–1600), not lines; the spec is well past 1600 tokens.
  - `[low]` `[patch]` Edge-case-hunter: same SKU-notation contradiction as blind-hunter 1 — grouped G1, same fixes.
  - `[false]` Edge-case-hunter: `Promise.all` fail-fast makes a video-read rejection 500 the whole Créer page — refuted: both reads hit the same store and the same table; no demonstrated state where the video read rejects while the image read succeeds, and the page's fail-hard catalog-read behavior is pre-existing and unchanged.
  - `[low]` `[reject]` Edge-case-hunter: spec says zero-field video rows are "skipped on Créer" but the page LISTS them chipless — the behavior (listed, chipless, never launchable) is the intended, tested drift stance (consistent with schema-less image rows); the fix would edit this build's spec (rejected per rule).
  - `[medium]` `[patch]` Verification-gap: video rows carrying a synced `priceMicroUsd` and no `pricing_skus` surface flip from priced to unpriced (WaveSpeed `toSyncedModel` sets the price for `modality: "video"`; relaunch/vary then refuse with `LAUNCH_UNPRICED_MESSAGE`) — verified against `src/adapters/wavespeed/catalog.ts` — FIXED: same `priceMicroUsd` fallback as G2, regression-pinned.
  - `[low]` `[patch]` Verification-gap: the documented vocabulary order is self-contradictory and no test pins the opposing shape — grouped G1, same fixes (notation reconciled to the live audio-before-res order; opposing-order pin added).
  - `[false]` Verification-gap (other): the creer-page test comment claims the launch refusal for a zero-field video row without direct test — refuted by the layer's own trace: the chain holds (guard pinned at the page seam; the null-schema refusal pinned in `tests/generation-core.test.ts` for the schema-null case).

## Design Notes

- **Why surface-carried pricing, not a new column:** `CatalogModelRow.parameterSurface` already rides verbatim to BOTH the client estimator and the server launch recomputes; `pricing_skus` is part of that entry. A new synced column would add a migration and a second source of truth for money metadata — against AD-10/AD-5.
- **Golden matcher sketch:**
  ```ts
  // closed family + suffix priority, resolution matched case-insensitively
  const sku = pickSku(pricing_skus, base, { audio: surface.generate_audio, res: params.resolution });
  // duration_seconds* → USD/s ; cents_per_* → cents/s ; × durationSeconds
  // microUsd(usdPerSecond * durationSeconds) — half-even, once
  ```
- **Auth flag over host-sniffing:** the adapter knows its own content URLs; a boolean flag keeps the worker provider-blind (hexagonal) and eliminates any key-leak-to-foreign-host class. The flag is additive/optional — WaveSpeed never sets it.
- **Why the zero-field video row gets no static fallback:** the static conservative schema is image-shaped (`n` would reach `/videos`); "no schema authority → never launch" is the existing, tested stance (line ~780 generation.ts).

## Verification

**Commands:**
- `npx vitest run tests/cost-estimate.test.ts tests/openrouter-generation.test.ts tests/creer-page.test.tsx tests/generate-button.test.tsx` -- expected: green, including every matrix-row pin.
- `npx vitest run` -- expected: full suite green (pins updated, none deleted).
- `npm run test:arch` -- expected: green (the additive port field crosses no boundary rule).
- `npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p tsconfig.worker.json` -- expected: no type errors.
- `grep -rInE "sk-or-[a-zA-Z0-9]{8,}" src fixtures tests` -- expected: no match.

## Auto Run Result

Status: done

### Summary

Story 5.4 implemented: OpenRouter video is now generable end-to-end from the UI. The Créer page lists BOTH modalities (new core read `listActiveVideoModels`, merged image-first into the composer; the stale/empty gate sees the merged list), video chips ride the stored surface (5.2's `videoSurfaceFields`), and the sole estimator (AD-5) prices video rows through a closed `pricing_skus` matcher over the live-verified family vocabulary (S2FR-3 amended — the planning-time `pricing_skus.generate` key exists on NO live model; evidence consigned in `sprint2-debug-learnings.md`). A video row the matcher cannot price falls back to its synced `priceMicroUsd` (WaveSpeed regression fix from review). The one broken e2e link Story 5.3 deferred is fixed additively: `pollVideo` flags its content outputs `requiresKeyAuth: true` and the worker attaches `Authorization: Bearer <key>` ONLY to flagged outputs (fetch-spec stripping covers cross-origin redirects); unflagged/`data:` paths stay byte-identical. Video models whose surface maps to zero fields get NO image-shaped static fallback (S2FR-1). Poll/status vocabulary, catalog sync, schema seam, references (5.5), WaveSpeed video: untouched.

### Files changed

- `src/core/providers/models.ts` — `listActiveVideoModels()` added; `resolveParameterSchema` modality-aware (video rows never fall back to the image static schema).
- `src/app/(protected)/creer/page.tsx` — both modalities fetched and merged (image first, video after); drift/chip loop unchanged.
- `src/core/cost/estimate.ts` — closed video SKU matcher (family + suffix priority, case-insensitive resolution, audio variant from `generate_audio`, positive-integer duration basis), `priceMicroUsd` fallback for unmatchable video rows; image branch byte-identical.
- `src/ports/provider.port.ts` — additive optional `requiresKeyAuth?: true` on `ProviderOutput` (the only port change).
- `src/adapters/openrouter/adapter.ts` — one line: video poll outputs flagged `requiresKeyAuth: true`.
- `src/worker/handlers.ts` — `downloadOutput` attaches `Authorization: Bearer <key>` ONLY for flagged outputs; `key`→`objectKey` rename to avoid shadowing.
- `src/components/generate-button.tsx` — stale "video rows today" comment reworded; zero render change.
- `_bmad-output/planning-artifacts/docs/sprint2-debug-learnings.md` — verified `pricing_skus` contract (30/30 models, family SKUs, no `generate` key, units) + content-download auth requirement + correction cross-reference on the stale PO line.
- Tests — `cost-estimate.test.ts` (every I/O matrix row + WaveSpeed regression pins + opposing-order pin), `openrouter-generation.test.ts` (flag on video outputs, never on image), `worker-generations.test.ts` (keyed download pinned on stubbed fetch), `creer-page.test.tsx` (merged select, video chips, zero-field video row), `generate-button.test.tsx` (priced video row) — updated/added, none deleted.

### Review findings breakdown

- Review pass (2026-10-05): 20 findings — 0 high, 2 medium, 12 low, 6 false, 0 maybe-false (blind-hunter 14, edge-case-hunter 3, verification-gap 3, intent-alignment descriptive OK).
- Patches applied (4 groups): G1 — SKU notation reconciled to the live audio-before-res order + opposing-order fallback candidate + pin (blind-hunter 1, edge-case-hunter 1, verification-gap 2, all low); G2 — WaveSpeed video price regression fixed via the `priceMicroUsd` fallback + two regression pins (blind-hunter 11, verification-gap 1, medium); `models.ts` comment attribution reworded (low); learnings stale PO line annotated with the correction cross-reference (low).
- Deferred: none.
- Rejected (6 false with refutations in the triage log; 6 low: mode-sensitivity unreachable until 5.5, plain-rate fallback is the model's only published rate, no demonstrated absurd-rate state + garbage is visible, cents-float micro-level cosmetic, spec-edit fixes per rule, launch-path pricing pin duplicates the estimator pins).
- Follow-up review recommendation: false (0 patched high; 1 patched medium entry — the WaveSpeed regression, now covered by two dedicated regression pins; no unverified risk remains named).

### Verification performed

- `npx vitest run tests/cost-estimate.test.ts tests/openrouter-generation.test.ts tests/creer-page.test.tsx tests/generate-button.test.tsx tests/worker-generations.test.ts` — 94/94 green (pre-patch), re-run post-patch on the estimator file 21/21 green.
- `npx vitest run` (full suite, post-patch) — 916 passed, 10 skipped, 0 failed.
- `npm run test:arch` — 7/7 green.
- `npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p tsconfig.worker.json` — no type errors.
- Key-shape grep over `src fixtures tests` — no match.
- Matrix test audit: all 9 I/O-matrix rows covered by ran-and-passed tests (rows 1–6 → estimator pins; row 7 → zero-field creer-page pin; rows 8–9 → the worker keyed-download pin, both directions).

### Residual risks

- The pricing basis rests on the live 2026-10-05 SKU capture (units inferred: `duration_seconds*` USD/s, `cents_per_*` cents/s — consistent with OpenRouter's own docs example `per-video-second: "0.50"`); a provider-side SKU-vocabulary change would surface as the visible « Prix indisponible » tolerance, never a wrong silent charge.
- The reconciliation of estimate vs actual billed cost rides the pre-existing Story 2.7 reconciliation leg (`usage.cost`); the estimate is display/freeze only.
- Auth-download coverage is fixture/stub-based (no billable live generation); the live `unsigned_urls` auth requirement is evidenced by the provider docs capture consigned in the learnings doc.
