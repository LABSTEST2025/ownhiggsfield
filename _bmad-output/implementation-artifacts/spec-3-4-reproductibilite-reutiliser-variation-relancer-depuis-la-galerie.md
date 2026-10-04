---
title: 'Story 3.4 — Reproductibilité : Réutiliser, Variation, Relancer depuis la galerie'
type: 'feature'
created: '2026-10-04'
status: 'done'
review_loop_iteration: 0
followup_review_recommended: true
baseline_revision: cf8f19629f48f7a1102b648ced381d2b1e94f82c
context: []
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** The Bibliothèque conserves every parameter (AD-4 rows + AD-9 output keys) but exposes no way to act on them — « Réutiliser les paramètres », « Variation » and « Utiliser comme référence » are `aria-disabled` deferred chips (grid card + viewer), so a good prompt cannot become a repeatable recipe (FR-13, CAP-7). Relancer already exists (Story 2.7) but is pinned only for the strip/failure flow.

**Approach:** Wire the three chips live behind core-owned semantics: Réutiliser navigates to `/creer?reuse=<id>` where the Créer server page prefills prompt, model, params and reference slots from a core read (estimate recalculates on mount, FR-8); Variation one-click enqueues a NEW row with identical params plus a fresh core-generated seed (`params.seed = uuidv7()`); Utiliser comme référence navigates to `/creer?reference=<id>` prefilling the « Départ » slot with the first image output. Launched references are reused verbatim server-side (the relaunch idiom) via a new reuse payload variant — no client fetch of bucket objects, no CORS, no re-upload.

## Boundaries & Constraints

**Always:**
- All restore/enqueue semantics live in core (`src/core/jobs/generation.ts`); components only navigate, call server actions and display. Server recomputes `effectiveParams` + the estimate (AD-5) for every enqueue path.
- Réutiliser prefill is read server-side per request: a NEW core read (`getGenerationReusePrefill`) re-mints per-request signed URLs for reference thumbnails (AD-9 — never persisted, never logged); reference entries are validated against the OWNED source row (key + contentType must match one of `row.references` or `row.outputs`) — a smuggled bucket key is a French `LaunchValidationError`, nothing enqueued.
- PromptBar/ParameterChips reference model gains a reused variant: display rides the signed `url`, launch rides `{slot, sourceGenerationId, sourceKey, contentType}`; removal works like any slot. File entries keep today's base64 path byte-for-byte.
- Variation = `varyGeneration` core: row must be `completed` (French error otherwise), active model + schema, `effectiveParams` recompute, then `params.seed` injected by core (uuidv7 — never client-fabricated), fresh estimate, active key re-selection, `row.references` verbatim, `port.launch` (new uuidv7 id + same-transaction enqueue). Success toast « Variation lancée » (role="status", new distinct `variation` toast kind with its own sr-only label word — the « Connecté » lesson of Story 3.3); failure surfaces the action's French message via a role="alert" toast.
- Relancer (Story 2.7) is already live on cards in both variants — 3.4 only extends `relaunchGeneration` to re-attach a stored `row.params.seed` verbatim after `effectiveParams` (same parameters re-enqueued ⇒ seed included when the row carries one) and pins the gallery-context behavior.
- « Utiliser comme référence » targets the FIRST image (`image/*`) output into the « Départ » slot; on a video-only row the chip stays `aria-disabled` (UX-DR8 slots accept images only) — server still validates `image/*` + the `REFERENCE_MAX_BYTES` cap at launch.
- Model drift on restore: if the restored `providerModelId` is not in the active list, fall back to the first active model and KEEP the values (the established KEPT contract flags what the new schema refuses — never silently reset).
- UI copy hardcoded French; design tokens/classes only; grid chips stay in the pinned order and the Créer strip branch never receives handlers (Story 2.6 byte-identical pins).

**Never:**
- No schema change, no lineage/parent column (the AC's « linked to the same flow » is read as: the variation card appears in the same Bibliothèque flow, both cards visible, identical prompt — FR-15 defers variant batches), no new REST route (prefill rides the Créer page's `searchParams`, enqueue rides the existing server-action surface), no client-side fetch of signed bucket URLs, no provider-call re-upload of reused references, no seed UI on the chips row (seed is core-owned, displayed via the existing mono seed surfaces).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Réutiliser (happy) | Viewer action on a completed card | `/creer?reuse=<id>` → Créer renders with prompt, model, ratio/duration, output count and reference-slot thumbnails restored exactly; mono estimate recalculated on mount for the restored params | Absent/foreign `reuse` id → Créer renders normally, no prefill, no error surface |
| Restore with drifted model | Restored `providerModelId` inactive/unknown | First active model selected; kept values displayed and flagged French by the validator (KEPT contract) | No silent reset |
| Launch with reused references | PromptBar carries reused slots | Core resolves each `{slot, sourceGenerationId, sourceKey, contentType}` against the owned row's references/outputs and records `{slot, key, contentType, bytes}` VERBATIM (no re-upload, no copy) | Absent/foreign source id, key/contentType mismatch, non-image, over-cap → French `LaunchValidationError`; nothing enqueued |
| Variation (happy) | « Variation » chip on a completed gallery card (or viewer action) | One server-action call → new queued row, same prompt/model/params + NEW `params.seed` (uuidv7), freshly frozen estimate; toast « Variation lancée » (role="status"); both cards visible after refresh | Non-completed row → French error toast, nothing enqueued; action failure → French role="alert" toast |
| Relancer with a carried seed | Failed row whose params carry `seed` | Re-enqueued params keep that seed verbatim; estimate recomputed fresh (cost lifecycle clean — Story 2.7 core) | No error |
| Utiliser comme référence (happy) | Chip on a card whose first output is an image | `/creer?reference=<id>` → « Départ » slot prefilled with the per-request signed thumbnail; launch records the output object as the new generation's reference verbatim | No image output → chip stays `aria-disabled`; server rejects non-image French |
| Strip pins | Créer strip rendering | All four DONE chips stay `aria-disabled` byte-identical — the strip branch never forwards handlers | — |

</intent-contract>

## Code Map

- `src/core/jobs/generation.ts` -- THE core file. `LaunchInput`/`LaunchReferenceInput` (~L395-408) + `validateLaunchReferences` (~L412) + `validateLaunchInput` (~L437): extend with the reuse-reference variant; make slot/count/type/cap validation kind-agnostic. `launchGeneration` (~L719): resolve reused entries verbatim (getForUser ownership + key/contentType match over `[...row.references, ...row.outputs]`). `relaunchGeneration` (~L835): re-attach `row.params.seed` after `effectiveParams` (L853). NEW `varyGeneration(userId, id)` beside it (mirror the relaunch body + seed injection). NEW `getGenerationReusePrefill(userId, id)` + `getGenerationReferencePrefill(userId, id)` beside `getGenerationDetailView` (~L1005; mint idiom: signedGetUrl ttlSeconds SIGNED_URL_TTL_SECONDS, failed mint drops the entry, log.warn without the URL). `generationSeedValue` (~L587) already renders `params.seed` — untouched. uuidv7 already imported.
- `src/app/actions/generations.ts` -- `LaunchReferencePayload` (~L46) + `decodeReferences` gain the reuse variant (`kind: "upload" | "reuse"` discriminator); NEW `varyGenerationAction(id)` mirroring `relaunchGenerationAction` (~L110). Register imports already present.
- `src/components/prompt-bar.tsx` -- `PromptBarReference` (~L28) becomes a union (file entry unchanged; reused entry `{url, contentType, sourceGenerationId, sourceKey}`); slot rendering uses `reference.file?.name ?? « réutilisée »` for alt/label — removal and drop-target behavior unchanged.
- `src/components/parameter-chips.tsx` -- props (~L60): add `initialPrompt?`, `initialModelId?`, `initialReferences?` (reused entries bypass object-URL creation/revocation — `urlsRef` only tracks files). `useState` seeds (~L177-183) honor them; model falls back to first active when the restored id is absent from `models`. `launch` (~L248): collect reused entries into the reuse payload instead of base64. Estimate already recomputes synchronously on mount from restored values (FR-8 — no change needed).
- `src/app/(protected)/creer/page.tsx` -- accept `searchParams: Promise` (Next 16 convention: awaited), read `reuse`/`reference` (reuse wins), call the two core reads, pass prefill props to `ParameterChips`; null read → render Créer normally.
- `src/components/generation-grid.tsx` -- `DONE_ACTION_LABELS` (~L69) unchanged; `GenerationMedia` gains `onVary?`/`onUseAsReference?` (gallery-only); « Variation » real ⇔ `onVary` provided; « Utiliser comme référence » real ⇔ handler AND `view.outputs[0]?.contentType.startsWith("image/")`. `GenerationCard`/`GenerationGrid` (~L310-330) forward the handlers ONLY in the gallery branch (strip byte-identical pin).
- `src/components/generation-viewer.tsx` -- `GenerationGallery` host (~L360) gains `varyView` (action + toast + `router.refresh()`), `reuseView`/`useAsReferenceView` (`router.push`); `ViewerOverlay` (~L213-228) wires « Réutiliser les paramètres » (always real), « Variation » (real), « Utiliser comme référence » (real ⇔ first image output) — « Télécharger » wiring untouched.
- `src/components/toast.tsx` -- add `variation` kind to `ToastKind`/`KIND_STYLES` (success treatment, sr-only label word « Variation », role="status").
- `tests/generation-core.test.ts`, `tests/generations-actions.test.ts`, `tests/generation-grid.test.tsx`, `tests/generation-viewer.test.tsx`, `tests/parameter-chips.test.tsx`, `tests/prompt-bar.test.tsx` -- pins to extend (see Tasks). `tests/bibliotheque-page.test.tsx` idiom for a page-level test of the Créer searchParams prefill.

## Tasks & Acceptance

**Execution:**
- `src/core/jobs/generation.ts` -- add the reuse reference variant through launch validation + `launchGeneration`, the `varyGeneration` core, the seed-preservation amendment in `relaunchGeneration`, and the two prefill reads -- all reproducibility semantics live in core.
- `src/app/actions/generations.ts` -- extend the wire payload + decode and add `varyGenerationAction` -- the story's only new server-action surface (no new route, no exception-list change).
- `src/components/prompt-bar.tsx` + `src/components/parameter-chips.tsx` -- reused-reference union, prefill props, launch payload split, model fallback -- Créer becomes prefillable without touching the chip/estimate logic.
- `src/app/(protected)/creer/page.tsx` -- read `searchParams`, call the prefill reads, pass props -- the entry point for both navigations.
- `src/components/generation-grid.tsx` -- gallery-only `onVary`/`onUseAsReference` chip wiring -- the deferred-chip pattern goes live per Story 2.6 pins.
- `src/components/generation-viewer.tsx` + `src/components/toast.tsx` -- viewer action wiring, host variation handler + `variation` toast kind -- the viewer becomes the reproduction cockpit.
- `tests/generation-core.test.ts` -- core pins: varyGeneration (completed guard, seed differs and is present, params otherwise identical, references verbatim, fresh estimate), relaunch seed preservation, reused-reference resolution (verbatim record from references/outputs source; foreign id, key mismatch, non-image, over-cap errors), prefill reads (absent/foreign → null; failed mint drops the entry).
- `tests/generations-actions.test.ts` -- action pins: varyGenerationAction auth/error mapping; decode passthrough of the reuse payload.
- `tests/generation-grid.test.tsx` + `tests/generation-viewer.test.tsx` -- chip/action pins: real with handler, aria-disabled without, video-only reference gating, Variation click → one action call + one « Variation lancée » role="status" toast + failure alert toast, Réutiliser/Utiliser clicks navigate; strip pins untouched (byte-identical assertions).
- `tests/parameter-chips.test.tsx` + `tests/prompt-bar.test.tsx` (+ a Créer-page test) -- prefill pins: prompt/model/params/references restored, estimate computed from restored params, model-drift fallback with KEPT flagging, reused slot thumbnail render/removal, launch payload carries the reuse variant (no base64 for it).

**Acceptance Criteria:**
- Given a completed generation, when the operator clicks « Réutiliser les paramètres », then Créer opens with prompt, model, ratio/duration, output count and reference slots repopulated exactly and the mono estimate reflects the restored parameters before launch (FR-8); a drifted model falls back with KEPT-value flags, and an absent/foreign reuse id degrades to plain Créer.
- Given a completed generation, when the operator clicks « Variation », then a new queued job is enqueued with identical parameters but a new core-generated seed (visible in the new card's dossier) and a freshly frozen estimate; a failed/cancelled row's Relancer keeps any carried seed verbatim with a clean cost lifecycle (Story 2.7 behavior intact in the gallery).
- Given a completed generation with media, when the operator clicks « Utiliser comme référence », then the first image output lands in the « Départ » slot of the Créer prompt bar and the next launch records it verbatim server-side without re-upload; foreign or tampered reuse payloads are French-rejected and enqueue nothing.
- Given the Créer strip and existing pins, when `npm run lint`, `npm run typecheck`, `npm run test`, `npm run test:arch` run, then all pass with the strip byte-identical and no new architecture exceptions.

## Design Notes

- **Reused references ride keys, not bytes:** relaunch (Story 2.7) already records `row.references` verbatim on the new row — Réutiliser/Utiliser-launched generations extend the same idiom to references claimed from the source row (references OR outputs), ownership-checked via `getForUser`. No storage read/copy port, no client fetch (CORS made client fetching of presigned URLs a dead end — Story 3.3's finding). The shared-key coupling across rows is a known Story 3.7 deletion consideration, unchanged by this story.
- **Seed semantics (the L585 deferral closes here):** the closed ParameterField vocabulary has no seed field and `effectiveParams` drops unknown keys — so Variation injects `seed` AFTER `effectiveParams` (core-only, uuidv7) and relaunch re-attaches the stored one verbatim. The worker submits `row.params` verbatim to the provider adapter (`src/worker/handlers.ts` ~L594), so the seed rides the provider body; provider-side acceptance of the extra key is a manual-check residual (harmless display-wise: `generationSeedValue` already renders it mono).
- **Navigation, not props, across surfaces:** Bibliothèque and Créer are separate server pages with no shared store — the house pattern (page-level core reads, no client fetch) makes the `?reuse=`/`?reference=` searchParams the only seam. Mutual exclusion: `reuse` wins.

## Verification

**Commands:**
- `npm run lint` -- expected: clean, no new warnings
- `npm run typecheck` -- expected: clean
- `npm run test` -- expected: all suites pass including the extended core/action/grid/viewer/chips/prompt-bar pins
- `npm run test:arch` -- expected: clean (server action only — no new exception registrations)

**Manual checks (if no CLI):**
- From the Bibliothèque: open a completed card, Réutiliser → Créer prefilled (tweak one chip, regenerate, confirm the estimate), Variation → a second card appears with the same prompt and a different mono seed, Utiliser comme référence → Départ slot filled. Relancer a failed card. Confirm the strip is unchanged and a video-only card's reference chip stays inert.

## Review Triage Log

### 2026-10-04 — Review pass
- verdicts: 21 findings — high 0, medium 4, low 13, false 4, maybe-false 0
- findings:
  - `[medium]` `[patch]` blind-hunter: `varyView` has no in-flight guard — a double-click on the card chip or the viewer action enqueues TWO billed variation rows (the action is not idempotent) — VERIFIED (no pending state anywhere on the path; the relaunch button guards with `disabled={pending}`, the launch path with `submitting`) — patched: ref-shaped in-flight guard in `GenerationGallery.varyView` (re-entrant clicks ignored until the action settles) + mounted re-entrant-click pin (3 clicks → 1 action call).
  - `[medium]` `[patch]` edge-case-hunter: same in-flight-guard root cause on `varyView` — patched with the same guard.
  - `[medium]` `[patch]` verification-gap (other): same in-flight-guard root cause, flagged as untested — patched with the guard + its pin.
  - `[medium]` `[patch]` blind-hunter: the new `variation` toast kind's sr-only label word « Variation » is pinned by no test — a regression to « Connecté » would pass the suite (the exact Story 3.3 lesson, where the same gap was patched) — patched: `ToastViewport` kind pin added in `tests/key-panel.test.tsx` (role="status", label word, success treatment, never the key treatment).
  - `[low]` `[patch]` blind-hunter: the rewritten viewer "all real" test claims a pinned order but never asserts DOM order and leaves a dead `let cursor = -1;` — VERIFIED — patched: strict increasing-index order assertion added, dead variable now used as the cursor.
  - `[low]` `[patch]` blind-hunter: the contract says the reference chip targets the FIRST image output, but the prefill read and both gates use `outputs[0]` gated on image — a mixed `[video, image]` row keeps the chip inert — VERIFIED (mixed rows are not produced by today's homogeneous generations but the port does not forbid them) — patched: `.find(image/*)` in `getGenerationReferencePrefill`, `.some(image/*)` in both gates; mixed-row pins added (core + grid).
  - `[low]` `[patch]` edge-case-hunter: same first-image root cause (filed as a claim against the spec wording) — patched with the same change.
  - `[low]` `[patch]` blind-hunter: `typeof reuse === "string"` on the Créer page swallows Next's `string[]` for repeated params, silently degrading `?reuse=a&reuse=b` to plain Créer and breaking « reuse wins » — VERIFIED (safe degradation, hand-crafted-URL-only state) — patched: first-element extraction (`Array.isArray(v) ? v[0] : v`) for both params.
  - `[low]` `[patch]` edge-case-hunter: same searchParams-array root cause — patched with the same change.
  - `[low]` `[patch]` verification-gap: `varyView`'s network-crash `.catch` branch has no test (all sibling action hosts pin the rejected path) — deleting the catch would pass the suite — patched: `mockRejectedValue` pin (one role="alert" fallback toast, `router.refresh` never called).
  - `[low]` `[patch]` blind-hunter: no mounted test for the CARD-level « Utiliser comme référence » click (only SSR presence + the viewer outline path) — patched: mounted navigation pin (`router.push("/creer?reference=gen-1")`).
  - `[low]` `[reject]` blind-hunter: no path reproduces a COMPLETED row with its same seed (Réutiliser drops the carried seed at effective recompute; Variation deliberately mints a new one) — refuted: no AC of the epic asks for same-seed re-generation of a completed row; Variation is DEFINED as a new seed, Relancer is failed/cancelled-only by the AC, and variant batches are deferred to FR-15 (P1).
  - `[low]` `[reject]` blind-hunter: missing page-level model-drift pin through `?reuse=` — rejected: the drift behavior is pinned at the component level (ParameterChips) and the page's prop-forwarding is pinned by the other creer-page tests; the added test would duplicate coverage.
  - `[low]` `[reject]` blind-hunter: handlers forwarded to `GenerationMedia` regardless of variant — a direct `<GenerationCard variant="strip" onVary=…>` would render real chips — rejected: the strip renders only through `GenerationGrid` (whose strip branch never forwards, pinned by tests); a structural variant guard adds a branch for a misuse no caller performs, same shape as the Story 3.2/3.3 wiring.
  - `[low]` `[reject]` blind-hunter: reused entries each await a sequential `getForUser` — rejected: at most MAX_REFERENCES (4) reads, typically 1, on a path that already uploads files; a dedup/parallel refactor adds caching complexity for no observable latency.
  - `[low]` `[reject]` blind-hunter: a failed reuse-prefill mint silently drops the reference slot — rejected: the drop is the contracted detail-view idiom, the degradation is VISIBLE (the slot renders empty with the « N / 4 références » counter), and an inline notice would add a new surface the contract did not ask for.
  - `[low]` `[reject]` blind-hunter: `relaunchGeneration`/`varyGeneration` duplicate ~30 lines — rejected: the two enqueue paths differ in guard and seed semantics by design; a shared helper adds indirection for two call sites with no named harm.
  - `[false]` `[reject]` edge-case-hunter: `row.params.seed` could be `null` after a JSON round-trip (`!== undefined` check) — refuted: the only seed writer is core's uuidv7 injection (a string) and relaunch preserves existing values verbatim; no writer ever produces `null`, so the state is unreachable through the program.
  - `[false]` `[reject]` edge-case-hunter: `prefillRecord` could assign an out-of-vocabulary slot — refuted: reference slots are validated against the closed `REFERENCE_SLOTS` vocabulary at launch validation, so a recorded row can only carry the four known ids; an out-of-vocab key would additionally be ignored by the PromptBar's slot iteration (safe degradation).
  - `[low]` `[reject]` edge-case-hunter: a tampered wire payload without `kind`/`base64` crashes `decodeReferences` into the generic French line — rejected: the path fails safe (generic French message, nothing enqueued, logged) and is unreachable through the app's own client; specific French copy for malformed wire input would add a validation branch for it.
  - `[false]` `[reject]` verification-gap (other): the injected `seed` rides the provider request body unverified — refuted as a finding: this is the spec's own documented manual-check residual (Design Notes), already recorded; nothing in the diff contradicts it.

## Auto Run Result

Status: done

**Summary:** Story 3.4 implemented — the Bibliothèque becomes the reproduction cockpit: « Réutiliser les paramètres » (viewer action → `/creer?reuse=<id>`) prefills Créer server-side (prompt, model, params, reference slots) through two new core reads with per-request signed thumbnails; « Variation » (card chip + viewer action) enqueues a NEW row with identical parameters and a fresh core-generated uuidv7 seed behind an in-flight guard, confirmed by a distinct « Variation lancée » toast; Relancer keeps a carried seed verbatim (Story 2.7 behavior intact); « Utiliser comme référence » navigates to `/creer?reference=<id>` targeting the first image output into the « Départ » slot; launches record reused references verbatim server-side (ownership-checked against the source row's references/outputs — no re-upload, no client fetch, tampered payloads French-rejected). The Créer strip stays byte-identical.

**Files changed:** `src/core/jobs/generation.ts` (reuse-reference union through launch validation, verbatim resolution, `varyGeneration`, relaunch seed re-attach, `getGenerationReusePrefill`/`getGenerationReferencePrefill`); `src/app/actions/generations.ts` (payload union + decode, `varyGenerationAction`); `src/components/prompt-bar.tsx` + `src/components/parameter-chips.tsx` (reused-reference union, prefill props, model-drift fallback, payload split); `src/app/(protected)/creer/page.tsx` (searchParams seam, array-safe extraction, reuse-wins); `src/components/generation-grid.tsx` (gallery-only `onVary`/`onUseAsReference`, image-output gate); `src/components/generation-viewer.tsx` (host handlers, in-flight guard, overlay action wiring); `src/components/toast.tsx` (`variation` kind); tests extended/new: `generation-core`, `generations-actions`, `generation-grid`, `generation-viewer`, `parameter-chips(-launch)`, `prompt-bar`, `key-panel`, `bibliotheque-page`, `creer-page` (new), `empty-state` (page-signature update).

**Review findings breakdown:** 21 findings — 11 rows patched across 7 root-cause groups (in-flight guard on Variation; first-image targeting for the reference chip; array-safe searchParams extraction; `variation` toast sr-only pin; viewer order assertion + dead-variable cleanup; network-crash pin; card-level reference-navigation pin), 0 deferred, 10 rejected (4 `false` with refutations, 6 `low` judged not worth added complexity or duplicate coverage). Follow-up recommended: two medium entries patched — the named unverified risk is the provider-side acceptance of the injected `seed` key (manual check, see residual risks).

**Verification performed:** `npm run lint` clean · `npm run typecheck` clean · `npm run test` 689 passed / 10 pre-existing skips (683 before the patch pass, 689 after — all new pins green) · `npm run test:arch` 7 passed — run after the original implementation AND again after the review patch pass. Matrix test audit: all 7 I/O-matrix rows covered by executed passing tests.

**Residual risks (unverified, manual checks):** whether each provider accepts the extra `seed` key injected into the request body (the worker submits `row.params` verbatim — display is safe either way via `generationSeedValue`); real-browser double-click behavior of the in-flight guard and the end-to-end reuse/reference navigations can only be confirmed by the manual checks above.
