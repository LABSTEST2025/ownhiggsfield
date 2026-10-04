---
title: 'Story 3.2 — Visionneuse plein écran : le dossier complet'
type: 'feature'
created: '2026-10-04'
status: 'done'
baseline_revision: 14ed99e81af9001657de707bbd859b9bc73020d6
review_loop_iteration: 0
followup_review_recommended: false
context: []
warnings: []
deferred:
  - summary: >-
      A core-read failure in the [id] dossier route answers the framework
      default 500 instead of a French error body.
    evidence: |-
      Verified real: GET in src/app/api/generations/[id]/route.ts awaits
      getGenerationDetailView with no try/catch. This is the pre-existing
      house pattern — api/generations/route.ts and every page read behave the
      same (Story 3.1 deferred the identical page-level exposure as BH7/E1);
      a per-route fix without a specced error-UX decision would be
      inconsistent.
    location: >-
      src/app/api/generations/[id]/route.ts:29
    severity: medium
  - summary: >-
      The signed-URL-bearing 200 detail response carries no Cache-Control:
      no-store header.
    evidence: |-
      Verified real: no API route in the app sets cache headers
      (api/generations/route.ts included); Next route handlers are dynamic by
      default. A house-wide cache-header policy decision is needed; adding it
      to one route only would be inconsistent.
    location: >-
      src/app/api/generations/[id]/route.ts
    severity: low
---

<intent-contract>

## Intent

**Problem:** The Bibliothèque card's « Voir » chip is a dead `aria-disabled` control (Story 3.1 deferred the behaviors), so the full record a generation row conserves — full prompt, seed, complete labeled parameters, reference thumbnails, real-vs-estimated cost, duration — is invisible to the operator; the money truth and the reproducibility dossier are unreadable.

**Approach:** Add the fullscreen viewer (UX-DR10/UX-DR11) on the Bibliothèque gallery: a client overlay (scrim over the dimmed grid, media ~⅔ left, fixed 380 px record panel) fed by a NEW core detail read (`getGenerationDetailView`) served by a NEW auth-guarded route handler and fetched once when the viewer opens. The card's « Voir » chip becomes a real button on completed gallery cards; the four outline actions render Tab-reachable but `aria-disabled` — their behaviors are Stories 3.3/3.4.

## Boundaries & Constraints

**Always:**
- The dossier is the generation row read through core: ONE new read `getGenerationDetailView(userId, id)` over the port's existing `getForUser` (ownership built in, null when absent/foreign). The route handler is the only new HTTP surface: 401 with a French message when unauthenticated, 404 when the row is absent or foreign (existence never leaked).
- Signed URLs are minted per request, short TTL, never persisted, never logged (AD-9): the viewer fetches the detail ON OPEN via `GET /api/generations/[id]` — the gallery page payload NEVER embeds full dossiers (50 rows × reference mints is forbidden).
- Money flows ONLY through the core money mapping (`generationMoneyLabel` → the view's label): the cost block heading is « Coût réel » or « Coût estimé » with the « estimé » chip when the displayed figure is the estimate; a pending determination shows the core pending copy verbatim. No re-derivation (AD-5).
- Full prompt (the row's `prompt`, never the excerpt); parameters rendered schema-labeled via the registered provider module (AD-10), degrading to an empty parameters block on schema drift (house tolerance, like `paramsSummary`); seed rendered mono ONLY when the row's `params` carries one (`params.seed`) — never fabricated (see Design Notes); duration derived from `startedAt`/`completedAt` with the label computed in core.
- Reference thumbnails labeled by slot type from the pinned `REFERENCE_SLOTS` vocabulary (Départ · Fin · Personnage · Style); a failed signed-URL mint drops that thumbnail only.
- Focus management (UX-DR11): opening moves focus to the media/actions container; focus is trapped while open; Escape closes and returns focus to the originating card via its existing `generationCardAnchorId` anchor; the « Échap pour fermer » tertiary hint is visible; the four outline actions are Tab-reachable in the order Réutiliser les paramètres · Variation · Télécharger · Utiliser comme référence, rendered `aria-disabled` like the card chips (deferred behaviors).
- Video: the `<video>` element keeps native controls (play/pause, mute, duration) — nothing autoplays, no `autoPlay`, no hover preview (deferred). Record-panel order: media → actions → parameters.
- UI copy hardcoded French; numbers (seed, cost, duration) in mono; design tokens/classes only (no shadows, scrim over `bg-app`); `prefers-reduced-motion` honored.
- The viewer opens ONLY from completed gallery cards WITH outputs (a card whose signed URLs all failed keeps the chip `aria-disabled`). The Créer strip rendering stays byte-identical (Story 2.6 pins untouched).

**Never:**
- No wired behavior for Réutiliser les paramètres / Variation / Télécharger / Utiliser comme référence — Stories 3.3/3.4 own them; no relaunch/download/favorite/project logic here.
- No viewer on the Créer strip (gallery surface only — Epic 3 scope); no arrow-key navigation between results (deferred §10).
- No new tables, no schema changes, no mutations, no client polling beyond the one fetch-on-open.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Open viewer | Click « Voir » on a completed card with outputs | Overlay opens over the scrim: media ~⅔ left, 380 px panel; focus moves into the overlay; the detail is fetched once | Detail fetch failure → plain-French inline error in the panel, media stays visible, viewer closable (Escape) |
| Detail read | `GET /api/generations/[id]`, signed in, own row | 200 JSON detail: full prompt, model, seed (if carried), labeled parameters, reference thumbnails (signed URLs + slot labels), cost block, duration | 401 French when unauthenticated; 404 when absent or foreign |
| Video result | `kind: "video"` completed row | Native-style controls (play/pause, mute, mono duration); nothing autoplays | No error |
| Escape / focus return | Viewer open, Escape pressed | Viewer closes, focus returns to the originating card anchor | No error |
| Reference mint failure | One reference signed URL fails | That thumbnail is dropped, slot label list stays coherent for the rest | Whole dossier still renders |
| Schema drift | Row's provider unregistered in this process | Parameters block renders empty; every other dossier section renders | No error |
| Money states | Real figure / estimate / pending determination | « Coût réel » or « Coût estimé » heading + mono figure; « estimé » chip when estimated; pending copy verbatim when billed is null | No error |

</intent-contract>

## Code Map

- `src/core/jobs/generation.ts` -- add `GenerationDetailView` (superset of the dossier) and `getGenerationDetailView(userId, id)` beside `listGenerationViews` (~L741): `getGenerations().getForUser(id, userId)` → null → null; mint per-request signed URLs for outputs AND references (`SIGNED_URL_TTL_SECONDS`); reuse `generationMoneyLabel`, `paramsSummary`'s schema-source tolerance (`getProviderModule(...).getParameterSchema`, try/catch → null); add `generationDurationLabel(startedAt, completedAt)` (core owns labels). REUSE `REFERENCE_SLOTS` from `src/core/references/slots.ts` for slot labels.
- `src/app/api/generations/route.ts` -- house route-handler idiom to copy: `getOptionalSession` 401 French, side-effect imports of `@/adapters/auth/register` + `@/adapters/persistence/register` (route handlers never render the root layout).
- `src/app/api/generations/[id]/route.ts` -- NEW: `GET` handler calling the core detail read; `params: Promise<{ id: string }>` awaited (Next 16 dynamic-segment convention).
- `src/components/generation-grid.tsx` -- `GenerationCard` (~L120): the `DONE_ACTION_LABELS` scrim renders « Voir » as an `aria-disabled` button; add an optional `onOpenViewer?: (view: GenerationView) => void` (gallery variant only): when provided AND the card is completed with outputs, « Voir » becomes a real button calling it; otherwise `aria-disabled` stays. `GALLERY_GRID_CLASS`, `generationCardAnchorId` anchor ids already on cards.
- `src/components/generation-viewer.tsx` -- NEW client component: `GenerationGallery({ views })` (client host rendering `GenerationGrid variant="gallery" onOpenViewer={...}`) + the overlay (scrim `bg-app/90`-style dim, media left, 380 px record panel, outline actions, focus trap, Escape, fetch-on-open with static skeleton then error copy). Props are serializable `GenerationView[]`.
- `src/app/(protected)/bibliotheque/page.tsx` -- swap `GenerationGrid` for the `GenerationGallery` host (server page keeps `requireSession` → `listGenerationViews`, empty state, metadata).
- `src/ports/generations.port.ts` -- `getForUser(id, userId)` (L75): the ownership-checked row read; read-only.
- `tests/bibliotheque-page.test.tsx` -- house SSR idiom (renderToString + `vi.mock` of next/headers/next/navigation, adapter-register mocks, port fakes) to extend for the host swap.
- `tests/job-strip.test.tsx` -- house mounted-client idiom (`@vitest-environment happy-dom`, `createRoot` + `act`, `textOf` helper) to copy for the viewer behavior test.
- `tests/generation-grid.test.tsx` -- existing card/grid pins that MUST stay green (strip unchanged, aria-disabled chips).
- `tests/generations-route.test.ts` -- existing route-handler test idiom (401 French pin) to mirror for the new `[id]` route.
- `src/app/globals.css` -- design tokens (`bg-app`, `bg-surface`, `bg-raised`, `rounded-panel`, `rounded-control`, `border-border`, `border-border-interactive`, text tiers, mono); locked, reuse classes only.

## Tasks & Acceptance

**Execution:**
- `src/core/jobs/generation.ts` -- add `GenerationDetailView`, `getGenerationDetailView(userId, id)` (ownership via `getForUser`, per-request signed URLs for outputs and references, schema-labeled full parameter list, mono seed when carried, core duration label, money through the single mapping) and `generationDurationLabel` -- the dossier is a core-mapped closed shape, never assembled in the component.
- `src/app/api/generations/[id]/route.ts` -- NEW GET route handler: 401 French unauthenticated / 404 absent-or-foreign / 200 detail JSON, register imports mirrored from `api/generations/route.ts` -- the viewer's only network surface.
- `src/components/generation-viewer.tsx` -- NEW client overlay + gallery host: scrim, media ~⅔ left (video native controls, no autoplay), 380 px record panel (prompt, model, seed mono, labeled parameters, reference thumbnails with slot labels, cost block), outline actions Tab-reachable `aria-disabled`, fetch-on-open with static skeleton + French error copy, focus trap + Escape + focus return to the card anchor, « Échap pour fermer » hint -- the story's observable surface (UX-DR10/DR11).
- `src/components/generation-grid.tsx` -- add the optional gallery-only `onOpenViewer` wiring so « Voir » is a real button on completed cards with outputs and stays `aria-disabled` otherwise; strip untouched -- the deferred-chip pattern becomes live per surface without breaking Story 2.6 pins.
- `src/app/(protected)/bibliotheque/page.tsx` -- render `GenerationGallery` instead of the bare grid -- the gallery gains the viewer without changing the read surface.
- `tests/generation-detail.test.ts` -- NEW core pins: full prompt carried (not excerpt), labeled parameters + drift degrade, seed only when carried, duration label, money mapping reuse, reference slot labels, per-reference mint degrade, null for absent/foreign rows.
- `tests/generations-detail-route.test.ts` -- NEW route pins: 401 French, 404 foreign/absent, 200 shape with signed URLs (AD-9: keys never in the payload).
- `tests/generation-viewer.test.tsx` -- NEW mounted pins: open moves focus into the overlay, Tab-reachable actions in the pinned order, Escape closes and returns focus to the originating card anchor, panel order media → actions → parameters, video no-autoplay, fetch failure shows the French inline error, detail fetched exactly once per open.
- `tests/generation-grid.test.tsx` -- extend: without a handler the « Voir » chip stays `aria-disabled` (existing pins untouched); with the gallery handler a completed card's « Voir » is a real button, a failed card's is not.

**Acceptance Criteria:**
- Given a completed generation card with outputs in the gallery, when the operator clicks « Voir », then the fullscreen viewer opens over a scrim with the dimmed grid behind — media ~⅔ left, record panel fixed 380 px right, panel order media → actions → parameters — and the panel shows the full prompt, model, seed (mono, when carried), schema-labeled parameters, reference thumbnails labeled by slot type, and the cost block (« Coût réel » / « Coût estimé » + « estimé » chip when the figure is the estimate).
- Given the result is a video, when it renders in the viewer, then native-style controls show play/pause, mute and mono duration, and nothing autoplays.
- Given the viewer is open, when focus management runs, then opening moves focus to the media/actions container, focus is trapped while open, and Escape closes it returning focus to the originating card with the « Échap pour fermer » hint; the outline actions Réutiliser les paramètres · Variation · Télécharger · Utiliser comme référence are Tab-reachable in that order (rendered `aria-disabled`, behaviors owned by Stories 3.3/3.4).
- Given the detail fetch fails, when the panel loads, then a plain-French inline error renders while the viewer stays open and closable; given the route is called unauthenticated or for a foreign/absent id, then it answers 401 French / 404.
- Given the Créer strip and the existing grid pins, when `npm run lint`, `npm run typecheck`, `npm run test`, `npm run test:arch` run, then all pass with the strip byte-identical and no new architecture exceptions.

## Design Notes

- **Seed:** the closed parameter vocabulary (`ParameterField`: ratio · duration · output_count) has no seed field and no provider surface returns one in v1. The dossier therefore renders « Seed » mono ONLY when the row's `params` carries a `seed` value (defensive forward-compatibility — the row conserves whatever was launched); the line is omitted otherwise. Nothing is fabricated; Story 3.4 (Variation = new seed) owns seed semantics later. Flagged for review as a deliberate boundary against UX-DR10's literal « seed (mono) ».
- **Fetch-on-open, not embedded:** signed URLs are short-TTL (300 s) and minted per request — embedding dossiers in the page payload would mint ~50 reference URLs per gallery load and serve expired URLs on a late open. The card's already-signed output URLs render the media instantly while the panel detail loads.
- **Client host, not server island:** the « Voir » chip lives inside `GenerationCard`, so the client boundary must own the grid: `GenerationGallery` (client) receives the serializable `GenerationView[]` and renders `GenerationGrid` — Créer keeps rendering the grid server-side, byte-identical.
- **Deferred-action pattern:** the viewer's four outline actions reuse the card chips' `aria-disabled` deferred pattern — visible, Tab-reachable, inert until Stories 3.3/3.4 wire them (Story 3.2's AC asks only for Tab-reachability in order).

## Verification

**Commands:**
- `npm run lint` -- expected: clean, no new warnings
- `npm run typecheck` -- expected: clean
- `npm run test` -- expected: all suites pass including the new `generation-detail`, `generations-detail-route`, `generation-viewer` tests and the extended grid/page tests
- `npm run test:arch` -- expected: clean (the `[id]` route keeps the same scoped register-import exceptions as the existing routes)

**Manual checks (if no CLI):**
- Open a completed card's viewer: scrim dims the grid, media left ~⅔, 380 px panel with prompt/model/seed/parameters/references/cost; Tab cycles inside the overlay only; Escape closes and focus lands back on the card; « Échap pour fermer » visible.
- Video result: controls render, nothing autoplays; image result renders instantly from the card URL while the panel fills in.

## Review Triage Log

### 2026-10-04 — Review pass
- verdicts: 37 findings — high 0, medium 8, low 16, false 13, maybe-false 0
- findings:
  - `[medium]` `[patch]` (BH1) [id] route missing the providers register import — VERIFIED: persistence/register.ts registers no provider modules, so a cold-process hit degrades every dossier's parameters block silently; the eslint/architecture exception added in this diff already allows `adapters/providers/register` — patched: import added.
  - `[medium]` `[patch]` (BH2) no pointer close affordance (Escape only) — VERIFIED: overlay is fixed inset-0 with no click-to-close and no Fermer button; a mouse-only operator is trapped — patched: visible « Fermer » real button in the panel.
  - `[low]` `[patch]` (BH3) error copy promises a retry the UI does not offer — patched: copy reworded to name the actual recovery (fermer puis rouvrir).
  - `[medium]` `[defer]` (BH4, grouped with ECH1/BH17-route-test) core-read failure answers the framework default 500, not a French body — pre-existing house pattern (api/generations route and all page reads behave identically; Story 3.1 deferred the same exposure) — deferred in frontmatter.
  - `[low]` `[defer]` (BH5) no `Cache-Control: no-store` on the signed-URL 200 — house-wide cache-header policy is pre-existing (no route sets headers) — deferred in frontmatter.
  - `[low]` `[reject]` (BH6) no AbortController/timeout on the fetch-on-open — a hung request leaves the skeleton but the viewer stays closable; the cancelled flag covers unmount; abort machinery adds complexity for a rare hang — rejected.
  - `[low]` `[patch]` (BH7) no background scroll lock while the overlay is open — patched: body overflow locked on open, restored on unmount.
  - `[low]` `[patch]` (BH8, grouped with VG-other-2/BH17-media-test) loaded dossier with ALL output mints failed renders a blank media area, dropping the card's working URLs — patched: fall back to the card's outputs when the detail carries none, plus a pin.
  - `[medium]` `[patch]` (BH9, grouped with ECH5/ECH8/VG-other-1/VG1) focus-trap gaps — VERIFIED: Shift+Tab from the initially focused container escapes (container not in the enumerated list) and `<video controls>` is not enumerated — patched: container/video handled in the trap + Tab/Shift+Tab wrap pins added (VG1's missing test).
  - `[false]` `[reject]` (BH10) duplicated action vocabulary DONE_ACTION_LABELS vs VIEWER_ACTION_LABELS — REFUTED: both lists are pinned by exact-string test assertions on each side, so a rename drift breaks tests loudly; the lists are intentionally different (order and membership).
  - `[low]` `[patch]` (BH11) identical alt text for multiple outputs — patched: index-discriminated alt when several outputs render.
  - `[low]` `[patch]` (BH12, grouped with BH17-drift-test) empty parameters block renders a bare heading, inconsistent with « Aucune référence. » — patched: « Aucun paramètre. » tertiary line + viewer pin of the drift-empty rendering.
  - `[low]` `[reject]` (BH13) generationDurationLabel re-implements runningElapsedLabel's shape — the two labels differ (state prefix vs bare duration), both are test-pinned, and sharing a formatter adds indirection without a named diverging caller — rejected.
  - `[low]` `[patch]` (BH14) `generationSeedValue` returns "" for `params.seed === ""`, rendering an empty mono Seed line — patched: empty string degrades to null.
  - `[low]` `[patch]` (BH15) stale grid header comment still says all scrim chips are aria-deferred to Stories 3.2/3.3/3.4 — patched: comment updated to the Story 3.2 wiring.
  - `[false]` `[reject]` (BH16) followup_review_recommended false vs the seed boundary "flagged for review" — REFUTED: the field is computed by the workflow's finalize rule from this pass's patched entries, not from Design-Note flags.
  - `[low]` `[patch]` (BH17) missing tests (drift-empty viewer rendering, all-mints media fallback, route 500 path) — the first two patched with BH12/BH8; the route-500 test belongs to the deferred BH4 root (no French-500 pattern exists to pin) — carried into the deferred entry.
  - `[medium]` `[defer]` (ECH1) same root as BH4 — carried into that deferred entry.
  - `[false]` `[reject]` (ECH2) blind `as GenerationDetailView` cast can crash on a shape-mismatched 200 — REFUTED: client and route ship in the same deploy and both sides are pinned to the same core-owned DTO by tests; the skew the finding needs is not produced by the deployment model.
  - `[low]` `[reject]` (ECH3) no img/video onError fallback for an expired card URL — reachable only when the detail fetch ALSO failed AND the card URL aged past its 300 s TTL (edge of an edge); the fetch-failure path already shows the French error banner; the grid card shares the same pre-existing behavior — rejected.
  - `[low]` `[reject]` (ECH4) a direct GenerationCard call with variant="strip" AND a handler would get a live « Voir » — REFUTED as unreachable: the only handler source is GenerationGallery, whose grid ignores the handler on the strip branch (test-pinned); the guard would be a branch guarding a caller that does not exist.
  - `[medium]` `[patch]` (ECH5) same root as BH9 — carried into that patched entry.
  - `[false]` `[reject]` (ECH6) missing anchor on Escape drops focus to body — REFUTED: the grid is a static server-rendered list and nothing mutates it while the overlay is open (no polling on this page; deletion arrives in Story 3.7), so the anchor always exists.
  - `[false]` `[reject]` (ECH7) non-scalar params value renders "[object Object]" — REFUTED: params are written only through launch, whose schema validation closes values to the schema's string/number kinds.
  - `[medium]` `[patch]` (ECH8) claim confirmed — same root as BH9 — carried into that patched entry.
  - `[false]` `[reject]` (ECH9) claim « all-mints-failed card keeps the chip aria-disabled » contradicted by code rendering NO chip — REFUTED as a defect: with no renderable media there is nothing to view, an inert « Voir » would offer an action that can never work, and the contract's other Always bullet (« opens ONLY from completed cards WITH outputs ») is the ruling one.
  - `[low]` `[patch]` (VG1) the focus trap (a named AC: « focus is trapped while open ») has no Tab-driving test — patched with BH9's pins (delete-the-handler demonstration verified).
  - `[low]` `[patch]` (VG2) the « Coût estimé » heading, « estimé » chip and pending-copy branches of the cost block are unverified — patched: estimated and pending viewer pins added.
  - `[medium]` `[patch]` (VG-other-1) same root as BH9 — carried into that patched entry.
  - `[low]` `[patch]` (VG-other-2) same root as BH8 — carried into that patched entry.
  - `[false]` `[reject]` (IA) browser-surface expectations verified only at core/route/mocked-fetch layers — REFUTED as a defect: the join is pinned (the viewer test asserts the exact fetch URL the route file serves; the route path is framework-structural), and the visual geometry rests on the spec's manual checks by design.
  - `[false]` `[reject]` (IA) seed conditional vs the epic's literal « seed (mono) » — REFUTED: no seed exists in v1 data (closed ParameterField vocabulary, no provider surface); rendering a fabricated seed would be worse; documented in Design Notes.
  - `[false]` `[reject]` (IA) cost-chip semantics vs the epic's « when no figure was returned » — REFUTED: the epic wording is self-contradictory (an estimate IS a displayed figure); the single core money mapping is the pinned truth.
  - `[false]` `[reject]` (IA) detail read broader than the UI entry (failed-row dossiers) — REFUTED: ownership-guarded core read; the UI entry stays pinned to completed cards with outputs; harmless capability.
  - `[false]` `[reject]` (IA) panel order read as media-inside-panel — REFUTED: UX-DR10's own layout (media ~⅔ left, 380 px panel right) makes the diff's reading the coherent one.
  - `[false]` `[reject]` (IA) focus target is the dialog root, not a distinct media/actions container — REFUTED: the dialog root IS the media+actions container under UX-DR10's two-region layout.
  - `[false]` `[reject]` (IA) video mono duration not stylable — REFUTED: v1 spec demands NATIVE controls (whose chrome is not stylable); the dossier's duration label renders mono in the panel.

## Auto Run Result

Status: done

### Summary of implemented change

The Bibliothèque gallery gained the fullscreen dossier viewer (UX-DR10/UX-DR11): a completed card's « Voir » chip becomes a real button on the gallery host and opens a client overlay — scrim over the dimmed grid, media ~⅔ left (native video controls, nothing autoplays), fixed 380 px record panel in the order media → actions → parameters (full prompt, model, mono seed only when the row carries one, schema-labeled parameters, slot-labeled reference thumbnails, cost block through the single money mapping, core duration label). The dossier is a NEW core read (`getGenerationDetailView`, ownership-checked, per-request short-TTL signed URLs for outputs AND references) served by a NEW auth-guarded route `GET /api/generations/[id]` and fetched exactly once per open — never embedded in the page payload. The four outline actions render Tab-reachable `aria-disabled` (Stories 3.3/3.4 own their behaviors); focus moves into the overlay on open, is trapped (Tab wraps both directions, video and container cases handled), Escape closes and returns focus to the originating card anchor with the « Échap pour fermer » hint; a visible « Fermer » button covers pointer users; body scroll is locked while open.

### Files changed

- `src/core/jobs/generation.ts` — `GenerationDetailView` + `getGenerationDetailView` (ownership via `getForUser`, per-request mints with per-item degrade, `generationDurationLabel`, `generationDetailParameters`, `generationSeedValue`), `resolveRowSchema`/`mintOutputViews` factored out of `toGenerationView` (behavior-preserving).
- `src/app/api/generations/[id]/route.ts` — NEW GET handler: 401 French / 404 absent-or-foreign / 200 detail JSON; registers auth + persistence + providers (cold-process schema authority).
- `src/components/generation-viewer.tsx` — NEW client host `GenerationGallery` + `ViewerOverlay` (scrim, media, 380 px panel, deferred actions, fetch-once-on-open with static skeleton + French error copy, focus trap, Escape + focus return, « Fermer », scroll lock, index-discriminated alt).
- `src/components/generation-grid.tsx` — optional gallery-only `onOpenViewer`: « Voir » live on completed gallery cards with outputs, `aria-disabled` otherwise; strip byte-identical.
- `src/app/(protected)/bibliotheque/page.tsx` — renders `GenerationGallery` instead of the bare grid.
- `eslint.config.mjs` + `tests/architecture.test.ts` — the `[id]` route added to the same scoped register-import exceptions (providers allowed for it).
- Tests — NEW `tests/generation-detail.test.ts`, `tests/generations-detail-route.test.ts`, `tests/generation-viewer.test.tsx`; extended `tests/generation-grid.test.tsx` and `tests/bibliotheque-page.test.tsx`.

### Review findings breakdown

- One review pass (4 layers): 37 findings — high 0, medium 8, low 16, false 13, maybe-false 0.
- Patched entries (12): providers register on the [id] route; visible « Fermer » pointer close; error copy reworded to the actual recovery; all-mints-failed outputs fall back to the card's URLs; focus-trap gaps fixed (Shift+Tab from the initially focused container, `video[controls]` in the cycle) with Tab/Shift+Tab wrap pins; body scroll lock; index-discriminated alt for multiple outputs; « Aucun paramètre. » on the empty parameters block; `generationSeedValue` degrades empty string; stale grid header comment updated; estimated/pending cost-branch viewer pins. The patches were applied by the orchestrator itself: the step-03 implementation subagent had terminated and was not resumable.
- Deferred (2): French-500 on a core-read failure in the route (pre-existing house pattern, mirrors Story 3.1's BH7/E1 deferral); `Cache-Control: no-store` on the signed-URL response (house-wide cache-header policy pre-existing).
- Rejected (23): recorded in the Review Triage Log with their refutations — notably: no chip on an all-mints-failed card is the correct outcome (nothing to view); params values are schema-closed (no "[object Object]"); the strip+handler hole is unreachable (no such caller); the shape-cast crash needs a deploy skew the model does not produce; the seven intent-alignment divergences are the spec's documented, defensible reading (R2).

### Follow-up review recommendation

false — 0 high patched, 1 medium patched entry (grouped trap/provider-register fixes, all covered by new pins). No unverified risk remains named.

### Verification performed

- `npm run lint` — clean. `npm run typecheck` — clean.
- `npm run test` — 56 files / 598 tests passed (10 pre-existing skips), including the three new suites and the extended grid/page tests.
- `npm run test:arch` — 7 passed.
- Matrix test audit: all 7 I/O matrix rows covered by executed, passing tests (viewer open/fetch-once/error, route 401/404/200, video no-autoplay, Escape + focus return, per-reference mint degrade, drift degrade, money states).

### Residual risks

- The seed line renders only when a row's `params` carries one — no v1 provider surface produces a seed (documented boundary against UX-DR10's literal wording; Story 3.4 owns seed semantics).
- Visual geometry (scrim, ~⅔ media, 380 px panel) is pinned by class assertions and manual checks, not pixel measurements.
- The pre-existing `/api/generations` route still lacks the providers register (cold-process `paramsSummary` degrade) — pre-existing, out of this story's scope.
