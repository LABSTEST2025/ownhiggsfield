---
title: 'Story 3.1 — Collecte automatique & grille Bibliothèque'
type: 'feature'
created: '2026-10-04'
status: 'done'
baseline_revision: 8deef38263fbd4851d601c493c95d18c5f34ea35
review_loop_iteration: 0
followup_review_recommended: false
context: []
warnings: []
deferred:
  - summary: >-
      No route-level error boundary exists: a persistence failure during the
      Bibliothèque read renders the framework default error surface, like every
      other dynamic protected surface.
    evidence: |-
      Verified real: src/app/(protected)/bibliotheque/page.tsx awaits
      listGenerationViews, which can reject on a transient DB outage, and no
      error.tsx exists anywhere under src/app. The exposure is the app-wide
      house pattern (Créer, keys, and every page that awaits core reads share
      it); a per-route error.tsx for Bibliothèque alone would be inconsistent
      without a product decision on error UX, which no Epic 3 story specs.
    location: >-
      src/app/(protected)/bibliotheque/page.tsx:31
    severity: medium
---

<intent-contract>

## Intent

**Problem:** The `/bibliotheque` route is a static first-launch empty state (Story 1.5 placeholder) — no generation ever collects there, so finished, failed, and cancelled work with its money truth has no durable home.

**Approach:** Turn `/bibliotheque` into a real gallery page that reads the server-owned generation rows through the existing core read (`listGenerationViews`) and renders them with the reusable five-state `GenerationCard` in a 3-column gallery grid (media capped 360 px, native ratio preserved), with a static skeleton while loading and the existing empty state when nothing exists. No new data model, no new mutations — Story 3.1 is a read surface over what Epic 2 already records.

## Boundaries & Constraints

**Always:**
- Cost figures flow only through the view's `moneyLabel` / `moneyEstimated` (core-mapped) — the grid never re-derives or reformats costs (AD-5: cost lives on the generation row, no derived copy).
- Media URLs come from per-request minted signed URLs (existing `toGenerationView` behavior); object keys never reach the client (AD-9).
- The gallery lists ALL terminal states together — completed, failed, AND cancelled — failed/cancelled cards persisting in place with plain-French cause, Relancer button, and billed flag.
- Reuse `GenerationCard`'s existing anatomy unchanged (Story 2.6 test pins stay green): the strip layout must be the default and byte-identical in behavior.
- Static skeleton blocks are surface-colored with NO animation (no `animate-pulse` — shimmer is exclusive to running jobs, UX-DR22).
- UI copy stays hardcoded French; page metadata title « Bibliothèque — Nova Studio ».

**Never:**
- No filters, search, favorites behavior, projects, viewer, or download actions — Stories 3.2–3.7 (card chips stay `aria-disabled` as today).
- No pagination / « charger plus » — not specced in v1; no new adapter method or listing constant beyond what exists.
- No new tables, no schema changes, no client-side polling on this page (server-rendered read; the page refreshes on navigation like Créer).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Terminal mix | Rows in completed, failed, cancelled states | Every terminal row renders as a card in the 3-column grid: completed → media + scrim chips; failed/cancelled → plain-French cause + accent Relancer + billed flag (« non débité » / « Remboursé ») | One card's failed signed-URL mint degrades only that card (existing core tolerance) |
| In-flight rows | queued/running rows exist | They render as their five-state live cards (queued/running anatomy) alongside terminal history | No error |
| Empty gallery | Zero rows (no generation ever created) | « Bibliothèque vide » empty state, centered, CTA to Créer (existing Story 1.5 copy) | No error |
| Loading | Page navigation before the rows resolve | `loading.tsx` renders static surface-colored skeleton blocks in the gallery shape — no shimmer | No error |
| Drifted provider | A row whose provider schema is unregistered in this process | `paramsSummary` degrades to empty on that card only (existing `paramsSummary` tolerance) | No error |

</intent-contract>

## Code Map

- `src/app/(protected)/bibliotheque/page.tsx` -- CURRENT static empty state to replace with the real gallery; keep the EmptyState for the zero-rows case and the metadata title.
- `src/components/generation-grid.tsx` -- `GenerationCard({ view })` (five-state anatomy, scrim chips aria-disabled, Relancer on failed/cancelled, billed flag, mono money via `view.moneyLabel`) and `GenerationGrid({ views })` (today a vertical `<ul>` list). Add the gallery variant here: 3-column grid, 14 px gutters, media cap 360 px.
- `src/core/jobs/generation.ts` -- `listGenerationViews(userId)` (~L741): the bounded read (newest-50 terminal + all active, merged by `mergeActiveGenerationRows`, per-request signed URLs, per-card degrade). `GenerationView` (~L208) already carries everything the card renders. REUSE as-is — read-only.
- `src/core/auth/session.ts` -- `requireSession()`; house page idiom: `src/app/(protected)/creer/page.tsx` (async server component calling core directly).
- `src/components/empty-state.tsx` -- `EmptyState { title, line, cta }` — reuse verbatim for the empty case.
- `src/components/generation-relaunch-button.tsx` -- existing Relancer server-action button rendered by the card; no change.
- `src/app/globals.css` -- design tokens (`bg-surface`, `bg-raised`, `rounded-panel`, `rounded-control`, `border-border`, text tiers); locked, reuse classes only.
- `tests/generation-grid.test.tsx` -- existing card/grid pins (2.6/2.7) that MUST stay green; extend with gallery-variant pins.
- `tests/empty-state.test.tsx` -- house SSR idiom (`renderToString` + `vi.mock` of `next/headers`, adapter registers, core modules) to copy for the new page test.

## Tasks & Acceptance

**Execution:**
- `src/components/generation-grid.tsx` -- add a `variant?: "strip" | "gallery"` prop to `GenerationGrid` and `GenerationCard` (default `"strip"` preserves current rendering exactly): gallery renders a semantic list (`<ul>`) laid out as a 3-column grid at desktop (collapsing on narrow viewports) with 14 px gutters, and the card's media class becomes `max-h-[360px]` (strip keeps `max-h-64`) -- UX-DR3 gallery geometry without touching strip pins.
- `src/app/(protected)/bibliotheque/page.tsx` -- rewrite as an async server component: `requireSession()` → `listGenerationViews(operator.id)` → zero views renders the existing `EmptyState` (« Bibliothèque vide » + CTA Créer), otherwise `GenerationGrid` with `variant="gallery"`; keep the metadata title -- the gallery becomes the durable read surface over generation rows (FR-13, AD-4).
- `src/app/(protected)/bibliotheque/loading.tsx` -- NEW static skeleton: surface-colored rounded blocks echoing the gallery grid shape (media block + text lines per cell), no animation -- UX-DR22 / AC skeleton.
- `tests/generation-grid.test.tsx` -- extend: gallery variant renders the 3-column grid with all cards inside the semantic list; media element carries the 360 px cap on a completed card; strip default rendering is unchanged (existing pins untouched) -- guard the variant switch.
- `tests/bibliotheque-page.test.tsx` -- NEW, house SSR idiom: (a) seeded views across completed/failed/cancelled render as cards with money label, billed flag, cause, Relancer; (b) queued/running views render their live cards; (c) zero views renders « Bibliothèque vide » with the Créer CTA; (d) `loading.tsx` renders skeleton blocks with no `animate-pulse` class -- the story's observable surface.

**Acceptance Criteria:**
- Given rows in all three terminal states exist, when the Bibliothèque renders, then every terminal generation appears in the grid with its record (prompt excerpt, model, parameters summary, mono cost — real cost or estimated + « estimé »), failed/cancelled cards persist in place with the plain-French cause, the accent Relancer button, and the billed flag.
- Given the gallery grid renders, when inspected, then it is a semantic list (`<ul>` implicit `role="list"`) of focusable card articles reusing the five-state card, 3 columns at desktop, media capped at 360 px with native ratio preserved and centered in its cell.
- Given the page loads, when rows are still being fetched, then static skeleton blocks render (no shimmer), and the surface is a bounded indexed read (newest-50 terminal bound + active set — the < 200 ms p95 envelope).
- Given no generation exists yet, when the Bibliothèque opens, then the « Bibliothèque vide » empty state renders centered with the outline CTA to Créer.
- Given `npm run lint`, `npm run typecheck`, `npm run test`, `npm run test:arch`, when run, then all pass with no new architecture exceptions.

## Design Notes

- **"Full record" interpretation:** the row IS the full record (prompt, model, seed and parameters in `params` jsonb, duration derivable from `startedAt`/`completedAt`, cost fields). The grid card reuses the 2.6 anatomy unchanged — seed/duration rendering is the fullscreen viewer's job (Story 3.2 dossier). No `GenerationView` extension is needed for 3.1.
- **Listing bound:** the gallery reuses `listGenerationViews`'s bounded read (newest 50 terminal + all active). No pagination exists anywhere in the Epic 3 plan (deferred like CSV export), so "every terminal generation appears" is honored at the state-coverage level — no terminal state is filtered out — within the product's bounded read. Flagged for review as a deliberate boundary.
- **In-flight rows:** `listGenerationViews` merges active rows; the gallery shows them as live cards rather than hiding them — consistent with « collecte automatique » and zero extra query surface.
- **Skeleton, not Suspense data-fetch:** use the route-level `loading.tsx` (framework-idiomatic instant shell while the server component resolves) rather than restructuring the page around `<Suspense>`; Créer has no loading surface, the gallery's AC demands one.

## Verification

**Commands:**
- `npm run lint` -- expected: clean, no new warnings
- `npm run typecheck` -- expected: clean
- `npm run test` -- expected: all suites pass including the extended `generation-grid.test.tsx` and the new `bibliotheque-page.test.tsx`
- `npm run test:arch` -- expected: clean (no new port-registration caller exceptions)

**Manual checks (if no CLI):**
- Visit `/bibliotheque` with seeded rows: cards in 3 columns, media ≤ 360 px tall, ratio preserved; failed card shows cause + Relancer + billed flag; cost always mono.
- Visit with zero rows: empty state identical to the Story 1.5 copy; skeleton visible briefly on a slow profile (throttle) with zero animation.

## Review Triage Log

### 2026-10-04 — Review pass
- verdicts: 14 findings — high 0, medium 2, low 10, false 2, maybe-false 0
- findings:
  - `[false]` `[reject]` (BH1) Media not vertically centered in its cell — REFUTED: `MEDIA_AREA_CLASS` hugs the media's own height (`flex justify-center`, no fixed cell height), so the media is centered in its container in both axes by construction; unequal card heights across a grid row are standard grid behavior and UX-DR3's actual constraint (« never cropped to a uniform cell ») holds — nothing is cropped or off-center within its own container.
  - `[low]` `[reject]` (BH2) AC 1 « every terminal generation appears » is unsatisfiable under the newest-50 bounded read — TRUE but the fix is rewording this build's spec AC; the boundary is already documented in Design Notes and flagged for human review, so the finding is rejected as a spec edit.
  - `[low]` `[patch]` (BH3, grouped with VG1) Page-test comment overstates AD-9 (« the object key itself never reaches the client ») while the assertion only proves the key is not rendered outside its signed URL — comment accuracy fix in `tests/bibliotheque-page.test.tsx`.
  - `[low]` `[patch]` (BH4) `loading.tsx` announces a labeled region (« Vos générations ») whose entire content is `aria-hidden` — drop the section label so no empty labeled region is exposed.
  - `[low]` `[patch]` (BH5) Skeleton cell anatomy (2 text lines → media → 1 line) does not echo the card's 3-lines-then-media order — add one text-line block per cell.
  - `[low]` `[patch]` (BH6) Gallery grid class literal duplicated in `loading.tsx` and `generation-grid.tsx` (drift risk between skeleton and real grid) — export one shared constant from `generation-grid.tsx` and import it in `loading.tsx`.
  - `[medium]` `[defer]` (BH7, grouped with E1) No error boundary for a failing `listGenerationViews` read (transient DB outage → framework default error surface) — deferred as the pre-existing app-wide pattern: no error.tsx exists for any route, Créer/keys share the exposure, and a per-route fix would be inconsistent without a specced error-UX decision; recorded in frontmatter `deferred`.
  - `[false]` `[reject]` (BH8) Active-vs-terminal ordering unspecified — REFUTED: `mergeActiveGenerationRows` sorts the merged set globally by `createdAt` desc, a deterministic chronological order; no harm was named and none exists.
  - `[low]` `[patch]` (BH9) Missing edge test: views containing ONLY queued/running rows must render the grid, not the empty state — add the case to the live-rows test.
  - `[low]` `[patch]` (BH10) Dead module-scoped `redirects` array in `tests/bibliotheque-page.test.tsx` (appended by the mock, never asserted, never cleared) — remove it (assert no redirect for a signed-in operator instead).
  - `[low]` `[reject]` (BH11) epic-3-context « real buttons never hover-only » vs the card's `aria-disabled` scrim chips — the chips are the frozen Story 2.6 design with interactivity explicitly deferred to Stories 3.2–3.4 (stated in the spec Boundaries and the card's header comment); the fix would edit planning/context docs, not code — rejected.
  - `[low]` `[reject]` (BH12) The < 200 ms p95 claim has no measurement in Verification — the bound is argued structurally (bounded newest-50 indexed read); adding a measurement protocol would edit this build's spec — rejected.
  - `[medium]` `[defer]` (E1, edge-case-hunter) Same root as BH7 — the page can 500 on a persistence read failure with no error.tsx — deferred with BH7 (pre-existing app-wide pattern).
  - `[low]` `[patch]` (VG1, verification-gap « other findings ») Same root as BH3 — AD-9 comment overstatement in the page test — patched with BH3.

## Auto Run Result

Status: done

### Summary of implemented change

The `/bibliotheque` route is no longer the static Story 1.5 placeholder: it is now the durable read surface over the server-owned generation rows (FR-13, AD-4/AD-5). An async server component (`requireSession()` → `listGenerationViews(operator.id)` — the existing bounded read: newest-50 terminal + all active, per-request signed URLs, per-card degrade) renders the reusable five-state `GenerationCard` in a new gallery variant — a semantic `<ul>` laid out as a 3-column grid at desktop (14 px gutters, collapsing on narrow viewports) with gallery media capped at 360 px (strip keeps 256 px). Zero views falls back to the pinned « Bibliothèque vide » empty state, unchanged. A route-level `loading.tsx` renders static surface-colored skeleton cells in the gallery shape with no animation. Failed/cancelled cards persist in place with plain-French cause, accent Relancer, and the billed flag; cost figures flow only through the view's core-mapped `moneyLabel`. No new tables, no mutations, no pagination — Stories 3.2–3.7 own the rest.

### Files changed

- `src/components/generation-grid.tsx` — added the `variant?: "strip" | "gallery"` prop (default strip byte-identical, Story 2.6/2.7 pins untouched) with the gallery media cap (`max-h-[360px]`) and the shared exported `GALLERY_GRID_CLASS` constant.
- `src/app/(protected)/bibliotheque/page.tsx` — rewritten as an async server component reading `listGenerationViews`; empty state on zero views, `GenerationGrid variant="gallery"` otherwise.
- `src/app/(protected)/bibliotheque/loading.tsx` — NEW static skeleton (three text lines + media + meta per cell), no animation, sharing `GALLERY_GRID_CLASS`.
- `tests/bibliotheque-page.test.tsx` — NEW: terminal mix (money/billed flag/cause/Relancer), live rows, only-in-flight edge (grid, not empty state), zero-views empty state, skeleton-without-animation pins.
- `tests/generation-grid.test.tsx` — extended: gallery grid geometry, `<li>` semantic-list wrapping, 360 px vs strip media caps.
- `tests/empty-state.test.tsx` — the Story 1.5 Bibliothèque pin updated for the now-async page (same copy assertions, still green).
- `_bmad-output/implementation-artifacts/epic-3-context.md` — NEW compiled Epic 3 planning context (workflow artifact).
- `_bmad-output/implementation-artifacts/spec-3-1-collecte-automatique-grille-bibliotheque.md` — this spec.

### Review findings breakdown

- Review pass 2026-10-04: 14 findings — 0 high, 2 medium, 10 low, 2 false, 0 maybe-false.
- Patches applied (7 low findings, 4 groups): AD-9 test-comment accuracy; loading-shell section label dropped (no empty labeled region); skeleton cell anatomy now echoes the card's 3-lines-then-media order; gallery grid class deduplicated into the exported `GALLERY_GRID_CLASS`; only-in-flight edge test added; dead `redirects` scaffolding removed. Patched-entry verdicts: 7 × low (0 high, 0 medium).
- Deferred (1 group, 2 findings, both medium): no route-level error boundary for a failing read — pre-existing app-wide pattern (no error.tsx exists for any route; Créer/keys share the exposure); recorded in frontmatter `deferred`.
- Rejected: BH2 (AC wording vs newest-50 bound — fix would edit this spec; boundary documented in Design Notes), BH11 (epic-context chip wording vs deferred card actions — doc edit, deferral already explicit), BH12 (p95 claim without measurement — spec edit; bound argued structurally).
- Refuted as false: BH1 (media vertical centering — the media area hugs the media, centered by construction; row-stretch card top-alignment is standard grid behavior), BH8 (ordering — deterministic global `createdAt` desc via `mergeActiveGenerationRows`).
- Follow-up review recommendation: **false** — no patched entry reached `high` and fewer than two `medium` entries were patched; no unverified patch risk can be named.

### Verification performed

- `npm run lint` — clean (exit 0), before and after review patches.
- `npm run typecheck` — clean (exit 0), before and after review patches.
- `npm run test` — 53 test files passed | 2 skipped, 564 tests passed | 10 skipped (after patches; includes the new/extended suites).
- `npm run test:arch` — 7 passed, no new port-registration caller exceptions.
- Matrix test audit: every I/O & Edge-Case Matrix row covered by a ran-and-passed test (terminal mix, in-flight, empty, loading; drifted-provider tolerance exercised implicitly by the unregistered-provider test rows).

### Residual risks

- The gallery reuses the newest-50 terminal bounded read: older terminal rows remain stored and spend-safe but do not render once the operator exceeds 50 terminal generations (documented boundary; no pagination anywhere in Epic 3 planning).
- The deferred error-boundary gap (see `deferred`): a persistence outage on this route renders the framework default error surface, like every other dynamic protected surface.
- The < 200 ms p95 envelope is argued structurally (bounded indexed read over `generations_user_created_at_idx`), not measured.
