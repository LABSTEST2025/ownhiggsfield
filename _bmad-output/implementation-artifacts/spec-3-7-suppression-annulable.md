---
title: 'Story 3.7 — Suppression annulable'
type: 'feature'
created: '2026-10-04'
status: 'done'
review_loop_iteration: 0
followup_review_recommended: false
baseline_revision: 9232284110ba3c60deaeed5ee98111b800688506
context: []
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** the Bibliothèque has no deletion at all: an operator cannot remove an unwanted generation, and when deletion exists an accidental click must never irreversibly destroy an artifact or its money record (FR-13, UX-DR12/20).

**Approach:** a cancelable delete with a client-side grace window — the card leaves the grid immediately with a confirmation toast carrying an « Annuler » accent text-button; during the window NOTHING is purged (no server mutation at all). On expiry the host calls one guarded server action that removes the generation row and its stored output objects (object storage delete included); « Annuler » simply restores the card and dismisses the toast. Spend stays correct automatically because it is derived from the remaining rows (AD-5).

## Boundaries & Constraints

**Always:**
- Deletion targets TERMINAL generations only (completed/failed/cancelled) — queued/running rows keep the job lifecycle's own « Annuler » (generation-cancel-button) and are never deletable; the core refuses non-terminal deletions.
- During the grace window the row, its outputs and its money record are untouched — « Annuler » is a pure client restore, never an un-delete.
- Finalization removes the generation row FIRST, then deletes the recorded OUTPUT objects (`outputs[].key`) — object-storage failures are logged and non-fatal (orphaned objects are the documented storage residual); a failed object delete never blocks the row removal nor fails the operation.
- Destructive confirmation carries an « Annuler » accent text-button (UX-DR12) in the toast (bottom-right, raised surface, 1 px border, `role="status"` in the `aria-live` viewport); the deletion toast persists until the grace window resolves (no 6 s auto-dismiss).
- Gallery-only surface via the deferred-control pattern: without the host's `onDelete` the Créer strip stays byte-identical.
- Core owns the semantics (terminal gate, ownership guard, French copy); the adapter owns the guarded SQL.

**Never:**
- No reference objects deleted (operator-uploaded sources are reusable inputs, out of scope — the AC covers stored OUTPUT objects).
- No server-side scheduling, no pending-deletion status, no schema change — the grace window is client state; if the tab closes or navigates mid-window the deletion aborts (fail-safe: an interrupted grace NEVER destroys the artifact).
- No hover-only delete control; the chip is a real button in permanent tab order (UX-DR17).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Delete a terminal card | « Supprimer » on a completed/failed/cancelled card | Card leaves the grid immediately; deletion toast (role=status) with « Annuler » accent text-button | No error expected |
| Delete from the viewer | « Supprimer » in the viewer actions | The overlay closes AND the card leaves the grid + toast (same flow as the card) | No error expected |
| Annuler during the window | « Annuler » clicked before expiry | Toast dismissed, card returns to the grid with its full record unchanged; NO server call was issued | No error expected |
| Grace window expires | No « Annuler » within DELETE_GRACE_MS (7 000 ms) | `deleteGenerationAction(id)` finalizes: row removed, output objects deleted, `router.refresh()` re-derives the gallery | No error expected |
| Finalize fails | Action rejects / non-`deleted` result | Card restored to the grid; French `role="alert"` toast — the record is never silently lost | `generation_unknown` → « Génération introuvable. »; `not_deletable` → « Cette génération est encore en cours : attendez son terme avant de la supprimer. » |
| Delete a non-terminal row at core level | `deleteGeneration` on queued/running | `not_deletable` result (no write, no storage delete) | French message surfaced verbatim by the action |
| Foreign/absent id | `deleteGeneration(userId, unknownId)` | `generation_unknown` (existence never leaked) | French message |
| Gallery empties through deletion | Last visible card hidden | « Bibliothèque vide » empty state with CTA to Créer renders (client-side, same copy as the pinned server state) | No error expected |
| Two deletions pending | Card A then card B deleted within the window | Two independent hidden cards + two toasts, each with its own « Annuler » | No error expected |

</intent-contract>

## Code Map

- `src/ports/storage.port.ts` -- GAINS `deleteObject(key): Promise<void>` beside `put` (~L18); the header doc's « No delete surface » residual note (~L5-6) is updated to the Story 3.7 delete surface (references stay orphan-prone as documented).
- `src/adapters/storage/scaleway.ts` -- implement `deleteObject` with `DeleteObjectCommand` (import beside `GetObjectCommand` ~L11); the adapter never sets ACLs and GET-only presign stays unchanged (AD-9).
- `src/ports/generations.port.ts` -- `GenerationsPort` GAINS `remove(id, userId): Promise<boolean>` beside `setProject` (~L105) — guarded DELETE, `false` when the row is absent or foreign (the boolean-guard idiom).
- `src/adapters/persistence/generations.ts` -- implement `remove` beside `setProject` (~L261): `database.delete(generations).where(and(eq(id), eq(userId))).returning(LIST_COLUMNS)` → boolean. Row-first removal is the core's sequencing concern.
- `src/core/jobs/generation.ts` -- NEW closed union `GenerationDeletionResult = "deleted" | "generation_unknown" | "not_deletable"` + `deleteGeneration(userId, id)` beside `setGenerationProject` (~L1054): `getForUser` guard first (absent/foreign → `generation_unknown`), terminal gate next (`isTerminalStatus`, ~L91 — else `not_deletable`), then `port.remove`, then best-effort `getStorage().deleteObject(key)` per `row.outputs` key (each delete logged-and-continued on failure, NEVER fatal). NEW French constant `GENERATION_NOT_DELETABLE_MESSAGE` beside the other messages (~L399); `GENERATION_UNKNOWN_MESSAGE` already exists.
- `src/app/actions/generations.ts` -- NEW thin `deleteGenerationAction(id): Promise<ActionResult<true>>` beside `assignGenerationProjectAction` (~L271): `getOptionalSession` guard → core call → union-to-French mapping (`generation_unknown`/`not_deletable` messages verbatim, else UNEXPECTED_FAILURE) → success `revalidatePath("/bibliotheque")`. Same file keeps zero NEW boundary exceptions.
- `src/components/toast.tsx` -- `ToastItem` GAINS optional `action?: { label: string; onAction: () => void }`; `useToasts().push` GAINS an options argument with `persist?: boolean` (persisted toasts skip the 6 s auto-dismiss, like `pending`); NEW kind `deletion` in `KIND_STYLES` (role=status, label « Suppression », new small TrashIcon); `ToastViewport` renders the action as the Annuler ACCENT TEXT-BUTTON beside the ✕ dismiss (accent class per DESIGN.md toasts line).
- `src/components/generation-grid.tsx` -- `GenerationCard`/`GenerationGrid` gain gallery-only `onDelete?: (view: GenerationView) => void` (the deferred-control pattern of `onToggleFavorite`, ~L253/425): when provided AND `view.status` is terminal, the meta row renders a compact real-button chip « Supprimer » beside the ★/project controls (~L346-390); without it NOTHING renders — Créer strip byte-identical (pin).
- `src/components/generation-viewer.tsx` -- the story's main surface: `VIEWER_ACTION_LABELS` (~L78) gains « Supprimer » rendered as a REAL button when `onDelete !== undefined` (the isReal branch ~L315-341); triggering it closes the overlay and calls the handler. `GenerationGallery` host (~L486-640) owns the deletion state machine: `hiddenViewIds` Set + per-id grace timer ref + `DELETE_GRACE_MS = 7_000` (module constant beside `DOWNLOAD_STAGGER_MS`, ~L107); `deleteView(view)` hides the card (closes the overlay if it was open), pushes a persisted `deletion` toast with the « Annuler » action, arms the timer; `annulDeletion(id)` clears the timer, unhides, dismisses the toast (no server call); expiry calls `deleteGenerationAction` → `router.refresh()` (success) or restores the card + French `role="alert"` toast (failure fallback « La suppression a échoué. Réessayez dans un instant. »); `visibleViews = views.filter(!hidden)` feeds the grid, and when `views.length > 0 && visibleViews.length === 0` the host renders the `EmptyState` « Bibliothèque vide » with the SAME copy/CTA as the page's pinned server state. `onDelete` is forwarded to BOTH `GenerationGrid` and `ViewerOverlay`; `ToastViewport` already renders in the host (~L614).
- `src/app/(protected)/bibliotheque/page.tsx` -- NO change expected: deletion is host-internal; the server branches (pinned empty state, manager, filters) stay untouched.
- `tests/` -- extend `generation-core`, `generations-actions`, `scaleway-storage`, `generation-grid`, `generation-viewer`; mechanical updates: every typed `GenerationsPort` fake in tests gains `remove` (the Story 3.6 `setProject` precedent — 12+ fake sites) and every `StoragePort` fake gains `deleteObject`.

## Tasks & Acceptance

**Execution:**
- `src/ports/storage.port.ts` + `src/adapters/storage/scaleway.ts` -- `deleteObject` contract + Scaleway `DeleteObjectCommand` implementation -- the bucket-side delete the AC's « object storage delete included » requires.
- `src/ports/generations.port.ts` + `src/adapters/persistence/generations.ts` -- `remove(id, userId)` guarded DELETE -- the row removal is an adapter-owned guarded write (id + userId in the WHERE).
- `src/core/jobs/generation.ts` -- `deleteGeneration` + result union + French constants -- terminal gate, ownership guard and sequencing (row first, then best-effort object deletes) live in core.
- `src/app/actions/generations.ts` -- `deleteGenerationAction` -- the story's only new server action; zero new boundary exceptions.
- `src/components/toast.tsx` -- `action` + `persist` + `deletion` kind + TrashIcon -- the UX-DR12 destructive-confirmation toast with the « Annuler » accent text-button.
- `src/components/generation-grid.tsx` -- terminal-only « Supprimer » chip via `onDelete?` -- the deferred-control pattern; strip byte-identical without the handler.
- `src/components/generation-viewer.tsx` -- viewer « Supprimer » + the host's grace-window state machine + client-side empty state -- the story's behavioral core.
- `tests/generation-core.test.ts` -- core pins: absent/foreign → `generation_unknown`; queued/running → `not_deletable` (no write, no storage delete); terminal → `deleted` (port.remove awaited, one `deleteObject` per output key); storage delete failure is non-fatal (row still reported deleted).
- `tests/generations-actions.test.ts` -- action pins: auth denial, union-to-French mapping per arm, success calls core + `revalidatePath("/bibliotheque")`.
- `tests/scaleway-storage.test.ts` -- adapter pin: `deleteObject` issues `DeleteObjectCommand` with the bucket + key.
- `tests/generation-grid.test.tsx` -- chip pins: terminal card with handler renders « Supprimer » and click → one `onDelete(view)`; queued/running card renders NO chip; no handler → strip byte-identical.
- `tests/generation-viewer.test.tsx` -- host pins (fake timers): delete hides the card + persisted deletion toast with « Annuler »; « Annuler » restores the card and issues NO action call; expiry calls `deleteGenerationAction` once + refresh; failure restores the card + French alert; viewer delete closes the overlay; last card hidden renders « Bibliothèque vide »; two pending deletions are independent.

**Acceptance Criteria:**
- Given a generation card or viewer record, when the operator triggers « Supprimer », then the card leaves the grid immediately and a toast confirms with an « Annuler » accent text-button (UX-DR12), tab-reachable (UX-DR17).
- Given the grace window is still open, when the operator clicks « Annuler », then the generation and its full record (cost, params, seed) return to the grid unchanged and no server mutation was issued.
- Given the grace window expires, when deletion finalizes, then the generation row and its stored output objects are removed (object storage delete included) and the surface refreshes — spend totals update by derivation from the remaining rows (AD-5).
- Given finalization fails, when the error lands, then the card returns to the grid and a French `role="alert"` toast surfaces the failure — the record is never silently lost.
- Given the gallery empties through deletion, when the last card is removed, then the « Bibliothèque vide » empty state with CTA to Créer renders (UX-DR13).
- Given queued/running cards, when the grid renders, then no « Supprimer » control appears and the core refuses non-terminal deletions with its French message.
- Given `npm run lint`, `npm run typecheck`, `npm run test`, `npm run test:arch` run, then all pass with the Créer strip byte-identical and no NEW architecture exceptions.

## Spec Change Log

<!-- Append-only. Empty until the first bad_spec loopback. -->

## Review Triage Log

### 2026-10-04 — Review pass

- verdicts: 26 findings — high 0, medium 1, low 12, false 13, maybe-false 0
- findings:
  - `[low]` `[patch]` Deletion toast keeps the generic ✕ dismiss while its « Annuler » action lives — a manual ✕ removes the affordance but the grace timer still runs and finalizes with no visible confirmation (blind-hunter). Verified real: `ToastViewport` renders the ✕ for every toast including action toasts. Fix applied: the ✕ dismiss renders ONLY on toasts without an action — an action toast is host-owned by contract (pinned in the viewer suite).
  - `[low]` `[patch]` GROUP (G1, with edge-case-hunter + verification-gap « Other »): « Annuler » clicked after the grace timer fired but before the finalize action settles is a silent no-op — a dead affordance stays visible during the in-flight window and a success deletes despite the operator's cancel click (blind-hunter, edge-case-hunter, verification-gap). Verified real: `finalizeDeletion` removes the `graceRef` entry synchronously while the toast persists until the action resolves. Fix applied: the deletion toast is dismissed the moment the grace timer fires (before the action settles) — no dead affordance; the failure branch already restores the card + alerts.
  - `[low]` `[patch]` Two simultaneous deletion toasts are indistinguishable — identical constant title, no per-card context (blind-hunter). Verified real. Fix applied: the toast carries the card's prompt excerpt as its message (the `GenerationView.promptExcerpt`), pinned in the viewer suite.
  - `[low]` `[patch]` GROUP (G2, with intent-alignment D5): the client-side « Bibliothèque vide » copy is duplicated as inline literals at the page and the host — drift risk with no pin tying them (blind-hunter, intent-alignment). Verified real. Fix applied: the copy/CTA live in ONE shared exported constant module consumed by both surfaces, plus a pin that the client empty state renders the shared constants.
  - `[low]` `[patch]` No negative pin that reference objects are never deleted (blind-hunter). Verified: the core only deletes `outputs[].key` but no test asserts a `references`-carrying row yields zero reference-key deletes. Fix applied: one core pin — deletes contain ONLY output keys.
  - `[low]` `[reject]` Dead `GenerationAccessError` catch arm in `deleteGenerationAction` (blind-hunter) — verified unreachable (`deleteGeneration` returns a closed union, never throws the class) but this is the exact shape Stories 3.5/3.6 triage assessed as cosmetic and deliberately kept for catch-idiom consistency across the actions file; diverging the idiom is not worth it.
  - `[false]` Success revalidation scoped to `/bibliotheque` leaves stale deleted-row views elsewhere (blind-hunter) — verified: the house idiom revalidates the action's own surface (favorite/assignment precedent); the viewer dossier is fetched per-open via `fetch` (never router-cached), the job strip lists ACTIVE rows only, and the Epic 4 dashboard does not exist yet — no surface persists a deleted row.
  - `[false]` Intentional (post-grace) delete irreversibly erases the money record with no tombstone/audit (blind-hunter) — verified: the epic AC itself mandates « the generation row and its stored output objects are removed »; spend is derived from rows (AD-5), so removal IS the specified outcome; the accidental case the intent protects is exactly the grace window.
  - `[low]` `[reject]` Focus drops to `<body>` when the hidden card unmounts the focused « Supprimer » chip (blind-hunter) — verified real for keyboard flow, but the fix needs cross-component focus plumbing from the host into the toast viewport (ref/ID coordination, more than a direct correction); UX-DR17's requirement (tab-reachable controls, permanent order) holds — the operator re-enters the tab order with one Tab and the toast is the next focusable region.
  - `[low]` `[patch]` The viewer « Supprimer » real-rendering is unpinned — no test asserts the button is a real, non-aria-disabled control inside the overlay (blind-hunter). Verified: the aria-disabled deferred branch is unreachable through the host (the host always provides `onDelete` — the overlay opens only on completed cards), so the meaningful pin is the real rendering; the defensive branch stays documented. Fix applied: one viewer pin asserting no `aria-disabled` on the overlay's « Supprimer » when the host wires the handler.
  - `[low]` `[patch]` The two-pending-deletions test never advances time, so B's finalize is never verified to fire (blind-hunter) — verified: independence is only half-pinned. Fix applied: the test switches to fake timers — A cancelled, B's window expires → exactly one action call for B.
  - `[low]` `[patch]` `DELETE_CHIP_CLASS`'s comment claims it reuses the done-card chip class while the values differ (border token) — misleading comment, drift risk (blind-hunter). Verified: `CHIP_CLASS` uses `border-border-interactive`, the delete chip deliberately uses `border-border` (it sits beside the meta-row controls). Fix applied: the comment now states the deliberate difference instead of claiming reuse.
  - `[false]` `hiddenViewIds` never pruned after successful finalization (blind-hunter) — verified: retention is deliberate masking of the refresh window; pruning would flash the deleted card back into the grid until `router.refresh()` lands. Growth is session-scoped and negligible (ids only).
  - `[false]` « Bibliothèque vide » renders mid-grace while the record still exists (blind-hunter; intent-alignment D2 same root) — verified: AC-1's own words make the card « leave the grid immediately », so the gallery HAS emptied through deletion at hide time (the R4b reading); the alternative mid-grace rendering is a bare empty grid, which UX forbids; the deletion toast rides alongside explaining the state. Documented in the spec's Design Notes.
  - `[false]` `getStorage()` throwing after `port.remove` reports failure for an already-deleted row (edge-case-hunter) — verified: the storage port registers unconditionally at layout import (`register.ts`, both processes); a process where `getStorage()` throws cannot render the gallery at all (every signed-URL mint fails first), so the scenario is unreachable at runtime.
  - `[low]` `[patch]` The `registerPrefillPorts` StoragePort fake (`as never` cast) lacks `deleteObject` — the spec's « every StoragePort fake gains deleteObject » claim is false for this site (edge-case-hunter). Verified. Fix applied: the stub added beside `put`.
  - `[low]` `[patch]` (pre-verified, verification-gap) Unmount mid-grace abort is unverified — no test deletes, unmounts, advances timers and asserts no action call; deleting the cleanup effect passes every existing test while a navigation mid-grace would destroy the artifact the contract protects. Fix applied: one fake-timer host pin — delete → unmount → advance `DELETE_GRACE_MS` → `deleteGenerationAction` never called.
  - `[medium]` `[patch]` (pre-verified, verification-gap) The guarded DELETE's real SQL never executes under normal verification — every test stubs `remove`; dropping the `userId` WHERE condition ships a cross-user deletion with green tests. Fix applied: a scripted mock-db adapter test (`tests/generations-store.test.ts`, the `catalog-store`/`projects-store` idiom) pinning `remove`'s guarded WHERE (id + userId) and the boolean on an empty `.returning`.
  - `[false]` D1 — AC-3's dashboard expectation vs gallery-surface refresh (intent-alignment) — verified: the Dépenses surface is the pinned Story 1.5 static empty state; Epic 4 is unimplemented, so R3b is unimplementable and R3a (spend correct by construction, AD-5) is the only implementable reading — no divergence to act on.
  - `[false]` D3 — seam-isolated tests vs end-to-end operator behavior (intent-alignment) — verified: seam isolation is the house test idiom across every story (mocked boundaries everywhere); the one dangerous unexecuted seam (the guarded DELETE) is closed by the mock-db adapter pin above — no divergence to act on.
  - `[false]` D4 — the diff's strict superset (terminal gate, 7 000 ms, unions, French copy) sourced from its own spec artifact rather than the epic (intent-alignment) — verified: the spec artifact is build-auto's operative contract derived from the planning context; the epic leaves these parameters unset — no contradiction to act on.
  - `[false]` D6 — guards live at different surfaces (grid gate by `isTerminalStatus`, viewer gate by `onDelete` presence, core gate as authority) (intent-alignment) — verified: deliberate — the core gate is the sole authority (semantics in core, hexagonal), the UI gates merely never offer the control; the viewer opens only on completed cards, making the invariant hold — no divergence to act on.
  - `[false]` R1a vs R1b reading (delete-affordance surface) (intent-alignment) — verified: R1b (host-scoped deferred-control idiom) is the house pattern selected by the planning context; the epic is silent — no divergence to act on.
  - `[false]` R2a vs R2b reading (client vs server grace) (intent-alignment) — verified: R2a is the documented spec decision (fail-safe abort) — no divergence to act on.
  - `[false]` R3a vs R3b reading — covered by the D1 row above.
  - `[false]` R4a vs R4b reading — covered by the B14/D2 row above.

## Design Notes

- **The grace window is client state, deliberately.** Server-side scheduling (pending-deletion status + sweep) would touch the status machine, every read and spend derivation for a single-operator v1. Client-side: « Annuler » needs no server round-trip, « nothing was purged » is trivially true, and an interrupted window (tab close, navigation) aborts the deletion — the fail-safe outcome the intent demands (an accidental click never destroys the artifact). The expiry finalizes from the still-mounted host; a navigation mid-window is treated as cancel.
- **Row first, objects second, failures non-fatal.** Removing the row first keeps money truth correct the instant finalization lands (spend derives from rows — AD-5); a failed object delete leaves an orphan on the private bucket, the exact residual the storage port already documents. The inverse order would strand a record whose signed URLs 404.
- **One persisted toast per deletion, host-dismissed.** The 6 s auto-dismiss would kill the « Annuler » affordance mid-window; `persist` skips it and the host dismisses on resolution (cancel, finalize, or failure). Toast auto-dismiss of other kinds is untouched.
- **Terminal-only deletion** keeps the job lifecycle's own « Annuler » (running jobs) unambiguous: two different « Annuler » on one card would be a UX lie. The core gate is the authority; the UI merely never offers the control.

## Verification

**Commands:**
- `npm run lint` -- expected: clean, no new warnings.
- `npm run typecheck` -- expected: clean.
- `npm run test` -- expected: all suites pass including the new/extended core, action, storage, grid and viewer-host pins.
- `npm run test:arch` -- expected: clean (no new exception registrations; `actions/generations.ts` already allowlisted).

**Manual checks (if no CLI):**
- From Bibliothèque: delete a completed card — it vanishes, the toast shows « Annuler » in accent; click « Annuler » — the card returns with cost/seed/params intact. Delete again and wait — the card stays gone, the viewer no longer lists it, and a page reload confirms. Delete the last card — « Bibliothèque vide » with CTA to Créer. Verify a queued card shows no « Supprimer » chip and the Créer strip is unchanged.

## Auto Run Result

Status: done

**Summary:** Story 3.7 implemented — cancelable deletion for the Bibliothèque. The gallery host (`GenerationGallery`) owns a CLIENT grace-window state machine (DELETE_GRACE_MS = 7 000 ms): « Supprimer » (card chip on terminal cards via the deferred-control `onDelete?`, viewer outline action) hides the card IMMEDIATELY and pushes a persisted `deletion` toast carrying the « Annuler » accent text-button and the card's prompt excerpt; NOTHING is purged during the window (no server call — « Annuler » is a pure client restore, and an unmount/navigation mid-window clears every timer, the fail-safe abort). On expiry ONE `deleteGenerationAction` finalizes: core `deleteGeneration(userId, id)` guards ownership (`getForUser` → `generation_unknown`), gates on terminal status (queued/running → `not_deletable` with its French copy), removes the ROW first (`remove` guarded DELETE, id + userId in the WHERE), then deletes the recorded OUTPUT objects best-effort (each failure logged-and-continued — the documented orphan residual; operator-uploaded reference sources are never deleted). Failures restore the card + French `role="alert"` toast. When the last visible card hides, the « Bibliothèque vide » empty state renders client-side from ONE shared copy module (`library-empty-state.ts`) consumed by the page's pinned server state too. Spend stays correct by derivation (AD-5); the toast dies with the grace window (no dead « Annuler » affordance in-flight); action toasts render no ✕ dismiss (host-owned).

**Files changed:**
- `src/ports/storage.port.ts` — `deleteObject(key)` contract; the « No delete surface » residual note updated (Story 3.7 delete surface; references stay orphan-prone).
- `src/adapters/storage/scaleway.ts` — `deleteObject` via `DeleteObjectCommand` (bucket + key); ACLs/GET-only presign untouched (AD-9).
- `src/ports/generations.port.ts` — `remove(id, userId): Promise<boolean>` guarded-DELETE contract (the boolean-guard idiom).
- `src/adapters/persistence/generations.ts` — `remove` beside `setProject`: `.delete().where(and(eq(id), eq(userId))).returning()` → boolean.
- `src/core/jobs/generation.ts` — `GenerationDeletionResult` union, `GENERATION_NOT_DELETABLE_MESSAGE`, `deleteGeneration` (ownership guard → terminal gate → row-first removal → best-effort per-output-key deletes).
- `src/app/actions/generations.ts` — thin `deleteGenerationAction` (session guard → core → union-to-French mapping verbatim → `revalidatePath("/bibliotheque")`); zero new boundary exceptions.
- `src/components/toast.tsx` — `deletion` kind (role=status, « Suppression », TrashIcon), `ToastItem.action` (Annuler accent text-button), `push` options `persist`, and the ✕ dismiss hidden on action toasts (host-owned lifecycle).
- `src/components/generation-grid.tsx` — gallery-only terminal « Supprimer » chip via `onDelete?` (meta row; the Créer strip stays byte-identical).
- `src/components/generation-viewer.tsx` — viewer « Supprimer » real action + the host's grace-window machine (hidden set, timer map, unmount cleanup, finalize/cancel/failure flows, prompt-excerpt toast context) + client-side empty state.
- `src/components/library-empty-state.ts` — NEW shared « Bibliothèque vide » copy/CTA constants (one source for the page and the host).
- `src/app/(protected)/bibliotheque/page.tsx` — consumes the shared empty-state constants (rendering byte-identical; no behavioral change).
- Tests: NEW `tests/generations-store.test.ts` (mock-db pin of the guarded DELETE's real SQL — id + userId in the WHERE); extended `generation-core` (deletion guards/terminal gate/row-first/non-fatal deletes/references-never-deleted), `generations-actions` (auth/union arms/success revalidate), `scaleway-storage` (DeleteObjectCommand shape), `generation-grid` (chip pins, byte-identical strip), `generation-viewer` (hide+toast, Annuler restore, expiry finalize, failure restore, viewer flow, empty state, independence with B's finalize, unmount fail-safe, real-button pin, toast ✕/context pins); mechanical `remove`/`deleteObject` additions across port fakes.

**Review findings breakdown:** four review layers (blind hunter, edge-case hunter, verification-gap, intent-alignment) reported 26 findings — high 0, medium 1, low 12, false 13, maybe-false 0. Eleven patch groups applied: (G1) the deletion toast is dismissed the moment the grace timer fires — no dead « Annuler » affordance during the in-flight finalize; (P) the ✕ dismiss never renders on action toasts (host-owned) + pins; (P) deletion toasts carry the card's prompt excerpt (attribution); (G2) the empty-state copy lives in ONE shared module consumed by both surfaces + constants pin; (P) core pin: reference keys are never deleted; (P) viewer real-button pin (no aria-disabled with the handler — the deferred branch is unreachable through the host and stays documented); (P) two-pending test extended to fake timers (B's finalize verified); (P) unmount mid-grace fail-safe pin; (P) mock-db adapter pin of the guarded DELETE's real SQL (the medium: a dropped `userId` WHERE condition would have shipped cross-user deletion with green tests); (P) `DELETE_CHIP_CLASS` comment corrected (deliberate border-token difference, not reuse); (P) prefill StoragePort fake gains `deleteObject`. Deferred: none. Rejected lows (2): dead `GenerationAccessError` catch arm (house catch-idiom consistency, Stories 3.5/3.6 precedent), focus-drop to `<body>` on card unmount (fix needs cross-component focus plumbing, more than a direct correction; UX-DR17 tab-reachability holds). Rejected falses (13): revalidate scope (house idiom, no surface persists a deleted row), money-record tombstone (the AC itself mandates row removal; the grace window protects the accidental case), `hiddenViewIds` retention (deliberate refresh-window masking), mid-grace empty state (AC-1's "leaves the grid immediately" — R4b documented), `getStorage()` post-remove throw (unreachable — the port registers at layout import), and the intent-alignment readings D1/D3/D4/D6/R1–R4 (each selected by planning context or unimplementable otherwise; documented).

**Follow-up review recommendation:** false (patched entries at entry verdict: 10 low + 1 medium; no `high` patched and fewer than two `medium` — the single medium was a test-coverage pin, closed by the mock-db adapter test).

**Verification performed:** `npm run lint` — clean; `npm run typecheck` — clean; `npm run test` — 63 files passed + 2 skipped, 810 tests passed + 10 skipped (all Story 3.7 pins green, including the post-patch viewer suite); `npm run test:arch` — 7/7, no new exception registrations. Every I/O & Edge-Case Matrix row is covered by a ran-and-passed test (matrix audit done at implementation + re-checked after the patches).

**Residual risks:** the grace window is client state by design (spec-sanctioned): a tab close or navigation mid-window aborts the deletion server-safely — the documented fail-safe, not a bug; a failed object delete leaves an orphan on the private bucket (the documented storage residual); keyboard focus drops to `<body>` when a deleted card unmounts (rejected low — one Tab re-enters the order).
