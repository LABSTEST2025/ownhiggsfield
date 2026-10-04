---
title: 'Story 3.6 — Projets : dossiers à un niveau'
type: 'feature'
created: '2026-10-04'
status: 'done'
review_loop_iteration: 0
followup_review_recommended: false
baseline_revision: 35e30cc16db3406220a05842a97ea13007a7b107
context: []
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** The Bibliothèque lists every terminal generation but offers no way to organize them — each TikTok series is a flat scroll of cards (FR-13: one-level projects, no hierarchy, no sharing in v1).

**Approach:** Projects become operator-owned named rows (`projects` table); a generation belongs to AT MOST one project through a nullable `generations.project_id` FK. Project create/rename/delete/assign are guarded core mutations behind server actions in the existing generations actions file (zero new boundary exceptions); the project filter rides the SAME `searchParams` seam as the Story 3.5 filters over the SAME bounded listing rows (AD-5); assignment happens from the card meta row or the viewer record panel through a compact select (deferred-control pattern: strip byte-identical); the manager (create + inline rename per UX-DR14 + two-step delete) renders above the filter form.

## Boundaries & Constraints

**Always:**
- Deleting a project DETACHES its generations (`ON DELETE SET NULL` FK) — the generations themselves are never deleted; spend totals stay exact (AD-5).
- A generation belongs to at most one project (single nullable column; assigning a new project REPLACES the old one).
- Projects are one level deep, named folders only — no nesting, no sharing, no permissions (v1 scope).
- Every mutation is session-guarded and ownership-checked in the WHERE (absent/foreign id matches nothing — existence never leaked).
- Unassigned generations remain visible in the unfiltered view; the project filter narrows the SAME bounded rows the unfiltered gallery reads (AD-5) and filtered-out rows never mint URLs.
- Product copy is French; the strip (Créer) rendering stays byte-identical (Story 2.6 pins); the pinned « Bibliothèque vide » empty state stays byte-identical and form-free.

**Never:**
- No project hierarchy (no parent column), no per-project spend view, no drag-drop assignment, no nested folders.
- No toast on successful assignment/rename/create (the refreshed select/row IS the confirmation — Story 3.5 idiom); failures surface French messages (role="alert").
- No client-owned filter state beyond the URL; no second source of truth for project membership.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Create project | Non-empty name ≤ 64 chars | Row persisted (name trimmed), appears in manager + filter select | No error expected |
| Create project — empty/whitespace name | `"   "` | No row | French ProjectValidationError (« Donnez un nom au projet… ») |
| Create project — too long | 65 chars | No row | French ProjectValidationError (64 max) |
| Rename project | New name, owned id | Updated name (trimmed, validated same rules) | Absent/foreign id → ProjectAccessError, French « Projet introuvable. » |
| Delete project | Owned id | Project row deleted; FK detaches member generations (project_id → NULL) | Absent/foreign id → false → « Projet introuvable. » |
| Assign generation | Owned generation + owned project id | `project_id` set (replaces any previous project) | Unknown generation → « Génération introuvable. »; unknown/foreign project → « Projet introuvable. » |
| Assign null | `projectId: null` | Generation detached from its project | Same guards |
| Project filter | `?project=<owned id>` | Grid narrows to that project's generations | Bogus/project-foreign id DROPPED at the edge (no filter), never an error |
| Unfiltered view | No `project` param | ALL generations visible, assigned and unassigned | No error expected |

</intent-contract>

## Code Map

- `src/adapters/persistence/schema.ts` -- add the `projects` table (id text PK, userId cascade FK, `name`, createdAt/updatedAt, `projects_user_id_idx`) + `generations.projectId: text("project_id").references(() => projects.id, { onDelete: "set null" })` nullable (THE detach mechanism); then `npm run db:generate` emits `drizzle/0006_*.sql` (conventions in `drizzle/README.md`).
- `src/ports/projects.port.ts` -- NEW `ProjectsPort`: `create(userId, name)`, `list(userId)` (name-asc), `get(id, userId)`, `rename(id, userId, name)` guarded UPDATE, `remove(id, userId)` guarded DELETE → boolean. `ProjectRecord { id, userId, name, createdAt }`.
- `src/adapters/persistence/projects.ts` -- NEW `createDrizzleProjects` (scripted-mock-db testable, `tests/catalog-store.test.ts` idiom); registered in `src/adapters/persistence/register.ts` via NEW `src/core/projects/registry.ts` (`registerProjects`/`getProjects` — `globalThis` idiom of `src/core/jobs/registry.ts`).
- `src/core/projects/service.ts` + `index.ts` -- NEW core module mirroring `src/core/keys/`: `validateProjectName` (trim, non-empty, `PROJECT_NAME_MAX_LENGTH = 64` — `validateKeyLabel` idiom), `ProjectValidationError` / `ProjectAccessError`, `createProject`, `renameProject`, `deleteProject`, `listProjects`; id minted with core `uuidv7` (`src/core/shared/uuid.ts`). French constants: `PROJECT_EMPTY_NAME_MESSAGE`, `PROJECT_NAME_TOO_LONG_MESSAGE`, `PROJECT_UNKNOWN_MESSAGE = "Projet introuvable."`.
- `src/ports/generations.port.ts` -- `GenerationsPort` gains `setProject(id, userId, projectId: string | null): Promise<GenerationRow | null>` (guarded write — `setFavorite` twin, ~L80). NOTE: every typed port fake in tests must gain it (Story 3.5 precedent: 22 fakes).
- `src/adapters/persistence/generations.ts` -- `toRow`/`LIST_COLUMNS` gain `projectId`; NEW `setProject` beside `setFavorite` (~L249).
- `src/core/jobs/generation.ts` -- `GenerationRow` (~L169), `GenerationView` (~L210), `GenerationDetailView` (~L260) gain `projectId: string | null`; `toGenerationView` (~L1180) and `getGenerationDetailView` (~L1215) map it; `GenerationListFilters` (~L1059) + `applyGenerationListFilters` (~L1074) gain `projectId?: string`; NEW `setGenerationProject(userId, generationId, projectId): Promise<"assigned" | "generation_unknown" | "project_unknown">` beside `setGenerationFavorite` (~L1013) — generation guard first (`getForUser`), then project guard (`getProjects().get(id, userId)`) when assigning a non-null id.
- `src/app/actions/generations.ts` -- FOUR new thin actions beside `toggleGenerationFavoriteAction` (~L155): `createProjectAction(name)`, `renameProjectAction(projectId, name)`, `deleteProjectAction(projectId)`, `assignGenerationProjectAction(generationId, projectId | null)` — same idiom: `getOptionalSession` guard → French SESSION_EXPIRED, core call, error mapping (`ProjectValidationError`/`ProjectAccessError`/`GenerationAccessError` verbatim, else UNEXPECTED_FAILURE), success → `revalidatePath("/bibliotheque")`. Keeping them in THIS file adds no new eslint/architecture exception (`actions/generations.ts` is already a scoped caller exception).
- `src/components/projects-manager.tsx` -- NEW client component: « Projets » heading, a create form (labeled input + « Créer » button), rows = name + inline rename (the `key-panel.tsx` UX-DR14 idiom ~L374: per-row form, pending `disabled`) + two-step « Supprimer » → « Confirmer » inline button. Actions → server actions → `router.refresh()`.
- `src/components/gallery-filters.tsx` -- `GalleryFilterValues` gains `projectId: string | null`; `GalleryFilters` gains a `projects` prop + a native « Projet » select (option « Sans projet » = `""`); `GalleryNoResults` restates `projet : <name>`.
- `src/app/(protected)/bibliotheque/page.tsx` -- parse the `project` param (array-safe `first` idiom), validate against the `listProjects(operator.id)` ids; the manager renders ONLY in the branches where the library has rows (the pinned empty-library branch stays untouched); passes `projects` down to the manager + filters + gallery host.
- `src/components/generation-grid.tsx` -- `GenerationCard`/`GenerationGrid` gain gallery-only `onAssignProject(view, projectId)`, `projects`, `assignmentPendingIds` (deferred-control pattern of `onToggleFavorite`): when provided, the meta row renders a compact `<select aria-label="Projet">` (option « Sans projet » + projects, `disabled` while that card's assignment is pending); without them NOTHING renders — strip byte-identical.
- `src/components/generation-viewer.tsx` -- `GenerationGallery` gains a `projects` prop; host owns `assignProjectView` (action call → `router.refresh()`, per-view pending Set — `toggleFavoriteView` idiom ~L478, toast-free success, French failure toast) forwarded to grid AND `ViewerOverlay` (record panel gains the same labeled select fed by `detail.projectId`).
- `tests/` -- NEW `tests/projects-service.test.ts`, `tests/projects-store.test.ts` (scripted mock db, `tests/catalog-store.test.ts` idiom), `tests/projects-manager.test.tsx`; extend `generation-core`, `generations-actions`, `bibliotheque-page`, `generation-grid`, `generation-viewer` (see Tasks); mechanical `projectId: null` + `setProject` updates across row factories and port fakes.

## Tasks & Acceptance

**Execution:**
- `src/adapters/persistence/schema.ts` + `npm run db:generate` -- `projects` table + nullable `generations.project_id` FK (SET NULL) -- the one-level project domain + the structural detach.
- `src/ports/projects.port.ts` + `src/adapters/persistence/projects.ts` + `src/adapters/persistence/register.ts` + `src/core/projects/` -- the ProjectsPort contract, its Drizzle adapter, the registry, and the core service (validation, French errors, guarded CRUD) -- hexagonal: semantics in core, SQL in the adapter.
- `src/ports/generations.port.ts` + `src/adapters/persistence/generations.ts` -- `setProject` guarded write + `projectId` mapping -- assignment is a generations-row mutation (adapter-owned guard).
- `src/core/jobs/generation.ts` -- `projectId` on row/view/detail, `GenerationListFilters.projectId`, `setGenerationProject` -- ALL project-filter/assignment semantics live in core (AD-5).
- `src/app/actions/generations.ts` -- the four project actions -- the story's only new server-action surface, zero new boundary exceptions.
- `src/components/projects-manager.tsx` + `src/components/gallery-filters.tsx` + `src/app/(protected)/bibliotheque/page.tsx` -- the manager (create/rename/delete), the « Projet » filter select, the page's param parsing/third read/branching -- the searchParams seam and the operator's project controls.
- `src/components/generation-grid.tsx` + `src/components/generation-viewer.tsx` -- gallery-only assignment select (card meta row + viewer record panel) + host handler -- the deferred-control pattern; strip byte-identical.
- `tests/projects-service.test.ts` -- core pins: name validation (empty/too-long/trim), create/rename/delete/list guards (absent/foreign → null/false), `setGenerationProject` result arms (generation_unknown, project_unknown, assigned; move replaces; null detaches).
- `tests/projects-store.test.ts` -- adapter pins over the scripted mock db: guarded WHERE (id + userId) on rename/remove, INSERT shape, name-asc listing; schema pin: `generations.projectId` references `projects` with `onDelete: "set null"`.
- `tests/generations-actions.test.ts` -- action pins: auth denial, French error mapping per error class, success path calls core + revalidates /bibliotheque.
- `tests/bibliotheque-page.test.tsx` -- page pins: `project` param validated (bogus dropped), project select in the filter form with owned options, no-results restates the project, manager rendered with rows / absent on the empty-library branch.
- `tests/generation-grid.test.tsx` + `tests/generation-viewer.test.tsx` -- chip/control pins: card select renders with handler (value = view.projectId, pending `disabled`, change → one action call + refresh), NOTHING renders without handlers (strip byte-identical pin), viewer record panel select present and wired; failure surfaces the French error toast.
- `tests/projects-manager.test.tsx` -- create/rename/delete flows call their actions and refresh; inline rename matches the key-panel pattern; two-step delete confirm.

**Acceptance Criteria:**
- Given the operator opens Bibliothèque, when they create a project, then a named one-level folder is created (no nesting, no sharing, no permissions) and it appears in the manager and the filter select.
- Given generations exist, when the operator assigns or moves one from the card or the viewer, then it belongs to at most one project and the change persists across navigation.
- Given projects exist, when the gallery renders, then the operator can filter by project and see that project's generations; unassigned generations remain visible in the unfiltered view.
- Given a project is renamed inline, when the operator saves, then the new name persists and appears everywhere the project is rendered.
- Given a project is deleted, when the operation lands, then its generations are detached (project_id NULL) and NEVER deleted; their full records stay in the gallery.
- Given `npm run lint`, `npm run typecheck`, `npm run test`, `npm run test:arch` run, then all pass with the Créer strip byte-identical and no NEW architecture exceptions beyond the mirrored existing ones.

## Spec Change Log

<!-- Append-only. Empty until the first bad_spec loopback. -->

## Review Triage Log

### 2026-10-04 — Review pass

- verdicts: 28 findings — high 0, medium 1, low 20, false 6, maybe-false 0
- findings:
  - `[medium]` `[patch]` Stale viewer record-panel select after a SUCCESSFUL assignment (blind-hunter) — verified: the overlay fetch effect deps are `[view.id]` only (generation-viewer.tsx:177-193), so `router.refresh()` re-derives the grid but never refetches `detail`; after assigning from the record panel the select keeps the old membership until the viewer is closed and reopened — everyday-visible on the story's primary flow. Grouped with the failure-path desync below (same root cause: the select/detail lifecycle never re-syncs from the authoritative row when the action settles). Fix applied: the host bumps a detail-refresh nonce passed to `ViewerOverlay` (fetch effect refetches on successful assignment), and the failure branch now also calls `router.refresh()` so both selects re-mount from the persisted row.
  - `[low]` `[patch]` Failed assignment leaves the select showing a value that was never persisted (blind-hunter; edge-case-hunter same root) — verified: uncontrolled `defaultValue` selects with no reset on the failure branch — grouped into the same patch as the stale-panel finding (failure branch refresh). Fix applied as above.
  - `[low]` `[reject]` FK race (project deleted between the project guard and the port write) surfaces a raw violation as the generic failure line (edge-case-hunter; verification-gap same root) — verified real but rare and self-healing: the write is rejected, the row is untouched, and one retry re-runs the project guard which now correctly resolves « Projet introuvable. »; the fix would couple the adapter/core to pg error-code inspection (added complexity for a rare race) — not worth fixing.
  - `[low]` `[reject]` No uniqueness constraint on duplicate project names (blind-hunter) — verified: duplicates are possible, but nothing in the intent or the epic forbids them, all ids stay distinct and behavior remains correct; a unique index + duplicate error handling adds a constraint the intent never asked for — rejected.
  - `[low]` `[reject]` Duplicated option type (`GalleryProjectOption` vs `GenerationProjectOption`) (blind-hunter) — verified: structurally identical `{id, name}` pairs; TS structural typing keeps them mutually compatible, per-component prop types are the house precedent, no caller can diverge silently — developer-only naming preference, not worth a refactor.
  - `[low]` `[patch]` Port doc says « core minted the UUIDv7 id » while the adapter mints it (blind-hunter) — verified: `createDrizzleProjects.create` calls `uuidv7()` (core's shared implementation); the port comment names the wrong layer and would mislead a second implementation. Fix applied: comment corrected to « the adapter mints the core-shared UUIDv7 ».
  - `[low]` `[reject]` `listProjects` runs on the empty-library branch where its result is unused (blind-hunter) — verified: one small bounded query on a rare path (zero generations); avoiding it adds a conditional restructure of the page's read ordering — micro-optimization, not worth the complexity.
  - `[false]` Assignment allowed on non-terminal (queued/running) generations unspecified (blind-hunter) — verified: `setProject` writes ONLY `{ projectId }` (no status guard, no `updatedAt` bump, no transition) — the write is orthogonal to the job lifecycle and safe on any row; the epic places no status restriction on assignment; no bad outcome occurs.
  - `[low]` `[reject]` Dead catch arms in `assignGenerationProjectAction` (blind-hunter; verification-gap same root) — verified: `setGenerationProject` returns the closed union and never throws those classes; two unreachable catch lines — the exact shape Story 3.5's review already assessed as cosmetic and deliberately kept for catch-idiom consistency across the actions file; not worth diverging the idiom.
  - `[low]` `[patch]` Armed two-step delete hidden but not cleared by the rename form (blind-hunter) — verified: `startRename` leaves `confirmDeleteId` armed; a cancelled rename re-reveals a forgotten confirmation. Fix applied: `startRename` clears the armed delete.
  - `[low]` `[patch]` Missing pin for the multi-value `?project=a&project=b` param (blind-hunter) — verified: the array-safe `first()` extraction is unpinned for this param (Story 3.5 noted the same class of gap). Fix applied: one page-test pin asserting the first value wins.
  - `[low]` `[patch]` Missing pin for the lost-race arm (`setProject` → null → `generation_unknown`) (blind-hunter) — verified: the documented arm is never exercised (every fake returns a row). Fix applied: one core pin with a null-returning fake.
  - `[low]` `[reject]` FK added without a NOT VALID/VALIDATE two-step for large tables (blind-hunter) — verified: v1 is a single-operator product where `generations` is at most thousands of rows and `db:push` runs at deploy; the one-shot FK is the house migration convention (0001–0006) — no evidence of a scale the two-step would address.
  - `[false]` Submitting « Sans projet » leaves `?project=` in the URL (blind-hunter) — verified: every select of the Story 3.5 native GET form submits its empty value the same way (`kind=`, `model=`, `q=`); the page's edge validation treats empty as no filter and the filtered/unfiltered semantics stay identical (the empty param IS the unfiltered gallery) — consistent pre-existing house trait, not a defect.
  - `[low]` `[patch]` Rename of A in flight while B's rename form opened closes B's form when A resolves (edge-case-hunter) — verified: single shared `renamingId`/`renamePending` state; A's `.then` clears B's form. Fix applied: `startRename` is guarded while a rename is pending.
  - `[low]` `[patch]` Inert one-option « Sans projet » select rendered on every card when the operator owns zero projects (edge-case-hunter) — verified: the meta-row select renders on `projects !== undefined` with no length check. Fix applied: render condition requires `projects.length > 0`.
  - `[low]` `[patch]` Empty « Projet » section in the record panel with zero projects (edge-case-hunter) — verified: same condition as above, same fix — grouped (same root cause: no length guard on the assignment select's render conditions).
  - `[low]` `[patch]` Text typed into the create input while the create action is in flight is silently discarded on success (edge-case-hunter) — verified: the input stays enabled while `creating`; success calls `setName("")`. Fix applied: the create input renders `disabled` while the action is pending.
  - `[patch]` (pre-verified, verification-gap) `GenerationDetailView.projectId` core mapping has no observing test — a record panel fed the wrong project would ship green; traced: `tests/generation-detail.test.ts` never asserts `detail.projectId`, the route test's `toMatchObject` omits it, the viewer test's fetch mock bypasses the core mapping. Fix applied: `projectId` assertion in the real-core detail test + the field in the route's `toMatchObject`.
  - `[patch]` (pre-verified, verification-gap) The page's wiring of `projects` into the gallery is unpinned — removing `projects={projects}` from `<GenerationGallery>` would silently drop the card assignment surface with all tests green. Fix applied: one `aria-label="Projet"` assertion in the rows-present page test.
  - `[low]` `[reject]` Migration file missing a trailing newline (verification-gap) — verified: drizzle-kit generates the file; hand-editing generated SQL risks drift with the next `db:generate` — cosmetic, not worth it.
  - `[false]` « Grouped » reading (R1b literal grouping sections) vs implemented filter-narrowing (intent-alignment) — verified: the epic anchors projects to FR-13/UX-DR20 where UX §5.4 lists projects among the FILTER dimensions (« Filters image/vidéo/modèle, prompt search, favorites, one-level projects »); the narrowing reading is the one the planning context selects, and the spec documents it — no divergence to act on.
  - `[false]` Bounded-window reading (R2b) of « the project's generations » (intent-alignment) — verified: AD-5 (« the gallery and every filter query read the same generation rows ») plus the Story 3.5 filter-domain design note select the bounded-window reading; the spec documents the trade-off — no divergence to act on.
  - `[false]` Manager surface restricted to has-rows branches (R3b) (intent-alignment) — verified: the epic is silent on the empty-library case; the AC's scenario presumes generations to organize, the pinned « Bibliothèque vide » state is form-free by Story 3.5's pin, and the planning decision is documented in the spec's Design Notes — no divergence to act on.
  - `[false]` Detach pinned structurally (FK/migration) rather than behaviorally (intent-alignment) — verified: no test environment in the repo can enforce the FK (scripted mock db, DB-gated integration suites are the pre-existing skips); the schema pin + generated-SQL pin are the strongest available authority and Postgres makes the outcome certain — no actionable gap.

## Design Notes

- **Detach is structural:** the FK `ON DELETE SET NULL` makes « deleting a project detaches its generations » a database invariant, not application code — the guarded DELETE removes the project row and Postgres nulls the memberships. The adapter test pins the query shape; the schema pin pins the FK clause.
- **Filter domain = the bounded listing (Story 3.5 continuity):** the project filter applies AFTER `mergeActiveGenerationRows` and BEFORE URL minting over the SAME rows — a project whose generations fell outside the newest-50 window shows an empty/narrower grid, the same accepted Story 3.5 trade-off (the gallery IS the bounded window; < 200 ms surface contract).
- **Toast-free success everywhere** (Story 3.5 idiom): the refreshed select value, manager row, or the card's disappearance under an active project filter IS the feedback; failures are French `role="alert"` toasts through the existing viewport.
- **Manager only when the library has rows:** the pinned « Bibliothèque vide » empty state stays byte-identical and form-free; creating a project before any generation exists is a corner case the empty-state CTA (Créer) precedes anyway.
- **`"assigned" | "generation_unknown" | "project_unknown"` result union** mirrors the boolean-guard idiom but distinguishes the two French messages the two guards produce — no new error class needed in the actions layer.

## Verification

**Commands:**
- `npm run db:generate` -- expected: `drizzle/0006_*.sql` with the projects table + the guarded nullable FK (SET NULL), no drift beyond this story's columns.
- `npm run lint` -- expected: clean, no new warnings.
- `npm run typecheck` -- expected: clean.
- `npm run test` -- expected: all suites pass including the new/extended projects, core, actions, page, grid, viewer, manager pins.
- `npm run test:arch` -- expected: clean (no new exception registrations; `actions/generations.ts` already allowlisted).

**Manual checks (if no CLI):**
- `npm run db:push` applies the migration; from Bibliothèque: create « Série TikTok printemps », assign two cards from the card select and one from the viewer, filter by the project (grid narrows), move a card to another project, rename inline, delete the project and confirm the generations are back to « Sans projet » with their records intact; confirm the Créer strip and the empty-library state are unchanged.

## Auto Run Result

Status: done

**Summary:** Story 3.6 implemented — one-level projects for the Bibliothèque: a new operator-owned `projects` table (UUIDv7, user_id cascade, name-asc listing) behind a new `ProjectsPort` + Drizzle adapter + core module (`src/core/projects`, the `core/keys` idiom: validation, French errors, guarded CRUD); generations gain a nullable `generations.project_id` FK (ON DELETE SET NULL — deleting a project structurally detaches its generations, AD-5), a guarded `setProject` port write (the `setFavorite` twin), and `projectId` on `GenerationRow`/`GenerationView`/`GenerationDetailView`. The project filter rides the Bibliothèque page's `searchParams` seam over the SAME bounded listing rows (AD-5, bogus/foreign ids dropped at the edge); assignment happens from the card meta row or the viewer record panel through a compact native select (move = choose another project, « Sans projet » = detach), via `setGenerationProject`'s `"assigned" | "generation_unknown" | "project_unknown"` result union mapped to distinct French messages by four thin server actions in the already-scoped `actions/generations.ts` (zero new boundary exceptions). The manager (create + inline rename per UX-DR14 + two-step delete) renders above the filter form where the library has rows; the pinned « Bibliothèque vide » state and the Créer strip stay byte-identical.

**Files changed:** `src/adapters/persistence/schema.ts` (projects table + nullable projectId FK); `drizzle/0006_whole_bishop.sql` + `drizzle/meta/*` (migration); `src/ports/projects.port.ts` (NEW: ProjectsPort + ProjectRecord); `src/adapters/persistence/projects.ts` (NEW: guarded Drizzle CRUD); `src/core/projects/` (NEW: service, registry, index); `src/ports/generations.port.ts` (setProject contract); `src/adapters/persistence/generations.ts` (setProject + projectId mapping); `src/adapters/persistence/register.ts` (registers the projects port); `src/core/jobs/generation.ts` (projectId on row/view/detail, `GenerationListFilters.projectId`, `setGenerationProject`); `src/app/actions/generations.ts` (createProject/renameProject/deleteProject/assignGenerationProject actions); `src/components/projects-manager.tsx` (NEW: manager); `src/components/gallery-filters.tsx` (project select + restatement); `src/app/(protected)/bibliotheque/page.tsx` (project param, manager, wiring); `src/components/generation-grid.tsx` + `src/components/generation-viewer.tsx` (gallery-only assignment selects + host handler with detail-refresh nonce and failure resync); tests: NEW `projects-service`, `projects-store`, `projects-manager`; extended `generation-core`, `generations-actions`, `bibliotheque-page`, `generation-grid`, `generation-viewer`, `generation-detail`, `generations-detail-route` + mechanical `projectId: null`/`setProject` updates across row factories and port fakes.

**Review findings breakdown:** four review layers (blind hunter, edge-case hunter, verification-gap, intent-alignment) reported 28 findings — high 0, medium 1, low 20, false 6, maybe-false 0. Five patch groups applied: (P1, medium) assignment-select resync — the overlay's dossier read now refetches after a successful assignment (detail-refresh nonce) and the failure branch refreshes so both uncontrolled selects re-mount from the persisted row (one pre-existing viewer pin updated to the corrected behavior); (P2) manager state interplay — `startRename` clears an armed delete and is guarded while a rename is pending, the create input is disabled in flight; (P3) zero-projects inert controls — card select and record-panel section require `projects.length > 0`; (P4) port doc correction (the adapter, not "core", mints the UUIDv7); (P5) test pins — `GenerationDetailView.projectId` observed in the real-core detail test + route `toMatchObject`, the page's `projects` pass-through pinned (`aria-label="Projet"`), repeated `?project=a&project=b` first-value pin, lost-race `generation_unknown` pin. Deferred: none. Rejected lows (8): FK-race generic message (rare, self-healing on retry, fix would couple pg error codes), duplicate project names allowed (no intent constraint), duplicated option types (structural typing keeps them compatible), unused `listProjects` on the empty-library branch (micro-optimization), dead catch arms (Story 3.5 idiom precedent), large-table NOT VALID strategy (v1 scale, house migration convention), migration trailing newline (generated file, hand-editing risks drift). Rejected falses (6): assignment on non-terminal rows (verified safe — `setProject` writes only `projectId`), empty `?project=` in the URL (consistent pre-existing trait of the 3.5 GET form), and the four intent-alignment divergences (narrowing reading of « grouped », bounded-window filter domain, manager surface, structural detach pin — each selected by planning context and documented in the spec).

**Follow-up review recommendation:** false — 1 medium entry patched (below the high-or-2-medium threshold), 0 high; no unverified risk can be named.

**Verification performed:** `npm run db:generate` — no drift (0006 migration matches the schema; SET NULL FK verified in the SQL) · `npm run lint` clean · `npm run typecheck` clean · `npm run test:arch` 7 passed · `npm run test` 776 passed / 10 pre-existing skips (62 files; the 2 skipped files are the TEST_DATABASE_URL-gated integration suites) · Matrix test audit: all 9 I/O-matrix rows covered by executed passing tests.

**Residual risks (unverified, manual checks):** `npm run db:push` could not run locally (no live Postgres) — the migration creates the `projects` table and adds the `projects.project_id` SET NULL FK; the real-browser project walkthrough (create/rename/delete, assign/move/detach from card and viewer, filter round-trips, Créer strip and empty-library byte-identity) remains a manual-check item.
