---
title: 'Story 2.4 — Prompt bar avec références typées'
type: 'feature'
created: '2026-10-03'
status: 'done'
baseline_revision: 'b5e1fa9d935a7b1b9c8d390cdaf0b39ce90515e7'
review_loop_iteration: 0
followup_review_recommended: true # three medium patch entries this pass — see Auto Run Result
context:
  - '_bmad-output/implementation-artifacts/epic-2-context.md'
warnings: []
deferred: []
---

<intent-contract>

## Intent

**Problem:** Créer has parameter chips and a Generate button (Stories 2.2–2.3) but no prompt bar: no prompt input and no way to compose the typed image references (Départ · Fin · Personnage · Style) that image-to-image generation needs (UX-DR8). The Generate button also sits before the prompt in tab order, violating UX-DR18.

**Approach:** A new client `PromptBar` component — anchored as Créer's last element (surface band, 1 px top border, locked 1200 px column) — renders the four typed reference slots (drag-drop AND paste AND « Ajouter » file-picker per slot), the multi-line prompt textarea (13 px, 2-line min-height, accent caret), and ends with the existing `GenerateButton` (moved inside the bar so DOM/tab order becomes chips → slots → textarea → Generate). Slot acceptance logic (type/count/replace) is a pure core module; references are held client-side (File objects + object-URL thumbnails) until Story 2.5's launch attaches them.

## Boundaries & Constraints

**Always:**
- Slot vocabulary and limit are core data, not component literals: a new sole-writer module `src/core/references/slots.ts` pins the closed slot list (Départ · Fin · Personnage · Style, French labels, stable ids in this order) and the named constant `MAX_REFERENCES = 4`; the component renders from it.
- Every slot accepts all three input paths (drag-drop, paste, file picker) and is itself a focus target; a rejection explanation renders at the slot, keyboard-readable (icon + French text, never color-only, associated via `aria-describedby`).
- Thumbnails carry `alt` = slot type + filename for assistive tech (EXPERIENCE §4.10); the limit counter renders in mono tertiary (« N / 4 références » via `formatUsd`-style literal — plain text, no money).
- Visuals follow DESIGN.md §Prompt bar verbatim: filled = surface-raised fill + solid 1 px border-interactive + thumbnail + slot label (500) + filename; empty = dashed 1 px border + slot label + « + Ajouter »; visible drop-target state per slot (border-interactive-hover while dragging); textarea 13 px primary text, 2-line min-height, accent text cursor.
- All operator-facing copy in French; a11y floor holds (2 px accent focus ring comes from the global rule; `prefers-reduced-motion` trivially honored — no animation added).

**Never:**
- No launch path, no upload, no network call, no DB change: references stay client-side `File` objects (object URLs revoked on replace/unmount); Story 2.5 owns attaching them to the enqueue and lifting this state.
- No LLM prompt-improvement UI: no story AC and no UX spine (DESIGN/EXPERIENCE) defines such a surface; `LlmPort` stays consumer-less this story (see Design Notes).
- No per-model compatibility data invented (AD-2): catalog rows/schema carry no reference-capability field today, so the UX-DR8 model-change graying has nothing to consume — slots are kept on model change (mirroring the chips' KEPT-values idiom) and the graying is deferred until a data source exists (see Design Notes).
- No fake limit sources: the counter uses `MAX_REFERENCES` only — no per-model limit is fabricated.
- No real keys or key-shaped strings in fixtures (CI grep); no money math touched (the AD-5 grep pin excludes nothing new — no estimation logic appears here).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Empty bar renders | no references, empty prompt | 4 empty slots (dashed border, label + « + Ajouter ») in Départ → Fin → Personnage → Style order; counter « 0 / 4 références » mono tertiary; textarea 2-line min-height with accent caret | — |
| Valid image added | image/* file via drop OR paste OR picker into a slot | slot fills: raised fill, solid 1 px border-interactive, thumbnail (object URL) + slot label + filename; counter updates (« 1 / 4 références ») | — |
| Wrong type | non-image file (e.g. text/pdf) into any path | file rejected; French rejection explanation at the slot (« Seules les images sont acceptées. »), icon + text, slot remains focusable with `aria-describedby` | slot unchanged |
| Occupied slot retargeted | valid image into an already-filled slot | replaces that slot's reference (explicit targeting wins); old object URL revoked; counter unchanged | — |
| Limit reached, untargeted file | paste with no slot focused, all 4 slots filled | count rejection explanation rendered near the slots (French, icon + text); no slot changes | — |
| Paste routing | paste while a slot is focused → that slot; paste on textarea/bar with no slot focus → first empty slot | deterministic routing; empty slots only | count rejection when none |
| Tab order (UX-DR18) | operator tabs through Créer | chips → slot targets (Départ → Fin → Personnage → Style, « Ajouter » buttons included) → prompt textarea → Generate; no live-status element moves focus (no job strip exists yet — Story 2.6) | — |

</intent-contract>

## Code Map

- `src/components/parameter-chips.tsx` -- EDIT. The Créer composer: owns modelId/values/estimate state and renders chips → messages → `GenerateButton`. Story 2.4 mounts `PromptBar` between messages and the button and moves the button inside the bar (props/contract of the chips unchanged); update the stale header comment ("No prompt bar, no launch path (Stories 2.4–2.5)").
- `src/components/generate-button.tsx` -- READ. Unchanged: self-contained client button (own balance loop); it is re-parented inside the bar, not edited.
- `src/app/(protected)/creer/page.tsx` -- READ. Renders `<ParameterChips>` alone; the bar arrives inside it (page edit only if the last-element anchoring needs a wrapper — prefer no page change).
- `src/core/cost/estimate.ts` -- READ. Sole-writer precedent to mirror: pure module + named DTO, unit-tested matrix, grep-pinned exclusivity.
- `src/components/balance-pill.tsx`, `tests/generate-button-mount.test.tsx` -- READ. House idioms: injected-dependency client component; happy-dom effect-executing mount test (mocked action, never the real one).
- `tests/parameter-chips.test.tsx` -- EDIT. SSR pins assert the chips subtree; extend for the mounted bar (slot order, counter) without breaking existing pins; keep the `vi.mock("@/app/actions/keys")` preamble.
- `src/app/globals.css` -- READ. Tokens (`--color-accent` etc.) already registered; `caret-accent`/theme utilities available; global 2 px accent focus ring applies to slots/buttons for free.
- `src/components/prompt-bar.tsx` -- NEW. Client component: four slots (drag-drop/paste/picker) + textarea + `{children}` = GenerateButton rendered after the textarea. Local state: references per slot (File + object URL), prompt text, rejection message. Extract event adapters (`filesFromDataTransfer`, `filesFromClipboard`) so handlers stay thin and testable.
- `src/core/references/slots.ts` -- NEW. Closed `REFERENCE_SLOTS` (id + French label, order pinned), `MAX_REFERENCES = 4`, pure `acceptReference({ contentType }, occupied) → { kind: "accept" } | { kind: "reject"; reason: "type" | "count" }` (image/* only; replace-decision lives in the caller — occupied-slot retarget is explicit).
- `tests/reference-slots.test.ts` + `tests/prompt-bar.test.tsx` (+ mount test file) -- NEW. Pure acceptance matrix; SSR pins per the I/O table (slot order, empty/filled visuals, counter, rejection, textarea/caret class); happy-dom event-executing mount for paste/drop/file-change where constructible, calling the handler directly otherwise.

## Tasks & Acceptance

**Execution:**
- `src/core/references/slots.ts` -- NEW: pin slot vocabulary, `MAX_REFERENCES`, pure `acceptReference` BEFORE any UI (file-first, mirrors `core/cost/estimate.ts`). -- Single definition of the slot contract.
- `src/components/prompt-bar.tsx` -- NEW: slots + textarea + trailing GenerateButton slot; local reference state with object-URL lifecycle; French microcopy. -- The observable surface of this story.
- `src/components/parameter-chips.tsx` -- EDIT: mount `PromptBar`, move `GenerateButton` inside it, refresh the header comment. -- Bar becomes Créer's last element with the button as its part (UX-DR8/DR18).
- `tests/reference-slots.test.ts` + `tests/prompt-bar.test.tsx` + mount test (+ `tests/parameter-chips.test.tsx` extension) -- NEW/EDIT: I/O matrix, DOM-order tab pin, event-executing wiring. -- Fixture-free, injected dependencies only.
- `npm run test` + `npm run test:arch` + `npm run lint` + `npm run typecheck` -- keep green; no new boundary exception expected (client component importing a core module follows the chips precedent). -- Hexagonal boundary + conventions.

**Acceptance Criteria:**
- Given the Créer surface renders, when the bar mounts, then it is the last element (surface band, 1 px top border, locked 1200 px column) with the multi-line textarea (13 px primary, 2-line min-height, accent text cursor) and the Generate button inside the bar after the textarea.
- Given the four typed slots, when the operator uses any of drag-drop, paste, or the « Ajouter » file picker, then each slot accepts an image through all three paths and shows the filled/empty visuals per DESIGN.md with the counter « N / 4 références » in mono tertiary.
- Given a wrong type or a file with no available slot, when the input is rejected, then a French explanation renders at the slot (icon + text, `aria-describedby` from the focusable slot) and the state is unchanged.
- Given the operator tabs through Créer, then the DOM order is chips → slots (Départ → Fin → Personnage → Style) → textarea → Generate, and nothing in the bar steals or moves focus.

## Spec Change Log

## Review Triage Log

### 2026-10-03 — Review pass
- verdicts: 28 findings — high 0, medium 7, low 13, false 8, maybe-false 0
- findings:
  - `[medium]` `[patch]` (blind) bar-level rejection renders the count message unconditionally — with all 4 slots filled, a non-image untargeted paste maps to `{target:"bar", reason:"type"}` (core pins type-before-count) but the bar `<p>` always prints « Aucun emplacement libre… » — patched: branch the bar message on `rejection.reason` (+ mount test for the non-image untargeted-full case).
  - `[medium]` `[patch]` (edge, claim) occupied slot offers no picker/keyboard path — « + Ajouter » exists only in the empty branch, so a filled slot accepts only drop/paste, contradicting the spec's "every slot accepts all three paths" — patched: filled branch renders a « Remplacer » picker button.
  - `[medium]` `[patch]` (edge) file dropped outside any slot navigates the browser away, losing page state — patched: mounted window-level dragover/drop preventDefault guard.
  - `[medium]` `[patch]` (verification-gap, pre-verified) untargeted non-image paste with full bar is an untested routing branch that already misbehaves — same root cause as the bar-message finding; fixed by the same reason-branch + the new mount test.
  - `[medium]` `[patch]` (edge, claim) same filled-slot picker gap as above — grouped, same fix.
  - `[medium]` `[patch]` (blind) same bar-message defect — grouped, same fix.
  - `[medium]` `[patch]` (verification-gap, other) same filled-slot picker gap — grouped, same fix.
  - `[low]` `[patch]` (blind) paste on the bar container is unhandled (focus on « + Ajouter » button → silent drop) — patched: bar-level onPaste routing untargeted, child handlers stopPropagation.
  - `[low]` `[patch]` (blind/edge) multi-file drop/paste silently truncated — patched: leftover files route through the existing untargeted path.
  - `[low]` `[patch]` (edge) dragleave on slot children flickers the drop-target highlight — patched: `contains(relatedTarget)` guard.
  - `[low]` `[patch]` (blind) `filesFromClipboard`/`filesFromDataTransfer` byte-identical duplicates — patched: single `filesFromTransfer`.
  - `[low]` `[patch]` (blind) mount picker test clicks Départ's button but fires change on Style's input — patched: same-slot click/change/assert.
  - `[low]` `[patch]` (blind) prompt-typing wiring untested — patched: mount test types into the textarea and pins the value.
  - `[low]` `[reject]` (blind) rejections never auto-clear — the message stays the accurate explanation of the last rejection until the next attempt clears/overwrites it; auto-clear adds timers for no pinned behavior.
  - `[low]` `[reject]` (blind) plain-text paste preservation untested — the adapters' null/empty contract is pinned and the handler reads `if (file)`; a meaningful default-paste pin needs machinery happy-dom lacks.
  - `[low]` `[reject]` (blind) module-constant DOM ids collision-prone — one PromptBar per Créer page exists; `useId` machinery guards a scenario the surface cannot reach.
  - `[low]` `[reject]` (blind) 1200 px column untested from the bar — the column is the pre-existing layout-wide `main` (`app/layout.tsx:44`); a page-composite render would test inherited CSS.
  - `[low]` `[reject]` (blind) spec copy « Ajouter » vs « + Ajouter » — fix would edit this build's spec (rejected by rule); the golden-string list pins « + Ajouter ».
  - `[low]` `[reject]` (intent-alignment) bottom-anchoring realized as flow-lastness — the AC's literal "last element (inner column 1200 px)" is met; "visually at the bottom" belongs to the mock composition that Story 2.6's grid completes; restructuring layout now is speculative.
  - `[false]` `[reject]` (blind) no seam for Story 2.5 — the spec pins the split ("Story 2.5 owns attaching them to the enqueue and lifting this state"); no current consumer needs the state.
  - `[false]` `[reject]` (blind) drop-path rejection never announced — the spec pins keyboard-readability via the focusable slot + `aria-describedby` (met); live-region semantics are beyond the accessibility floor (Story 2.3 precedent).
  - `[false]` `[reject]` (edge, claim) slot-level paste handler is dead code — paste events target `document.activeElement`, and a focused `tabIndex=0` div receives them; the mount test exercises the path.
  - `[false]` `[reject]` (edge, claim) same claim as above — grouped refutation.
  - `[false]` `[reject]` (intent-alignment) per-model limit / graying deferral self-declared — the story's ACs exclude graying; no computable compatibility signal exists on `CatalogModelRow`/`ParameterSchema` (AD-2 forbids inventing one); recorded in Design Notes like Story 2.3's inert button.
  - `[false]` `[reject]` (intent-alignment) tab-order pin covers only the chips segment — nav/Balance-pill are pre-existing untouched surfaces and the job strip is Story 2.6 (vacuous clause).
  - `[false]` `[reject]` (intent-alignment) count rejection reachable only untargeted, at bar level — "count into a slot" presupposes per-slot count limits; the one-image-per-slot model pinned in the spec makes the bar-level construal the only coherent one.
  - `[false]` `[reject]` (intent-alignment) `min-h-[3em]` proxy — exactly two lines at the registered 1.5 line-height; the measurement is met by construction.
  - `[false]` `[reject]` (intent-alignment) merge verdict divergence notes C–E — descriptive construal observations with no observable bad outcome at the pinned surface.

## Design Notes

- **LLM prompt improvement not built here:** FR-5's LlmPort path exists (adapter + registry from Story 2.1) and `src/core/llm/registry.ts` claims Story 2.4 as "first core consumer", but no story AC and no UX spine defines a prompt-improvement surface (no « Améliorer » anywhere in DESIGN/EXPERIENCE/epics). Inventing one would violate surface-anchoring; the feature stays unbuilt until a story pins its UI. This story deliberately leaves `getLlmPort` consumer-less.
- **Model-change graying deferred:** UX-DR8 grays references made incompatible by a model change — but `CatalogModelRow`/`ParameterSchema` carry no reference-capability data (AD-2 forbids inventing provider contract data), so nothing computable triggers graying today. Slots are KEPT on model change (chips idiom); the rejection-explanation rendering path is the ready mechanism when a capability signal arrives. Recorded, like Story 2.3's inert button.
- **One image per slot:** the counter « N / 4 références », the DESIGN mock (single thumbnail per slot), and the slot semantics (Départ/Fin/Personnage/Style are single inputs) pin max 4 = one per slot; an explicit drop/paste/pick into an occupied slot replaces it (targeting wins); only untargeted input with no empty slot hits the count rejection.
- Golden strings: `« 1 / 4 références »` · `« + Ajouter »` · `« Seules les images sont acceptées. »` · slot labels `Départ · Fin · Personnage · Style`.

## Auto Run Result

Status: done

### Summary

Story 2.4 delivered: the prompt bar as Créer's last element — `src/components/prompt-bar.tsx` (surface band, 1 px top border, locked 1200 px column) with the four typed reference slots (Départ · Fin · Personnage · Style — drag-drop AND paste AND « + Ajouter » file picker per slot, « Remplacer » keeping the keyboard path on filled slots), the multi-line prompt textarea (13 px primary, 2-line min-height, accent caret), and the existing GenerateButton re-parented inside the bar so the DOM/tab order is chips → slots → textarea → Generate (UX-DR18). Slot acceptance is the pure core contract `src/core/references/slots.ts` (closed slot vocabulary, `MAX_REFERENCES = 4`, `acceptReference` type-before-count); references stay client-side (File + object-URL thumbnails, revoked on replace and unmount) until Story 2.5. Rejections render in French at the slot (`aria-describedby` from the focusable slot) or at bar level following the typed reason. Per-model limits and model-change graying are recorded deferrals (no capability data exists — Design Notes); `getLlmPort` stays consumer-less.

### Files changed

- `src/core/references/slots.ts` -- NEW: slot vocabulary, `MAX_REFERENCES`, pure `acceptReference` (sole-writer precedent of core/cost/estimate.ts).
- `src/components/prompt-bar.tsx` -- NEW: the bar — slots (drop/paste/picker, replace affordance), textarea, trailing children (GenerateButton), object-URL lifecycle, window drop guard, multi-file routing, synchronous assignment mirror.
- `src/components/parameter-chips.tsx` -- EDIT: mounts `PromptBar` with the `GenerateButton` as its trailing child; header comment refreshed.
- `src/app/globals.css` -- EDIT: registers the missing locked token `--color-border-interactive-hover` (drop-target state).
- `tests/reference-slots.test.ts` -- NEW: slot vocabulary + acceptance matrix pins.
- `tests/prompt-bar.test.tsx` -- NEW: SSR pins (slot order, empty visuals, counter, textarea, DOM order).
- `tests/prompt-bar-mount.test.tsx` -- NEW: happy-dom event wiring (paste routing, drop/replace + URL revoke, picker, rejections incl. type-when-full, typing, multi-file, unmount revocation).
- `tests/parameter-chips.test.tsx` -- EDIT: Story 2.4 describe — bar-as-last-element DOM-order pin, slot order, counter.

### Review findings breakdown

28 findings across 4 layers (blind-hunter 14, edge-case 7, verification-gap 2, intent-alignment 5): verdicts high 0, medium 7, low 13, false 8, maybe-false 0.
- Patched (9 grouped entries): [medium] bar-level rejection ignored the typed reason (count message on type-when-full) + its untested branch → reason-branched message + mount test; [medium] filled slot lost the picker/keyboard path → « Remplacer » button; [medium] drop outside slots navigates away → window dragover/drop guard; [low] paste on the bar container unhandled → bar-level onPaste + stopPropagation; [low] multi-file truncation → leftovers route untargeted (exposed and fixed a stale-state bug: synchronous references mirror); [low] dragleave child flicker → contains(relatedTarget) guard; [low] duplicated event adapters → single `filesFromTransfer`; [low] picker test asserted the wrong slot → same-slot pin; [low] typing wiring untested → value pin.
- Deferred: none.
- Rejected false (8) and low (8) — refutations in the Review Triage Log (spec-pinned 2.5 split, describedby-only announcement floor, paste-targets-activeElement, deferrals recorded in Design Notes, vacuous job-strip clause, spec-edit fix, etc.).

### Follow-up review recommendation

Recommended: true — three medium entries were patched. Specific unverified risk: real-browser event semantics (paste targeting of a focused non-editable `tabIndex=0` slot, `dragleave`/`relatedTarget` sequencing, window-level drop-guard interplay) are approximated by happy-dom mount tests and cannot be fully pinned in CI; a live-browser pass would settle them.

### Verification performed

- `npm run test` -- 372 passed / 4 skipped (pre-existing skips), 41 files + 1 skipped, incl. the new mount/SSR/unit suites and the patched branches.
- `npm run test:arch` -- 7 passed (no new boundary exception).
- `npm run lint` -- clean; `npm run typecheck` -- clean.
- I/O matrix audit: all 7 rows covered by tests that ran and passed (empty render, three input paths, wrong type, replace-with-revoke, count-when-full, paste routing incl. the bar container, tab order).
- `npm run dev` manual check not run — requires a live DB, active key and synced catalog (no human available); real-browser tab traversal remains outstanding.

### Residual risks

- Per-model reference limits and model-change graying remain deferred until provider capability data exists (Design Notes); the counter uses `MAX_REFERENCES = 4`.
- The prompt/references state is local to `PromptBar`; Story 2.5 owns lifting it for the enqueue.
- The `npm run dev` manual check and real-browser tab-order traversal remain outstanding for whoever next runs the app with live data.
- Pre-existing note (outside this diff): `--color-text-tertiary` is registered as `#6b6b74` while DESIGN.md reserves that value for non-text uses — app-wide token question for review, not introduced by this story.

## Verification

**Commands:**
- `npm run test` -- expected: all suites green, incl. the new reference-slot matrix, prompt-bar SSR pins, and the event-executing mount test.
- `npm run test:arch` -- expected: green (no new boundary exception).
- `npm run lint && npm run typecheck` -- expected: clean.
- `npm run dev` + Créer with an active key and synced catalog -- expected: chips row, then the bar as last element: 4 dashed slots with « + Ajouter », counter « 0 / 4 références », prompt textarea with accent caret, accent Generate button after the textarea; dropping/pasting/picking an image fills the slot with thumbnail + filename and the counter updates; a text file shows the French rejection.

**Manual checks (if no CLI):**
- Tab traversal with a real keyboard: chips → four slots (and their « Ajouter » buttons) → textarea → Generate, in that order.