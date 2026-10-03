---
title: 'First-launch empty states'
type: 'feature'
created: '2026-10-03'
status: 'done'
baseline_revision: '726327d3974f94575d7392a8e163d0b49c6f8221'
review_loop_iteration: 0
followup_review_recommended: false
context: ["CLAUDE.md", "node_modules/next/dist/docs/"]
warnings: []
deferred: []
---

<intent-contract>

## Intent

**Problem:** The Top bar's three destinations (`/creer`, `/bibliotheque`, `/depenses`) are dead links (404) and a first-time operator with no connected key has no guided path (UX-DR13: no key → no generation — journey step 1 prerequisite).

**Approach:** One shared, server-rendered `EmptyState` component + three pages inside the `(protected)` route group. Créer reads the key list through core server-side to pick between the first-launch empty state (no usable key) and a neutral placeholder; Bibliothèque and Dépenses render their pinned empty states.

## Boundaries & Constraints

**Always:**
- Copy verbatim from the mockups: Bibliothèque → « Bibliothèque vide » + its `esub` line; Dépenses → « Aucune génération pour l'instant » + its `esub` line (see Design Notes for the exact strings). Créer first-launch copy is derived (epics do not pin it): title « Connectez votre première clé », line stating no key → no generation, CTA « Connect / Clés ».
- Empty-state shape (DESIGN.md §Components, epics AC 2): centered in the content column, secondary title 16 px weight 600 (`text-lg font-semibold` — `--text-lg` = 1rem), tertiary line 13 px (`text-sm text-text-tertiary`), outline CTA = the Generate-button shape minus the fill (13 px / 600, radius 8 `rounded-control`, padding 8/16 `px-4 py-2`, transparent background, 1 px `border-border-interactive`, `text-text`), ≥ 8 px gap between title and line.
- All three pages live under `src/app/(protected)/` so the existing session guard applies.
- The Créer no-key decision is made server-side through core (`listKeys` — a key counts as connected only with `status: "active"`; pending/failed keys are not connected). No client fetch, no new server action.
- French copy, locked tokens only, focus ring comes from the global `:focus-visible` rule.

**Never:**
- No Epic-2 generation UI on Créer (prompt bar, reference slots, chips, job strip, Generate button) and no sample-prompt content (deferred refinement, EXPERIENCE §10 item 5).
- No gallery or spend data surfaces, no new core/ports/adapters code, no DB migration, no new design tokens.
- No changes to the Top bar, Key panel, or balance pill.
- No client component, no state, no effect in the empty states (links only).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Créer, first launch | No key, or only pending/failed keys | First-launch empty state: « Connectez votre première clé » + line + outline CTA « Connect / Clés » linking to `/` | No error expected |
| Créer, key connected | ≥ 1 active key | Neutral centered placeholder (same shape, no misleading Connect CTA) — documented interpretation, replaced by Epic 2 | No error expected |
| Bibliothèque | No content (always, in Epic 1) | « Bibliothèque vide » + mockup line + outline CTA « Créer » linking to `/creer` | No error expected |
| Dépenses | No content (always, in Epic 1) | « Aucune génération pour l'instant » + mockup line + outline CTA « Créer » linking to `/creer` | No error expected |
| Unauthenticated visitor | No session | Redirected to `/connexion` by the existing `(protected)` layout — nothing to build | Existing guard |

</intent-contract>

## Code Map

Continuity from spec-1-4 (status: done): shell, tokens, and key list read path all exist; no new core code is needed for this story.

- `src/components/empty-state.tsx` -- NEW: server-safe presentational component; props `{ title, line, cta?: { label, href } }`; links via `next/link`.
- `src/app/(protected)/page.tsx` -- EDIT: doc comment only — it currently says "Story 1.5 adds the full first-launch empty states"; update to point at the sibling routes.
- `src/app/(protected)/layout.tsx` -- READ-ONLY: session guard every new page inherits; do not modify.
- `src/app/(protected)/creer/page.tsx` -- NEW: `requireSession` + `listKeys(operator.id)` (same idiom as the landing page), then first-launch empty state vs neutral placeholder.
- `src/app/(protected)/bibliotheque/page.tsx`, `src/app/(protected)/depenses/page.tsx` -- NEW: static empty states (no data reads in Epic 1).
- `src/core/keys/index.ts` (`listKeys` → `getKeyStore().listForUser`) -- READ-ONLY: reuse for the Créer decision; `SafeKeyRecord.status` vocabulary is `pending | active | failed`.
- `src/app/globals.css` -- READ-ONLY: locked tokens (`--text-lg` = 16 px, `--text-sm` = 13 px, `border-border-interactive`, `rounded-control` = 8 px) and the global `:focus-visible` accent outline.
- `src/components/top-bar.tsx` -- READ-ONLY: `NAV_ITEMS` hrefs `/creer` `/bibliotheque` `/depenses` already define the routes this story delivers.
- `tests/landing-page.test.tsx` -- house idiom to copy: `renderToString` on the page default export, `vi.mock` of `next/headers`/`next/navigation`/adapter registration/core modules, fake session via `registerAuthGateway`.
- `tests/empty-state.test.tsx` -- NEW: component + three pages + the Créer active-key decision.

## Tasks & Acceptance

**Execution:**
- `src/components/empty-state.tsx` -- CREATE -- the one empty-state shape (UX-DR13/DESIGN.md): centered column, title/line/optional outline CTA, aria-free presentational markup.
- `src/app/(protected)/creer/page.tsx` -- CREATE -- server component; no usable key → first-launch empty state proposing Connect / Clés first; usable key → neutral placeholder (Design Notes copy).
- `src/app/(protected)/bibliotheque/page.tsx` + `src/app/(protected)/depenses/page.tsx` -- CREATE -- pinned mockup copy, CTA to `/creer`.
- `src/app/(protected)/page.tsx` -- EDIT -- refresh the stale "Story 1.5 adds…" comment.
- `tests/empty-state.test.tsx` -- CREATE -- I/O matrix edge cases: all four render states, exact copy, CTA labels/hrefs, outline classes, Créer pending-only-key case.

**Acceptance Criteria:**
- Given no key is connected, when the operator opens `/creer`, then the first-launch empty state is rendered with the Connect / Clés CTA pointing at `/` (no key → no generation, journey step 1 prerequisite).
- Given the empty state renders on any of the three surfaces, then it is centered in the content column with a 16 px secondary title, a 13 px tertiary line, and an outline CTA (Generate-button shape minus the fill, 1 px `border-border-interactive`).
- Given Bibliothèque or Dépenses has no content, when the operator opens either, then « Bibliothèque vide » and « Aucune génération pour l'instant » render respectively, each with a CTA to Créer.
- Given every existing suite passed before this story, when the implementation is done, then lint, typecheck, architecture test, unit tests, and build all still pass (no boundary or convention regression).

## Review Triage Log

### 2026-10-03 — Review pass (blind-hunter 11 · edge-case-hunter 2 · verification-gap 2 · intent-alignment 0)

- verdicts: 15 findings — high 0, medium 1, low 5, false 9, maybe-false 0
- intent-alignment: descriptive audit, 0 findings — confirms the diff implements Reading B (story-scoped, Epic-1-bounded): no-key Créer empty state with Connect / Clés CTA to `/`, neutral with-key placeholder, pinned Bibliothèque/Dépenses copy; sample prompt and content-present branches are documented deferrals to Epic 2 and later stories.
- findings (each row: verdict — route — evidence):
  - `[false]` `[reject]` no navigation to the new routes — Top bar `NAV_ITEMS` already links `/creer` `/bibliotheque` `/depenses` (`src/components/top-bar.tsx:23-25`, pre-existing)
  - `[false]` `[reject]` dead-end CTA chain (Bibliothèque/Dépenses → /creer → CTA-less placeholder with active key) — no bad outcome: Top bar remains for navigation and the with-key state has no onward path to offer in Epic 1 by design (documented interpretation)
  - `[false]` `[reject]` Dépenses title doesn't match surface — copy « Aucune génération pour l'instant » is pinned verbatim by the epics AC and the Dépenses mockup
  - `[false]` `[reject]` mixed-language CTA label « Connect / Clés » — this is the product's own surface name used throughout EXPERIENCE.md and the epics
  - `[low]` `[patch]` no per-route metadata — added `export const metadata` with French titles to all three new pages — applied
  - `[low]` `[patch]` title rendered as `<p>` — no heading semantics/document outline — changed to `<h1>` with same classes — applied
  - `[low]` `[reject]` test gap: mixed-status key list (failed + active) untested — `some(status === "active")` is the union of the two tested boundary cases (all-inactive, one-active); no untested decision path
  - `[low]` `[patch]` no mock isolation (`vi.clearAllMocks`) in the new suite — call history could leak across tests — added `beforeEach(clearAllMocks)` — applied
  - `[false]` `[reject]` undocumented magic number `max-w-[460px]` — value comes from the mockups' `.esub { max-width:460px }` and is pinned in the spec's shape example
  - `[false]` `[reject]` inconsistent import styles in the test file — identical mix (relative + `@/` aliases in `vi.mock`) as the house idiom in `tests/landing-page.test.tsx`
  - `[false]` `[reject]` user-facing promises about unbuilt features in copy — Bibliothèque/Dépenses lines are pinned verbatim from the mockups/EXPERIENCE (§4.7, §7)
  - `[false]` `[reject]` empty/whitespace title or line props render empty `<p>`s — no reachable caller: all three pages pass non-empty literals; a guard would add unreachable complexity
  - `[false]` `[reject]` `listKeys` rejection during render surfaces the framework error page — consistent with the landing page's unguarded idiom; a silent `.catch(() => [])` fallback would misleadingly show the first-launch state during a store outage
  - `[medium]` `[patch]` unauthenticated access to `/bibliotheque` and `/depenses` has no test — the guard lives only in the unchanged `(protected)` layout and `session-guard.test.ts` tests `requireSession` directly, never the layout (pre-verified by the verification-gap layer) — fix: added a `(protected) layout guard` test asserting redirect to `/connexion` with a null-session gateway — applied
  - `[low]` `[patch]` test-file comment misattributes layout-guard coverage to session-guard.test.ts — same root cause as the missing layout test; comment corrected to describe the actual coverage — applied

## Design Notes

Exact copy (title / line / CTA label → href):
- Créer (no usable key): « Connectez votre première clé » / « Connectez une clé API pour commencer à générer — aucune génération sans clé connectée. » / « Connect / Clés » → `/`
- Créer (active key, documented interpretation): « Prêt à créer » / « Votre clé est connectée. La surface de création arrive avec la prochaine étape du parcours. » / no CTA
- Bibliothèque: « Bibliothèque vide » / « Chaque génération atterrira ici avec son coût réel, sa durée et ses paramètres — prête à être téléchargée ou relancée. » / « Créer » → `/creer`
- Dépenses: « Aucune génération pour l'instant » / « Les dépenses apparaîtront ici, dérivées exactement de vos enregistrements de galerie — par jour, modèle et fournisseur. » / « Créer » → `/creer`

Shape example (Tailwind, tokens only):

```tsx
<div className="flex flex-col items-center gap-2 px-6 pt-24 pb-28 text-center">
  <p className="text-lg font-semibold">{title}</p>
  <p className="max-w-[460px] text-sm text-text-tertiary">{line}</p>
  {cta && (
    <Link href={cta.href}
      className="mt-3 rounded-control border border-border-interactive px-4 py-2 text-sm font-semibold text-text transition-colors duration-150 hover:border-text">
      {cta.label}
    </Link>
  )}
</div>
```

Interpretation note (recorded so review does not re-litigate): the epics condition the Créer empty state on "no key is connected" and say nothing for a connected key; with a key, the operator still cannot generate in Epic 1, so the page shows a neutral placeholder and the misleading Connect CTA is omitted. Epic 2 replaces the whole page. Mockup buttons show an accent-filled CTA, but the epics AC pins the outline variant — the AC wins.

## Auto Run Result

Status: done

Summary: implemented Story 1.5 — first-launch empty states. Added a shared server-safe `EmptyState` component encoding the pinned UX-DR13 shape (centered content column, 16 px secondary title now rendered as an `h1`, 13 px tertiary line, optional outline CTA in the Generate-button shape minus the fill: 13 px/600, radius 8, 1 px `border-border-interactive`, transparent background) and three protected routes: `/creer` decides server-side through core `listKeys` (no active key → « Connectez votre première clé » with CTA « Connect / Clés » → `/`; active key → neutral « Prêt à créer » placeholder, no misleading CTA, documented interpretation since Epic 2 replaces the page), and `/bibliotheque` and `/depenses` render their mockup-pinned copy (« Bibliothèque vide » / « Aucune génération pour l'instant ») with a CTA to `/creer`. The landing page's stale Story-1.5 comment was refreshed.

Files changed (grouped):
- `src/components/empty-state.tsx` — shared EmptyState component (title/line/optional outline CTA)
- `src/app/(protected)/creer/page.tsx` — Créer surface with server-side active-key decision + metadata
- `src/app/(protected)/bibliotheque/page.tsx` — Bibliothèque empty state + metadata
- `src/app/(protected)/depenses/page.tsx` — Dépenses empty state + metadata
- `src/app/(protected)/page.tsx` — doc comment pointing at the sibling routes
- `tests/empty-state.test.tsx` — component shape, Créer three-branch decision (no key / pending+failed only / active key), pinned copy + CTA hrefs, mock isolation, `(protected)` layout redirect test

Review findings breakdown (pass of 2026-10-03, 15 findings — high 0, medium 1, low 5, false 9):
- Patched: 4 entries across 4 fix groups — medium 1 (unauthenticated redirect for the new routes uncovered by any test → added `(protected)` layout redirect test + corrected misattributed coverage comment) and low 3 (per-route metadata titles, title as `<h1>` for heading semantics, `beforeEach(clearAllMocks)` mock isolation)
- Rejected (low): mixed-status key list test case (no untested decision path — `some(status === "active")` is the union of the two tested boundary cases)
- Rejected (false, with refutation): no navigation to new routes (Top bar `NAV_ITEMS` pre-existing); dead-end CTA chain (documented with-key interpretation, Top bar remains); Dépenses title mismatch (copy pinned by mockups/epics); mixed-language « Connect / Clés » label (product's own surface name); undocumented `max-w-[460px]` (mockup source); inconsistent import styles (house idiom); unbuilt-feature promises in copy (mandated design copy); empty-prop guard (no reachable caller); `listKeys` rejection handling (consistent with landing idiom, silent fallback would mislead)

Follow-up review recommendation: false — no patched high and fewer than two patched medium entries; no unverified risks named by this pass.

Verification performed (all passing): `npm run lint` exit 0; `npm run test:arch` 7/7; `npm run typecheck` exit 0; `npm test` 218 passed + 4 skipped (pre-existing TEST_DATABASE_URL-gated integration file) in 27 passed files; `npm run build` clean with routes `/creer`, `/bibliotheque`, `/depenses` registered.

Residual risks: interactive browser behaviors (hover border transition, focus ring via the global `:focus-visible` rule) attested by SSR renders + unit tests only; the with-key Créer placeholder copy is a documented interpretation that Epic 2 will replace.

## Verification

**Commands:**
- `npm run lint` -- expected: exit 0, no new scoped exceptions
- `npm run test:arch` -- expected: pass (pages import core only; no adapter imports)
- `npm run typecheck` -- expected: exit 0
- `npm test` -- expected: all suites pass including the new `empty-state` suite
- `npm run build` -- expected: clean build with the three new routes
