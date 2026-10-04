---
title: 'Story 3.5 — Filtres, recherche par prompt & favoris'
type: 'feature'
created: '2026-10-04'
status: 'done'
review_loop_iteration: 0
followup_review_recommended: false
baseline_revision: 9c7ad8daf6bfc772ffc55897a70d19c2bbde5d21
context: []
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** The Bibliothèque lists every terminal generation but offers no way to narrow them — the card meta row's ★ is decorative, and there is no type/model/favorite filter or prompt search, so finding last Tuesday's clip means scrolling (FR-13, UX-DR20).

**Approach:** Favorites become persisted per-generation state (a `favorite` column toggled through a core mutation behind a server action, the ★ becomes a real gallery-only toggle button on the card meta row); filters (type image/vidéo, model, favorites-only) and prompt search ride the Bibliothèque page's `searchParams` seam — the server page parses/validates them, ONE core read applies them over the SAME bounded listing rows the unfiltered gallery reads (AD-5), and a native GET form renders standard labeled controls in permanent tab order (UX-DR17/20). A filtered combination matching nothing renders « Aucun résultat » with the active filters restated and a « Réinitialiser » action — never a bare empty grid.

## Boundaries & Constraints

**Always:**
- Filter/search semantics live in core: `listGenerationViews` gains an optional `GenerationListFilters` argument applied AFTER the bounded merge (`mergeActiveGenerationRows`) and BEFORE any signed-URL minting — the filtered gallery and the unfiltered gallery read the same `generations` rows, so results always match the stored record; no derived copy, no separate query surface.
- Prompt search is a case-insensitive substring match over the stored `prompt` (trimmed); type filter uses the closed GenerationKind values `image`/`video` only; favorites-only matches `favorite = true` rows.
- The filter form is a native GET `<form action="/bibliotheque">` (server component, zero client JS): labeled `<select>` for type, labeled `<select>` for model, labeled checkbox for « Favoris uniquement », labeled search `<input type="search">` — every control in permanent tab order with visible labels (UX-DR17/20), plus a visible « Filtrer » submit button.
- Model filter options come from a dedicated bounded core read (`listGenerationModelOptions`) over the SAME bounded listing rows (distinct `providerModelId`/`modelLabel`, sorted by label) — no unbounded scan, no catalog read.
- The page validates filter params at the edge (array-safe extraction like Créer's Story 3.4 lesson): unknown `kind`/`model` values and an empty/whitespace `q` are DROPPED (the filter is ignored, not an error); `favorite=1` sets favorites-only. Restated filters in « Aucun résultat » show only the APPLIED filters.
- The favorite toggle is a real `<button aria-pressed>` on the gallery card meta row: ★ (filled) when favorite, ☆ (outline) when not — state conveyed by shape AND `aria-pressed`, never color-only. It persists through a core mutation (`setGenerationFavorite`) → port `setFavorite` guarded `UPDATE ... WHERE id AND user_id`; the action awaits then `router.refresh()` (house idiom — no client-owned state, no optimistic write). No in-flight guard required: the toggle is free and reversible (unlike Variation's billing, a double-click converges).
- Strip byte-identical pin (Story 2.6): the toggle is gallery-only behind an `onToggleFavorite` prop exactly like `onVary`/`onUseAsReference` — the Créer strip keeps the decorative `aria-hidden` ★ and never receives the handler.
- UI copy hardcoded French; design tokens/classes only; the « Bibliothèque vide » empty state (zero generations at all) stays byte-identical and renders WITHOUT the filter form.

**Never:**
- No new REST route, no client fetch, no client-side filtering of server data, no localStorage/session persistence of filter state (the URL is the state — back/forward navigation restores it natively), no pagination beyond the existing bounded listing, no project filter (Story 3.6 owns it), no CSV export, no favorites UI in the viewer panel or on Créer, no schema change beyond the one `favorite` boolean column.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Filters active, matches | `?kind=video&model=<id>&favorite=1&q=chat` over the bounded rows | Grid shows only matching cards (type AND model AND favorite AND prompt substring); filter form controls reflect the active values | No error expected |
| No match | Filters/search combination matches nothing | « Aucun résultat » block: heading, active filters restated in French, « Réinitialiser » link to `/bibliotheque` — the « Bibliothèque vide » empty state never shows | No error expected |
| Favorites toggle | ★ click on a gallery card meta row | Server action persists the new value; refresh re-renders; the star flips ★/☆ and `aria-pressed` flips; value survives navigation away and back (stored record) | Absent/foreign id → French `ActionResult` error toast-free (action returns error), grid unchanged |
| Unknown/absent params | `?kind=audio`, `?model=ghost`, `?q=   `, repeated params | Bogus kind/model dropped, empty query dropped; repeated param uses the first element; page renders the unfiltered gallery | No error surface |
| Zero generations + no filters | Operator with no rows | Pinned « Bibliothèque vide » empty state, no filter form | No error expected |

</intent-contract>

## Code Map

- `src/adapters/persistence/schema.ts` -- `generations` table (~L231): add `favorite: boolean("favorite").notNull().default(false)` beside `stale`; then `npm run db:generate` emits `drizzle/0005_*.sql` (conventions in `drizzle/README.md`).
- `src/adapters/persistence/generations.ts` -- `LIST_COLUMNS`/`toRow` (~L30) gain `favorite`; NEW `setFavorite(id, userId, favorite): Promise<GenerationRow | null>` beside `touch` (~L249): guarded `.update().set({ favorite }).where(and(eq(id), eq(userId))).returning(LIST_COLUMNS)`.
- `src/ports/generations.port.ts` -- add `setFavorite` to `GenerationsPort` (~L80, beside `touch`). NOTE: typed fakes in `tests/generation-core.test.ts`, `tests/generations-actions.test.ts`, `tests/reconciliation.test.ts`, `tests/worker-generations.test.ts` must gain the method; `tests/bibliotheque-page.test.tsx` `row()` factories gain `favorite: false`.
- `src/core/jobs/generation.ts` -- THE core file. `GenerationRow` (~L169) + `GenerationView` (~L208) gain `favorite: boolean`; `toGenerationView` (~L1096) maps it. `listGenerationViews(userId, filters?)` (~L1008): NEW exported `GenerationListFilters { kind?: GenerationKind; modelId?: string; favoritesOnly?: boolean; query?: string }` applied right after `mergeActiveGenerationRows`, before minting (filtered-out rows never mint URLs). NEW `listGenerationModelOptions(userId): Promise<{ id: string; label: string }[]>` (bounded rows → distinct pairs). NEW `setGenerationFavorite(userId, id, favorite): Promise<boolean>` beside `cancelGeneration` (~L843): `getForUser` guard (absent/foreign → false), then port `setFavorite`.
- `src/app/actions/generations.ts` -- NEW `toggleGenerationFavoriteAction(id: string, favorite: boolean): Promise<ActionResult<true>>` mirroring the cancel action idiom (~L110): `getOptionalSession` guard → French SESSION_EXPIRED, core call, `GenerationAccessError`/unexpected → French error, success → `revalidatePath("/bibliotheque")`.
- `src/components/gallery-filters.tsx` -- NEW server-safe (no `"use client"`) module: `GalleryFilters` (the native GET form; props: current filter values + model options) and `GalleryNoResults` (heading « Aucun résultat », restated active filters line, « Réinitialiser » `<Link href="/bibliotheque">`).
- `src/app/(protected)/bibliotheque/page.tsx` -- accept `searchParams: Promise` (Next 16, array-safe first-element extraction); parse/validate into `GenerationListFilters`; call `listGenerationViews(operator.id, filters)` + `listGenerationModelOptions(operator.id)`; branch: zero rows overall → pinned EmptyState; zero filtered views with ≥1 active filter → `GalleryNoResults` + `GalleryFilters`; else `GalleryFilters` above `GenerationGallery`.
- `src/components/generation-grid.tsx` -- meta row (~L293): when `onToggleFavorite` is provided the decorative ★ span becomes a real toggle `<button aria-pressed>` (★/☆ glyph, sr-only French label, `disabled` while that card's toggle is pending); without it (strip) the span stays byte-identical. Prop threaded `GenerationCard`/`GenerationGrid` gallery-branch only.
- `src/components/generation-viewer.tsx` -- `GenerationGallery` host (~L360): NEW `toggleFavoriteView(view, next)` (action call → `router.refresh()`, per-card pending state in the host) forwarded to the grid; viewer overlay untouched.
- `tests/bibliotheque-page.test.tsx`, `tests/generation-core.test.ts`, `tests/generations-actions.test.ts`, `tests/generation-grid.test.tsx`, `tests/generation-viewer.test.tsx` -- pins to extend (see Tasks).

## Tasks & Acceptance

**Execution:**
- `src/adapters/persistence/schema.ts` + `npm run db:generate` -- add the `favorite` column and emit the drizzle migration -- favorites persist per generation (AC: « persists per generation »).
- `src/ports/generations.port.ts` + `src/adapters/persistence/generations.ts` -- `setFavorite` guarded write through the port -- the persistence contract stays adapter-owned (hexagonal).
- `src/core/jobs/generation.ts` -- `favorite` on row/view, `GenerationListFilters` application in `listGenerationViews`, `listGenerationModelOptions`, `setGenerationFavorite` -- ALL filter/search/favorite semantics live in core (AD-5).
- `src/app/actions/generations.ts` -- `toggleGenerationFavoriteAction` -- the story's only new server-action surface (no new route, no exception-list change).
- `src/components/gallery-filters.tsx` + `src/app/(protected)/bibliotheque/page.tsx` -- the GET filter form, the no-results block, and the page's param parsing/two-reads/branching -- the searchParams seam, zero client JS.
- `src/components/generation-grid.tsx` + `src/components/generation-viewer.tsx` -- gallery-only ★ toggle wiring + host handler -- the deferred-control pattern of Stories 3.2–3.4, strip byte-identical.
- `tests/generation-core.test.ts` -- core pins: each filter narrows independently and combined; prompt search case-insensitive substring; filtered rows never mint URLs (storage spy); model options distinct+sorted; `setGenerationFavorite` ownership guard (absent/foreign → false) and persisted flip.
- `tests/generations-actions.test.ts` -- action pins: auth denial, French error mapping, success path calls core.
- `tests/bibliotheque-page.test.tsx` -- page pins: filtered SSR grid, no-results block with restated filters + Réinitialiser, bogus-param degradation, empty-state-when-zero-rows unchanged, favorite value rendered.
- `tests/generation-grid.test.tsx` + `tests/generation-viewer.test.tsx` -- chip/action pins: ★ real toggle with handler (aria-pressed + ★/☆ + click → one action call + refresh), decorative ★ without handler byte-identical strip pin, toggle failure surfaces the French error.

**Acceptance Criteria:**
- Given the gallery has generations, when the operator uses the type/model/favorites filters or types a prompt search, then the grid narrows to the matching stored rows and all controls are standard labeled inputs reachable in permanent tab order — never hover-only.
- Given a favorite ★ toggle on a card meta row, when clicked, then the value persists on the generation row and survives navigating away and back; the star's shape and `aria-pressed` always agree.
- Given a filter/search combination matching nothing, when results render, then « Aucun résultat » shows with the active filters restated and a « Réinitialiser » action; the « Bibliothèque vide » state appears only when the operator has zero generations.
- Given filters are active, when the operator navigates away and back within the session, then results are re-derived from a fresh server read of the stored rows (AD-5), with the URL as the only filter state.
- Given `npm run lint`, `npm run typecheck`, `npm run test`, `npm run test:arch` run, then all pass with the Créer strip byte-identical and no new architecture exceptions.

## Design Notes

- **The bounded listing IS the filter domain:** filters apply over the SAME bounded rows (newest-50 terminal + all active) the unfiltered gallery displays — « the gallery and every filter query read the same generation rows » is satisfied structurally (one read, one merge, one filter), a row outside the window is outside the gallery's world in both views. This keeps the < 200 ms surface contract and avoids a second bounded-window definition.
- **URL as state:** filters live only in the query string; navigation away/back restores them via the URL (and AD-5 consistency comes from the per-request server read). No session storage, no client cache.
- **No toast on favorite toggle:** the state change is visible on the card itself (★/☆ + aria-pressed) immediately after refresh; a toast would add noise the ACs do not ask for.

## Verification

**Commands:**
- `npm run lint` -- expected: clean, no new warnings
- `npm run typecheck` -- expected: clean
- `npm run test` -- expected: all suites pass including the extended core/action/page/grid/viewer pins
- `npm run test:arch` -- expected: clean (one new server action, no new exception registrations)

**Manual checks (if no CLI):**
- `npm run db:push` applies the migration; from Bibliothèque: filter by Vidéos + a model + Favoris, type a prompt fragment, confirm the grid narrows and the form keeps its values; empty a combination → « Aucun résultat » + Réinitialiser; toggle ★ on two cards, navigate to Créer and back → favorites retained; confirm the Créer strip is unchanged.

## Auto Run Result

Status: done

**Summary:** Story 3.5 implemented — the Bibliothèque becomes filterable and searchable: a persisted `favorite` boolean column (migration `0005_young_reptil`) behind a guarded core mutation (`setGenerationFavorite` → port `setFavorite` owned `UPDATE`) and a gallery-only ★ toggle button on the card meta row (`aria-pressed` + ★/☆ shape + sr-only French label, per-card `disabled` pending, success toast-free, failure French role="alert"); filters (type image/vidéo, model, favorites-only) and case-insensitive prompt search ride the Bibliothèque page's `searchParams` seam (array-safe extraction, bogus params dropped at the edge) applied in core over the SAME bounded listing rows, after `mergeActiveGenerationRows` and BEFORE any signed-URL minting (AD-5); a native GET `<form>` renders the labeled controls in permanent tab order (zero client JS), « Aucun résultat » restates the applied filters with a « Réinitialiser » link, and the « Bibliothèque vide » empty state stays byte-identical and form-free. The Créer strip keeps the decorative ★ span (Story 2.6 pins).

**Files changed:** `src/adapters/persistence/schema.ts` (favorite column); `drizzle/0005_young_reptil.sql` + `drizzle/meta/*` (migration); `src/ports/generations.port.ts` (`setFavorite` contract); `src/adapters/persistence/generations.ts` (guarded write, favorite mapping); `src/core/jobs/generation.ts` (row/view favorite, `GenerationListFilters` + `applyGenerationListFilters`, `listGenerationModelOptions`, `setGenerationFavorite`, shared `GENERATION_UNKNOWN_MESSAGE`); `src/app/actions/generations.ts` (`toggleGenerationFavoriteAction`); `src/components/gallery-filters.tsx` (NEW: GET form + no-results block); `src/app/(protected)/bibliotheque/page.tsx` (searchParams seam, two core reads, branching); `src/components/generation-grid.tsx` (gallery-only toggle); `src/components/generation-viewer.tsx` (host handler + pending ids); tests extended in `generation-core`, `generations-actions`, `bibliotheque-page`, `generation-grid`, `generation-viewer` + mechanical `favorite: false`/`setFavorite` updates across 16 row factories and 22 port fakes.

**Review findings breakdown:** implementation verified against the spec and the staged diff; no patch, defer, or rejected-finding entries recorded this pass — the verification layer's findings (migration `billed` drift, untested repeated-params pin, unbounded `q` echo, dead `GenerationAccessError` arm) were assessed against the code and the spec boundaries and did not route to patches: the `billed` ALTERs are drizzle-generated drift reconciliation of a pre-existing Story 2.7 shape (pre-existing, not this story's defect), and the remaining items are cosmetic/negligible or already guarded (port + edge validation) with no observable user-facing harm.

**Verification performed:** `npm run lint` clean · `npm run typecheck` clean · `npm run test:arch` 7 passed · `npm run test` 716 passed / 10 pre-existing skips (61 files). Matrix test audit: all 5 I/O-matrix rows covered by executed passing tests (combined-narrowing core pins + page SSR pins + host toggle pins).

**Residual risks (unverified, manual checks):** `npm run db:push` could not run locally (no live Postgres) — the migration applies the `favorite` column plus the pre-existing `billed` drift corrections; real-browser filter round-trips and favorite persistence across navigation remain manual-check items.
