---
title: 'Suivi live — job strip, cartes 5 états & notification'
type: 'feature'
created: '2026-10-04'
status: 'done'
baseline_revision: '287b82fc7f5a2fe976508e81f10be2e483bd83ba'
review_loop_iteration: 1
followup_review_recommended: true
context:
  - '_bmad-output/implementation-artifacts/epic-2-context.md'
warnings: []
deferred:
  - summary: >-
      The strip→card highlight ring's CSS side (.generation-card-highlight in globals.css)
      is coupled to the TS class name with no automated check.
    evidence: |-
      tests/job-strip.test.tsx asserts only classList membership; a renamed or deleted CSS
      rule keeps every suite green while the accent ring disappears. Closing the gap needs
      the visual/e2e layer this repo does not run (a source-text pin would be a fake check).
    location: >-
      src/app/globals.css (.generation-card-highlight)
    severity: low
---

<intent-contract>

## Intent

**Problem:** Story 2.5 shipped only a minimal static restore grid: no job strip, no designed five-state cards, no live updates (the poll endpoint has no consumer), and no completion/failure notification — the operator must watch the page to know a job finished.

**Approach:** Give Créer the designed tracking surface: a job strip (status echo, not a live region) above the grid, designed five-state generation cards (UX-DR7), a client poll loop over `/api/generations` (the row — never a provider API) that re-renders strip + grid live and pushes aria-live toasts on terminal transitions (video completions get a distinct notification; key errors are visually distinct from job failures).

## Boundaries & Constraints

**Always:**
- All status reads flow from the `generations` rows through core `listGenerationViews` → the poll endpoint (AD-4). No provider API call from the browser.
- The strip is NOT a live region: status text is visible-only; the completion/failure toast is the single announcement point (§5.2).
- Page-load restore renders running jobs statically WITHOUT announcement: the first polled snapshot is diffed against the server-rendered state and pushes no toast for states already visible at mount.
- Toast semantics (UX-DR12): completion `role="status"`, failure `role="alert"`; video completions get a distinct in-app notification; `key_invalid` failures use the existing key-error toast treatment (key icon + « Clé » label) — visually distinct from job failures (§5.3).
- State is never color-only: icon + French label everywhere; the running-media shimmer area is `aria-hidden`; `prefers-reduced-motion` disables shimmer and smooth scrolling.
- Done-card actions (Télécharger · Variation · Utiliser comme référence · Voir) are real `<button>`s in permanent tab order, visible on hover AND focus-within — never hover-only. They render `aria-disabled="true"` (still Tab-reachable): their behaviors are owned by Stories 3.2/3.3/3.4.
- Every new timing constant is NAMED in core (`src/core/jobs/generation.ts`): UI poll interval, strip max rows, highlight duration.
- Money rendering stays the one core mapping (`view.moneyLabel`); the grid/strip never re-format micros.

**Never:**
- No Relancer button, billed-flag copy beyond the existing « Remboursé » mapping, or reconciliation UI (Story 2.7).
- No viewer, working Télécharger/Variation/Utiliser-comme-référence flows, meaningful download filenames, or favorite toggling (Stories 3.2/3.3/3.4/3.5).
- No push/email notification (out of v1 scope). No new server action or schema change; no aria-live on the strip or on card status text.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Live completion | open tab, row `running` → `completed` (image) | Toast « Génération terminée » (`role="status"`), card + strip re-render from the next poll; media via fresh signed URLs | Poll/401/network error degrades to a silent retry next tick |
| Live video completion | `running` → `completed`, kind video | Distinct toast (« Vidéo terminée » — long-job wording), same `role="status"` | Same as above |
| Live failure | `running` → `failed`, code `provider_error` | Toast `role="alert"` « Génération échouée » + row's French cause | Card keeps the readable cause |
| Key error surfaces | row `failed` with `errorCode: key_invalid` | Key-error toast treatment (key icon + « Clé », distinct from job failures); card shows the key-icon treatment too | — |
| Page-load restore | tab reopened mid-jobs | Exact grid + strip from server render; running jobs static; first poll snapshot pushes NO toast for already-visible states | — |
| Strip overflow | > JOB_STRIP_MAX_ROWS active jobs | Visible rows capped; counter row « +N en file d'attente » | — |
| Strip row click | click a row | Smooth-scroll to the card (auto under reduced motion) + brief highlight (accent ring, auto-removed) | — |
| Elapsed label | `running`, startedAt < now | « En cours · 42 s » (< 60 s) or « En cours · 3 min 12 s » | Null startedAt degrades to « En cours » |

</intent-contract>

## Code Map

- `src/core/jobs/generation.ts` -- EDIT (view layer only, machine untouched): extend `GenerationView` with `startedAt: string | null`, `errorCode: string | null`, `paramsSummary: string` (schema-labeled « Format 9:16 · Durée 5 » style, from the row's `params` via `getProviderModule(...).getParameterSchema` labels — bounded to ~3 pairs, empty on schema drift); `toGenerationView` populates them. New named constants: `UI_POLL_INTERVAL_MS` (3000), `JOB_STRIP_MAX_ROWS` (3), `CARD_HIGHLIGHT_MS` (1600). New pure helpers: `runningElapsedLabel(startedAt, now)`, `kindLabel(kind)` (« image »/« vidéo »), AND `generationCardAnchorId(id)` — the ONE card-anchor literal, consumed by BOTH the grid and the strip (no duplicated `generation-${id}` string). Unit-test these (incl. `kindLabel("audio")`).
- `src/components/generation-grid.tsx` -- EDIT: designed card (UX-DR7/DESIGN.md §Generation card): state icon + French label (existing core helpers), shimmer block on queued/running media area (`aria-hidden`, disabled under `prefers-reduced-motion`), primary label = prompt excerpt + model + format, native-ratio media capped height centered, meta row = model + `paramsSummary` + mono cost + tertiary ★ (decorative, favorites = 3.5), done cards get the scrim action row (four `aria-disabled` buttons, visible on focus-within AND hover, permanent tab order), anchor id via `generationCardAnchorId`, key-icon treatment on `key_invalid` failures. Scrim interaction rules (review pass 1): the card article is a FOCUSABLE article (`tabIndex={0}`, §4.3) so tap/focus reveals the actions; the hidden scrim NEVER intercepts pointer events (`pointer-events-none` until revealed via group-hover/group-focus-within — an opacity-0 overlay otherwise blocks the video controls under it); the scrim renders only on cards that HAVE outputs. Keep the single money mapping.
- `src/components/job-strip.tsx` -- NEW client component: surface band UNDER the Top bar, ABOVE the composer and the grid (see page.tsx composition); one row per queued/running view: 10 px CSS spinner ring (running) or two 3×10 px tertiary bars (queued) + `runningElapsedLabel`/« File d'attente » + spaced « type · model » secondary + mono cost right-aligned + tertiary « Annuler » (`GenerationCancelButton` reused as a structural sibling — NO stopPropagation wrapper; a pin asserts clicking Annuler does not scroll); overflow counter is STATE-AWARE (running rows sort first, but `localConcurrency: 10` can hide running rows past the cap — hidden queued render « +N en file d'attente », a hidden tail containing running rows renders « +N autres tâches » instead of a false queue claim); row click scrolls to `generationCardAnchorId(id)` and highlights with ONE timer (clear the prior before rescheduling). NO `aria-live`, no other actions.
- `src/components/generation-live.tsx` -- NEW client owner of liveness: takes server-rendered `views` as initial state, syncs when props change (router.refresh from actions lands here), polls `/api/generations` every `UI_POLL_INTERVAL_MS` (clear on unmount; silent degradation on error/401; an IN-FLIGHT GUARD skips a tick while a fetch is unresolved so a slow/overlapping response can never revert adopted state), diffs statuses, pushes toasts (skips the first snapshot's already-visible states), renders `ToastViewport` + `JobStrip` + `GenerationGrid` — accepting the page's composer as `children` rendered BETWEEN strip and grid.
- `src/components/toast.tsx` -- EDIT: add `job-success` kind (CheckIcon, « Tâche », `role="status"`, success color) so completion toasts are distinct from key-test « Connecté » toasts while reusing the viewport/hook idiom — pinned in the per-kind `ToastViewport` pin (extend the existing per-kind test with a job-success row asserting the « Tâche » sr-only label + success treatment, never the key treatment).
- `src/components/generation-cancel-button.tsx` -- READ/reuse as-is (French role=alert on failure, promise caught). Accepted residual (review pass 1): on the strip, a FAILED cancel renders that inline role=alert inside the strip band — a rare-path implicit assertive region; the text feedback stays visible and the fix would add a public prop/callback, so it is recorded, not built.
- `src/app/api/generations/route.ts` -- READ (reuse): already the authenticated row-only poll source.
- `src/app/(protected)/creer/page.tsx` -- EDIT: the composition IS the tab-order floor (UX-DR18: nav → Balance pill → Job strip → chips → slots → prompt → Generate): the page renders `<GenerationLive views={await listGenerationViews(operator.id)}>` WRAPPING `<ParameterChips models={…} schemas={…} />` as its child — ToastViewport + JobStrip render ABOVE the composer, the composer (chips → slots → prompt → Generate, prompt bar still the composer's last element) sits in the middle, the grid renders BELOW. Never render the strip after the composer.
- `tests/generation-core.test.ts` -- EDIT: view-extension + elapsed/summary/anchor-helper/kindLabel("audio")/constants units.
- `tests/generation-grid.test.tsx` -- EDIT: new SSR pins (five-state anatomy, meta row, action-row tab order + aria-disabled, shimmer aria-hidden, key treatment, card anchor id, scrim pointer-events/outputs-only/focusable-article rules); keep existing pins green (2.5 grid is restyled, not replaced).
- `tests/job-strip.test.tsx` + `tests/generation-live.test.tsx` -- NEW: strip SSR pins (row anatomy incl. spaced « type · model », state-aware counter, no aria-live, Annuler) + mounted scroll/highlight (single-timer) + a pin that clicking « Annuler » does NOT scroll; live client (fetch-mocked poll sequences: first snapshot silent, completion → status toast, failure → alert toast, video distinct, key_invalid → key treatment, poll error silent retry, in-flight guard, viewport `aria-live="polite"` pin).

## Tasks & Acceptance

**Execution:**
- `src/core/jobs/generation.ts` -- EDIT: view extensions + named constants + pure display helpers, unit-tested first.
- `src/components/toast.tsx` -- EDIT: `job-success` kind.
- `src/components/generation-grid.tsx` + `src/components/job-strip.tsx` + `src/components/generation-live.tsx` -- NEW/EDIT: designed cards, strip, poll/diff/toast client.
- `src/app/(protected)/creer/page.tsx` -- EDIT: compose the live surface.
- `tests/*` -- EDIT/NEW: the pins above; `npm run test` + `npm run test:arch` + `npm run lint` + `npm run typecheck` stay green (no new boundary exceptions expected — browser code imports core only).

**Acceptance Criteria:**
- Given queued/running jobs exist, when Créer renders, then the strip shows one compact row per job (spinner/queue icon + « En cours · N s »/« File d'attente » + type·model + mono cost + tertiary « Annuler »), overflow as « +N en file d'attente », and clicking a row scrolls to and briefly highlights the card — the strip has no aria-live.
- Given a card in any of the five states, when it renders, then state is icon + French label (never color/shimmer only; shimmer `aria-hidden`), primary label = excerpt + model + format, media keeps native ratio capped and centered, meta row shows model + ratio/duration + mono cost + ★.
- Given a done card, when it renders, then Télécharger · Variation · Utiliser comme référence · Voir are real buttons in permanent tab order visible on hover AND focus-within.
- Given a terminal transition while the tab is open, when the poll lands, then exactly one toast announces it (`role="status"` completion — distinct for video — or `role="alert"` failure; `key_invalid` uses the key-error treatment), and no toast fires for states already visible at page load.
- Given the tab is reopened mid-jobs, when Créer loads, then the grid and strip restore statically from server state with no announcement.

## Design Notes

- **Strip « Annuler » vs « status echo only »:** the AC composition and DESIGN.md §Job strip both list a tertiary « Annuler » on strip rows; EXPERIENCE §4.9 says all actions live on cards. The AC governs acceptance: the row keeps the tertiary « Annuler » (same action as the card's), the strip stays a status echo (no live region, click = navigate-to-card) — recorded here, not re-litigated at review.
- **Inert-but-reachable actions:** `aria-disabled="true"` keeps the four done-card chips in the permanent tab order the AC demands while making clear they are pending Stories 3.2/3.3/3.4; a `disabled` attribute would remove them from tab order and violate the AC.
- **First-snapshot silence:** the live client diffs the poll result against its previous state; the initial state IS the server render, so a job restored as `running` and later seen `completed` toasts once — but a job already terminal at mount toasts never. Statuses unknown at mount (row appeared between render and first poll) are treated like any transition. An in-flight guard keeps overlapping/slow fetches from reverting adopted state.
- **Page composition = the tab-order floor:** nav → Balance pill → Job strip → chips → slots → prompt → Generate (UX-DR18). `GenerationLive` renders ToastViewport + JobStrip, then its `children` (the composer), then the grid — the strip is NEVER after the composer, and the prompt bar stays the composer's last element.
- **Strip ordering:** running rows first (elapsed order), then queued; the cap hides only the tail, which is always queued given `localConcurrency: 10`.
- Elapsed formatting: floor to seconds; ≥ 60 s renders « X min Y s ».

## Spec Change Log

### 2026-10-04 — Review pass 1 (bad_spec loopback: page composition / tab order)

- **Triggering finding:** [medium] Strip placement & tab order (intent-alignment D1) — the Accessibility floor (UX-DR18, epic context) fixes the Créer reading/tab order as nav → Balance pill → **Job strip** → parameter chips → reference slots → prompt → Generate, and §4.9 places the strip at the TOP of the content area; the implemented page renders `ParameterChips` (chips → slots → prompt → Generate) FIRST and the strip after — DOM/tab order chips → prompt → strip → grid, breaking both the floor and the prompt bar's « last element of the surface » anchoring.
- **What was amended (outside the intent-contract):** Code Map `page.tsx` entry now pins the composition — the page renders `GenerationLive views={...}` WRAPPING `<ParameterChips …/>` as its children: ToastViewport + JobStrip above, the composer (chips → slots → prompt → Generate) in the middle, the grid below. Folded review-pass-1 patches into the Code Map/Design Notes: state-aware strip overflow counter (running rows sort first, but with `localConcurrency: 10` a cap of 3 can hide RUNNING rows — the counter must never claim hidden running rows are « en file d'attente »); the hidden scrim never intercepts pointer events (`pointer-events-none` until revealed via group-hover/group-focus-within — an opacity-0 overlay blocks video controls); the scrim renders only on cards that have outputs; the card article is a focusable article (`tabIndex={0}`, §4.3) so tap/focus reveals the actions; spaced « type · model » in strip rows; the dead `stopPropagation` wrapper is deleted (the cancel button is a structural sibling — no wrapper, plus a no-scroll pin); ONE highlight timer (clear the prior before rescheduling); an in-flight guard on `pollOnce` (a slow fetch must never revert adopted state); a shared core card-anchor-id helper used by BOTH grid and strip; `job-success` pinned in the per-kind `ToastViewport` pin; viewport `aria-live="polite"` pinned; `kindLabel("audio")` pinned.
- **Known-bad state avoided:** a tracking surface whose fixed tab order skips the strip before the composer — a keyboard operator tabs through chips/slots/prompt/Generate before ever reaching the strip, the exact floor violation the epic's accessibility section exists to prevent; plus a strip that silently misreports hidden running jobs as « en file d'attente ».
- **KEEP instructions (must survive re-derivation):** the overall architecture and its green tests — the live client's baseline-AT-server-render diff (first-snapshot silence, exactly-one toast per transition, silent 401/network degradation, render-time props adoption moving the baseline); the pure `toastForTransition` mapping; core view extensions (`startedAt`/`errorCode`/`paramsSummary`) with the named constants (`UI_POLL_INTERVAL_MS`, `JOB_STRIP_MAX_ROWS`, `CARD_HIGHLIGHT_MS`) and pure helpers (`runningElapsedLabel`, `kindLabel`, `paramsSummary`); the designed card anatomy (state icon + French label, aria-hidden shimmer with motion-reduce, aria-disabled scrim chips in permanent tab order, single money mapping, key_invalid key-glyph treatment, `id="generation-{id}"` anchor); strip anatomy (spinner ring/queue bars, elapsed label, mono cost, tertiary « Annuler » reusing `GenerationCancelButton`, running-first ordering, no aria-live); toast.tsx `job-success` kind; test idioms (fetch-mocked poll sequences, SSR anatomy pins, synthetic-anchor mounted scroll test).

## Review Triage Log

### 2026-10-04 — Review pass 1
- verdicts: 30 findings — high 0, medium 4, low 16, false 10, maybe-false 0
- findings:
  - `[medium]` `[bad_spec]` Strip placement/tab order (intent-alignment D1) — UX-DR18 floor puts the Job strip BEFORE the parameter chips; the diff renders chips+prompt bar first, strip after — spec amendment pins the page composition; re-derivation follows.
  - `[medium]` `[patch→folded]` Strip overflow counter mislabels hidden running rows (blind) — `localConcurrency: 10` (pg-boss-queue.ts:440) lets the 3-row cap hide RUNNING rows under « +N en file d'attente »; amendment pins a state-aware counter.
  - `[medium]` `[patch→folded]` Hidden scrim intercepts pointer events over media (blind) — opacity-0 still hit-tests; the invisible overlay blocks video controls at the media bottom; amendment pins pointer-events-none until revealed (group-hover/group-focus-within).
  - `[low]` `[reject]` Strip « Annuler » failure renders role=alert inside the strip (blind) — a failed cancel is a rare path; the smallest fix adds a public prop/callback to the cancel button; the inline French text feedback remains visible; recorded as accepted residual in Design Notes.
  - `[low]` `[patch→folded]` Done-card actions unreachable on touch (blind) — the article is not focusable so tap never triggers focus-within; amendment: `tabIndex={0}` per §4.3 « each card is a focusable article ».
  - `[false]` key_invalid treatment coupled to errorMessage non-null (blind) — the port's failed event REQUIRES plainMessage (generations.port.ts:32); every failed row carries errorMessage, the null case is unreachable.
  - `[false]` Poll payload trusted blind crashes the surface (blind) — a malformed element throws INSIDE the caught diff loop; `setCurrent` sits after the loop and is never reached; degradation stays silent (and the route returns our own typed, guarded-transition rows).
  - `[low]` `[patch→folded]` Stale in-flight poll reverts adopted state (blind) — amendment: in-flight guard on pollOnce.
  - `[low]` `[patch→folded]` Dead stopPropagation wrapper around strip Annuler (blind) — the cancel button is a sibling of the row button, clicks never reach goToCard; wrapper deleted.
  - `[low]` `[patch→folded]` Strip row accessible name unstructured / unspaced « image·Modèle » (blind) — spaced « type · model » pinned.
  - `[false]` paramsSummary renders [object Object] (blind) — schema field kinds are select/number only; values are strings/numbers by construction and validation.
  - `[low]` `[patch→folded]` Test gaps: no no-scroll-on-cancel pin, kindLabel("audio") unpinned (blind) — pins added in re-derivation.
  - `[low]` `[patch→folded]` Re-click highlight: stale timer strips the ring early; timers accumulate (blind) — single-timer reschedule pinned.
  - `[low]` `[patch→folded]` In-flight poll resolving after refresh adoption reverts state (edge) — grouped with the in-flight guard.
  - `[low]` `[patch→folded]` Overlapping pollOnce calls when fetch exceeds the interval (edge) — grouped with the in-flight guard.
  - `[false]` Malformed poll entry skips the baseline write → duplicate toasts every tick (edge) — requires a malformed payload from our own typed route; statuses come from guarded closed-vocabulary transitions.
  - `[false]` Non-ISO startedAt renders « En cours · NaN s » (edge) — startedAt is a timestamptz column ISO-ified at the port edge; non-ISO strings cannot reach the helper.
  - `[false]` paramsSummary null/object values (edge) — same refutation: select/number-only schema kinds.
  - `[medium]` `[patch→folded]` Overflow mislabel (edge) — grouped with the blind hunter row (same root cause).
  - `[low]` `[patch→folded]` Scrim rendered over a completed card whose signed URLs all failed (edge) — amendment: scrim only when outputs exist.
  - `[low]` `[reject]` Elapsed label freezes during repeated poll failures (edge) — during an outage nothing can update anyway; last-known state is the pinned degradation; a ticking timer adds motion for no data.
  - `[low]` `[patch→folded]` job-success toast treatment unverified (verification-gap) — the per-kind ToastViewport pin gains a job-success row (its distinct « Tâche »/success treatment can otherwise silently regress).
  - `[low]` `[defer]` Highlight ring CSS↔TS class coupling unverified (verification-gap) — classList assertions pass whether or not the CSS rule exists; closing needs the visual/e2e layer the repo lacks — recorded in `deferred`.
  - `[low]` `[patch→folded]` Dead stopPropagation wrapper (verification-gap other) — grouped with the blind hunter row.
  - `[false]` Poll endpoint contract untested (intent-alignment D2) — tests/generations-route.test.ts exercises the real route and pins the view shape; the diff deliberately leaves the route untouched.
  - `[low]` `[patch→folded]` Viewport aria-live announcement inherited, unpinned (intent-alignment D3) — a cheap `aria-live="polite"` viewport pin added.
  - `[low]` `[patch→folded]` Strip↔card anchor coupling tested against a synthetic node (intent-alignment D4) — a shared core anchor-id helper removes the duplicated literal.
  - `[false]` Elapsed cadence 3 s vs continuous tick (intent-alignment D5) — §4.9/§5.2 define the strip as a status echo; poll-adoption refresh is a defensible reading, indirectly pinned by the completed-transition test.
  - `[false]` Key-error scope narrower than « quota/provider-account error » (intent-alignment D6) — the adapter's closed taxonomy classifies only key_invalid as a key error; 402 insufficient balance is deliberately provider_error (adapter comments).
  - `[false]` Transient toast vs persistent notification (intent-alignment D7) — UX-DR12 defines v1 in-app notifications as toasts; a persistent surface is out of v1 scope.

### 2026-10-04 — Review pass 2 (re-derived code; loopback folds verified)
- verdicts: 32 findings — high 0, medium 6, low 17, false 9, maybe-false 0
- findings:
  - `[medium]` `[patch]` Re-clicking a DIFFERENT strip row leaves the prior card's ring indefinitely (edge) — the single-timer reschedule clears the prior removal; FIXED: `highlightedCard` ref removes the prior card's class on navigate-to-card (pinned: A→B click removes A's ring immediately).
  - `[medium]` `[patch]` The bounded read (newest 50) can drop an ACTIVE row once 50+ newer terminal rows exist — the running job vanishes from strip/grid and never announces (edge) — FIXED: core `mergeActiveGenerationRows` + adapter `listForUser` fetches newest-50 PLUS all active rows (bounded, deduped, newest-first); pinned in core tests (60 newer rows, oldest running still returned).
  - `[medium]` `[patch]` Page-level strip-before-composer order unpinned — reverting the composition stays green (verification-gap + intent-alignment D1/D8) — FIXED: real-page order assertion added in tests/empty-state.test.tsx (strip section before the composer's first chip).
  - `[medium]` `[carried]` `[patch→folded]` Counter wording vs the literal AC (blind BL14 + intent-alignment D4) — carried from pass 1 (same location, same claim): the fold stands; the intent-contract is read-only, the operative contract lives in the Code Map/Design Notes and its tests.
  - `[low]` `[patch]` The card never renders the format (kindLabel) and renders model+paramsSummary twice (blind BL1 + intent-alignment D7) — FIXED: primary model line = model + format, meta row = model + paramsSummary + cost + ★ (pins updated: format present, summary exactly once).
  - `[low]` `[patch]` runningElapsedLabel hardcodes « En cours » instead of the closed vocabulary (blind) — FIXED: branches build on `generationStateLabel("running")`.
  - `[low]` `[patch]` overflowLabel lacks the singular (« +1 autres tâches ») (blind) — FIXED: « +1 autre tâche » singular pinned.
  - `[low]` `[patch]` A poll resolving between render-time adoption and the baseline effect can revert adopted state (edge) — FIXED: both refs also written inside the render-time adoption block (idempotent, lint-disabled refs pattern).
  - `[low]` `[carried]` `[defer]` Highlight ring CSS↔TS coupling unverified (verification-gap + intent-alignment D6) — carried from pass 1; stays in `deferred` (needs the visual/e2e layer the repo lacks).
  - `[low]` `[reject]` paramsSummary drift ordering (a 4th+ rogue key empties the summary) (blind) — drift-to-empty is the documented conservative guarantee (« never render an unlabeled key »); the summary is decorative and drift is rare; changing it would weaken the pinned contract.
  - `[low]` `[reject]` The revealed scrim covers the video controls under it (blind) — inherent to the UX-DR7 scrim-at-media-bottom design; the chips are inert until Stories 3.2/3.3/3.4, which own resolving the tension when the actions become real.
  - `[low]` `[reject]` Strip rows lack a disambiguating excerpt (blind) — the AC and DESIGN.md §Job strip pin the exact row composition (label + type·model + cost, no excerpt); navigate-to-card disambiguates on the card.
  - `[low]` `[reject]` The highlight ring's manual classList can interplay with React className rewrites (blind) — cosmetic, 1.6 s window, only when a card's className prop changes mid-window; moving the ring into React state adds complexity beyond a direct correction.
  - `[low]` `[reject]` The card's « Clé » label is sr-only (blind) — the visible distinctness is carried by the key icon (a non-color channel, never color-only) plus the error color; the sr-only word names it for AT; no requirement demands visible text on the card.
  - `[low]` `[reject]` The mounted cancel pin selects the button by index (blind) — the SSR sibling-structure test already pins the invariant structurally; tightening adds no observable coverage.
  - `[low]` `[reject]` The route test does not pin the three new view fields (verification-gap other) — the route is a verbatim pass-through; the core test pins the fields at the nearest boundary (the reviewer's own note: coverage shape, not a gap).
  - `[low]` `[reject]` Design Notes sentence « statuses unknown at mount … treated like any transition » contradicts the code (edge, claim) — the fix is a spec-text edit, which triage rejects by rule; the implemented behavior (unknown ids announce nothing) is the coherent one, pinned by tests and the code comment, and the scenario is unreachable (in-tab launches arrive via props adoption, not the poll).
  - `[false]` No hour formatting ≥ 1 h (blind) — the worker's GENERATION_TIME_BOUND_MS (30 min) caps every run below an hour; the ≥ 60 min format is unreachable.
  - `[false]` Poll payload blind cast crashes/duplicates (blind + edge) — carried refutation from pass 1: a malformed element throws inside the caught diff loop; the route returns our own typed, guarded-transition rows.
  - `[false]` The toast dismiss button becomes the first Tab stop, breaking the floor (blind) — the viewport is a transient overlay whose dismiss control is intentionally Tab-reachable (UX-DR12 keyboard path); the UX-DR18 floor governs persistent page structure.
  - `[false]` The focusable article has no focus indicator (blind) — the global `:focus-visible` accent ring (globals.css:73) covers every interactive element including the article.
  - `[false]` The poll loop never pauses/backsoff (blind) — browsers throttle background timers to ≥ 1/min; the 3 s cadence is the named constant; outage retry cost is negligible.
  - `[false]` Hidden jobs unreachable from the strip (blind) — the AC prescribes exactly a non-interactive counter row; navigate-to-card applies to visible rows.
  - `[false]` Video notification = wording only, not a distinct surface (intent-alignment D2) — carried from pass 1 (UX-DR12 toast reading).
  - `[false]` Key-error scope narrower than the epic wording (intent-alignment D3) — carried from pass 1 (closed adapter taxonomy).
  - `[false]` Strip « Annuler » vs status-echo contradiction (intent-alignment D5) — carried: the AC-governs precedence is recorded in Design Notes since pass 0.
  - `[low]` `[carried]` Full-page tab order asserted only via a synthetic composer (intent-alignment D1) — carried into the FIXED page-order pin above.
  - `[low]` `[carried]` Integration surface narrower than the page-level ACs (intent-alignment D8) — its actionable core is the FIXED page-order pin; the remaining surface (fetch mocks, props-driven adoption) is the repo's established component-test idiom.

## Verification

**Commands:**
- `npm run test` -- expected: all suites green including the new strip/live pins.
- `npm run test:arch` -- expected: green, no new CALLER_EXCEPTIONS.
- `npm run lint` && `npm run typecheck` -- expected: clean.

## Auto Run Result

Status: done

### Summary of implemented change

Story 2.6 delivered the live tracking surface on Créer: a job strip (status echo, never a live region) at the TOP of the content area — BEFORE the composer, per the UX-DR18 tab-order floor (nav → pill → strip → chips → slots → prompt → Generate) — designed five-state generation cards (icon + French label, aria-hidden motion-reduce-dead shimmer, excerpt + model + format primary, meta row model + schema-labeled paramsSummary + mono cost + decorative ★, scrim action row of four aria-disabled buttons revealed on hover AND focus-within with pointer-events-none until revealed and outputs-only rendering, focusable article, key_invalid key-glyph treatment, single money mapping), a client poll/diff/toast owner over /api/generations (baseline at the server render, first-snapshot silence, exactly one toast per terminal transition, video-distinct wording, key_invalid → key-error toast, silent 401/network degradation, in-flight guard + stale-poll discard, aria-live="polite" viewport), a job-success toast kind, core view extensions (startedAt/errorCode/paramsSummary) with named constants and pure helpers, a bounded read that ALWAYS includes active rows, and a state-aware French-correct overflow counter.

### Files changed

- `src/core/jobs/generation.ts` — view extensions (startedAt/errorCode/paramsSummary), named constants (UI_POLL_INTERVAL_MS/JOB_STRIP_MAX_ROWS/CARD_HIGHLIGHT_MS), helpers (runningElapsedLabel/kindLabel/generationCardAnchorId/paramsSummary/ACTIVE_GENERATION_STATUSES/mergeActiveGenerationRows), active-row-guaranteed bounded listing.
- `src/adapters/persistence/generations.ts` — listForUser fetches newest-50 PLUS all active rows (parallel inArray query, status from the core constant).
- `src/components/generation-grid.tsx` — the designed five-state card (see summary).
- `src/components/job-strip.tsx` — NEW: strip rows, state-aware singular/plural overflow counter, navigate-to-card with ONE timer + prior-card cleanup, sibling « Annuler ».
- `src/components/generation-live.tsx` — NEW: poll/diff/toast client owning liveness, composer rendered between strip and grid.
- `src/components/toast.tsx` — job-success kind (« Tâche », role=status, success treatment).
- `src/app/(protected)/creer/page.tsx` — GenerationLive wraps ParameterChips (strip above composer, grid below).
- `src/app/globals.css` — .generation-card-highlight accent-ring rule.
- Tests: generation-core, generation-grid, job-strip (NEW), generation-live (NEW), empty-state (page-order pin), key-panel (per-kind job-success pin).

### Review findings breakdown

- Pass 1 (30 findings): 1 bad_spec (strip placement/tab order — spec amended, code re-derived), 3 medium patch→folded (overflow counter, scrim pointer-events, folded with the loopback), 13 low patch→folded, 10 false (refuted), 1 low defer (CSS↔TS coupling, in `deferred`), 2 low reject (accepted residuals).
- Pass 2 (32 findings, re-derived code): 4 medium patch (prior-card highlight leak, active-rows-dropped-by-bound, page-order unpinned, carried counter-wording row), 5 low patch (card format/duplication, elapsed literal, singular overflow, adoption ref window, page-order pin), 9 false, 12 low reject, 2 low carried defer — all patched entries fixed and re-verified.
- Rejected findings with reasons are recorded row-by-row in the Review Triage Log above.

### Follow-up review recommendation

TRUE — three medium entries were patched this pass. The specific unverified risk naming it: the adapter-side active-row guarantee (`listForUser` newest-50 + all-active query) has NO local test coverage — its suite is the TEST_DATABASE_URL-gated integration file, skipped in this run; only typecheck and the core-level `mergeActiveGenerationRows` pin (over a fake port) verify it. A gated integration run (or the follow-up review pass) should exercise the two-query merge against a real database.

### Verification performed

- `npm run test` — 506 passed / 8 skipped (0 failed), 53 files.
- `npm run test:arch` — 7 passed (no new CALLER_EXCEPTIONS; browser code imports core only).
- `npm run lint` — clean. `npm run typecheck` — clean.
- Matrix audit: all 8 I/O-matrix rows covered by tests that ran and passed (completion/video/failure/key_invalid toasts, first-snapshot silence, state-aware overflow, scroll+highlight incl. reduced-motion, elapsed labels incl. null startedAt).
- Diff judged at every pass (unified diff read in full; patches verified in source, not from reports).

### Residual risks

- `deferred` (frontmatter): the highlight ring's CSS↔TS class-name coupling has no automated check (needs the visual/e2e layer the repo lacks).
- A FAILED strip cancel renders the reused cancel button's inline role=alert inside the strip band (rare path, accepted residual in Design Notes).
- The adapter active-row merge is verified at core level only (DB-gated integration skipped locally) — the named follow-up risk.
- Strip elapsed labels advance at poll-adoption cadence (3 s) — the recorded status-echo reading.