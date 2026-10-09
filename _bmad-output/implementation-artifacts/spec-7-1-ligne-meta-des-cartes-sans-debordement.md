---
title: 'Story 7.1 — Card meta line without overflow'
type: 'bugfix'
created: '2026-10-08'
status: 'done' # draft | ready-for-dev | in-progress | in-review | done
route: 'oneshot' # oneshot | dispatch — set by step-02's route gate after design
review_loop_iteration: 0 # incremented by step-04 before each review loopback
context: ['_bmad-output/implementation-artifacts/epic-7-context.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The generation-card meta row (model · params summary · cost · ★ · project select · Delete chip) is a non-wrapping flex row in which every element except the params summary is `shrink-0`; at the narrowest gallery card width (3-column Bibliothèque grid, ~380 px card) the row overflows, clipping the cost and the action controls — the operator can lose the billed amount (UX-DR21).

**Approach:** Make the meta row wrap gracefully instead of clipping: the row may flow onto a second line, `paramsSummary` stays truncated with an ellipsis, and the cost (monospace money label) must remain fully visible at the minimum card width. Re-pin any deliberately changed rendered output in the existing pinned rendering tests (NFR-4); keep the Créer job-strip rendering intact except for what is deliberately re-pinned.

## Boundaries & Constraints

**Always:** The cost (`view.moneyLabel` + optional ` · estimé`) stays fully readable at the minimum card width. `paramsSummary` truncates with an ellipsis rather than pushing other elements out. Pinned tests are updated, never deleted or weakened (NFR-4).

**Never:** Do not restructure the gallery-only project `<select>` (its `key` remount and pending-disable logic stay as-is), do not touch `ViewerOverlay`'s record panel select (separate control, out of scope), do not change `moneyLabel` formatting, and do not alter the Créer strip rendering beyond what the pins deliberately absorb.

</frozen-after-approval>

## Implementation Notes

- `src/components/generation-grid.tsx` — `META_CLASS` (line ~105: `"flex min-w-0 items-center gap-2 text-xs text-text-tertiary"`, no wrap) and the meta row JSX (lines ~355–415). Current overflow cause: all children `shrink-0` except the `min-w-0 truncate` params span; `MONEY_CLASS` (`ml-auto shrink-0 font-mono text-xs text-text`, line ~106) is pushed right. Gallery-only children: favorite `<button>` (`FAVORITE_BUTTON_CLASS`, `shrink-0`), native project `<select>` (`min-w-0 max-w-36 shrink-0`, `key={view.projectId ?? ""}` remount), Delete chip (`DELETE_CHIP_CLASS`, `shrink-0`). Strip (Créer) renders the same row but without select/delete/favorite-button (`generation-live.tsx:152` passes no handlers).
- Recommended fix shape: add `flex-wrap` (e.g. `flex flex-wrap` with row-gap) to `META_CLASS` and verify the money span can never be clipped (`shrink-0` already guarantees it once wrapping absorbs the pressure); confirm `paramsSummary`'s `min-w-0 truncate` still truncates under wrap. If any shared-class change would alter strip output in a way the strip pins don't tolerate, scope the change to the gallery variant or re-pin (NFR-4) — prefer keeping strip output byte-identical.
- `tests/generation-grid.test.tsx` — pin mechanism is SSR `renderToString` + `expect(html).toContain(...)` string assertions (no snapshot files; "re-pin" = edit assertions). Story 2.6 meta-row pins at lines ~139–170; strip byte-identical pins at ~461–560, ~711–830 (strip ★ decorative `shrink-0` span), ~820–965 (strip renders nothing assignment-related), ~966–1010 (no delete chip on strip). Run `npx vitest run tests/generation-grid.test.tsx` after edits; only touch assertions whose expected HTML genuinely changed.
- Minimum card width context: `GALLERY_GRID_CLASS` = `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3` (3 cols at desktop, 14 px gutters, ~380 px cards); the fix must hold there, not only at default widths.
- Verification: `npx vitest run tests/generation-grid.test.tsx` (all pins pass, updated where deliberately changed) plus lint/typecheck (`npm run lint`, `npx tsc --noEmit` or project equivalents). Manual: confirm at ~380 px card width no element overflows and the amount is visible; confirm Créer strip unchanged.

### Implementation log (2026-10-08)

- Change shipped: added `GALLERY_META_CLASS = \`${META_CLASS} flex-wrap\`` and scoped it to `variant === "gallery"` in `GenerationCard`'s meta row div. The Créer strip keeps the original `META_CLASS` → its rendered HTML is byte-identical, so NO pinned assertion needed re-pinning (verified: no pin asserts the meta-row container class; strip ★/select/delete pins untouched).
- Money visibility under wrap: `MONEY_CLASS` keeps `ml-auto shrink-0` — on a wrapped line it right-aligns and can never shrink; `paramsSummary`'s `min-w-0 truncate` still ellipsis-truncates under the wrapping row.
- Verification run: targeted card/live/viewer/page suites (151 passed), then full suite `npx vitest run` (982 passed, 10 skipped), `npm run lint` clean, `npx tsc --noEmit` clean.
- Sprint-status sync steps (in-progress / review) were skipped on explicit orchestrator instruction: `_bmad-output/implementation-artifacts/sprint-status.yaml` is owned by the orchestrator and must not be modified by this run.

### Implementation log (post-review patch)

- Review patch: added a Story 7.1 pin in `tests/generation-grid.test.tsx` (`flex-wrap` present on the gallery meta row, absent from the strip), added a Story 7.1 paragraph to the component's top docblock, and softened the `GALLERY_META_CLASS` comment (exact wrapped-line count depends on content length). Re-ran: `npx vitest run tests/generation-grid.test.tsx` (62 passed) and `npm run lint` (clean).
- Exact commands used during this story: `npx vitest run tests/generation-grid.test.tsx tests/generation-live.test.tsx tests/generation-viewer.test.tsx tests/bibliotheque-page.test.tsx tests/creer-page.test.tsx` (151 passed), `npx vitest run` (982 passed / 10 skipped, before the pin), `npm run lint`, `npx tsc --noEmit -p tsconfig.json`.
- Known accepted residual (NFR-4 frozen boundary): the Créer strip meta row still cannot wrap, so at very narrow strip widths it retains the clipping hazard this epic fixes for gallery cards. The story's AC deliberately keeps the strip rendering intact; any future strip fix must go through deliberate re-pinning.
- The ~380 px manual visual check was NOT performed (headless run, no browser); layout behavior rests on the CSS mechanics (flex-wrap + shrink-0 cost + min-w-0 truncate params) and the wrap pin. Worth eyeballing during a human walkthrough.

## Review Triage Log

| Finding | Verdict | Evidence |
|---------|---------|----------|
| No pin covers the deliberate gallery `flex-wrap` change (silent regression risk) | high | Real — verified: no test referenced `flex-wrap`/`GALLERY_META_CLASS`. PATCHED: added Story 7.1 SSR pin (gallery contains the wrapped meta class, strip contains the original class and no `flex-wrap`). |
| No behavioral check of "cost readable at min width" / "params still truncates" | low | Real but not SSR-testable — layout needs a browser. Mitigated by the wrap pin (CSS mechanics guarantee: `shrink-0` cost never shrinks; `min-w-0 truncate` params truncates). Manual ~380 px check recorded as pending in Implementation Notes for a human walkthrough. |
| `GALLERY_META_CLASS` comment overstated the exact wrap outcome | low | Real — under flex-wrap the wrapped-line count depends on content. PATCHED: comment reworded ("flow onto a following line"). |
| Strip retains its clipping hazard; residual unrecorded | low | Real — the AC deliberately freezes the strip. Recorded as accepted residual in Implementation Notes. |
| Component top docblock missing a Story 7.1 paragraph | low | Real — file documents every story at the top. PATCHED: paragraph added. |
| Ternary at call site instead of a `metaClassFor(variant)` helper | low | Rejected — `mediaClassFor` exists because it has several call sites; the meta class has exactly one. A helper adds indirection for nothing. |
| No recorded trigger to re-verify wrap once Story 5.2's longer params summaries land | low | Real future concern, not a defect of this change. DEFERRED (deferred-work.md). |
| Spec `status: 'in-progress'` stale during review | false | Workflow-defined sequencing: step-oneshot sets `done` only at Finalize, which happens now. |
| Verification numbers cited without exact commands | low | Real bookkeeping gap. PATCHED: exact commands recorded in Implementation Notes. |
| Spec + epic-context files untracked (durable record at risk) | false | Resolved by the commit step of this workflow: spec, epic-7-context, source and test are committed together; `sprint-status.yaml` is excluded (orchestrator-owned). |

## Auto Run Result

Status: done

### Summary of implemented change

Story 7.1 — the GALLERY generation card's meta row (model · params summary · cost · ★ · project select · Delete chip) now wraps (`flex-wrap` via a new `GALLERY_META_CLASS`, scoped to `variant === "gallery"`) instead of clipping: at the 3-column Bibliothèque grid's narrowest card (~380 px) the non-shrinking cost and the gallery-only controls flow onto a following line, `paramsSummary` keeps its `min-w-0 truncate` ellipsis, and the `ml-auto shrink-0` cost can never be clipped (UX-DR21). The Créer strip keeps its original single-line meta row — byte-identical rendering, so NO pinned assertion needed re-pinning (NFR-4); a new Story 7.1 SSR pin now guards the wrap (gallery carries the wrapped class, strip does not and contains no `flex-wrap` anywhere).

### Files changed

- `src/components/generation-grid.tsx` — new `GALLERY_META_CLASS` constant (`${META_CLASS} flex-wrap`) with a Story 7.1 comment; the meta-row div selects it for `variant === "gallery"` only; Story 7.1 paragraph added to the top docblock.
- `tests/generation-grid.test.tsx` — new `GenerationCard Story 7.1 pins (UX-DR21 meta-row wrap)` describe: gallery meta row contains `flex min-w-0 items-center gap-2 text-xs text-text-tertiary flex-wrap`; strip contains the original class and no `flex-wrap`.
- `_bmad-output/implementation-artifacts/epic-7-context.md` — compiled via the compile-epic-context subagent (new file).
- `_bmad-output/implementation-artifacts/spec-7-1-ligne-meta-des-cartes-sans-debordement.md` — this spec (new file).
- `_bmad-output/implementation-artifacts/deferred-work.md` — one new deferred entry (re-verify wrap after Story 5.2's longer paramsSummary values land).

### Review findings breakdown

- 10 findings triaged (blind-hunter only): high 1, low 6, false 2, deferred 1.
- Patched (4 groups): missing Story 7.1 wrap pin (high — silent-regression guard); overstated `GALLERY_META_CLASS` comment (low); missing Story 7.1 docblock paragraph (low); exact verification commands unrecorded (low).
- Deferred: 1 — re-verify the wrap behavior once Story 5.2's longer params summaries land (deferred-work.md, low/unverified).
- Rejected: ternary-vs-helper style nit (single call site; `mediaClassFor` is multi-use).
- False: stale `status: 'in-progress'` (workflow-defined sequencing; `done` set at Finalize); untracked artifacts (resolved by the commit step).

### Follow-up review recommendation

`true` — one high finding was patched (the missing wrap pin, now passing) and the ~380 px layout behavior has never been visually confirmed (headless run). A cheap human walkthrough (or `bmad-walkthrough`) of a Bibliothèque card at minimum grid width closes the residual.

### Verification performed

- `npx vitest run tests/generation-grid.test.tsx tests/generation-live.test.tsx tests/generation-viewer.test.tsx tests/bibliotheque-page.test.tsx tests/creer-page.test.tsx` — 151 passed (pre-pin).
- `npx vitest run tests/generation-grid.test.tsx` — 62 passed (post-pin, including the new Story 7.1 pin).
- `npx vitest run` — 983 passed, 10 skipped (post-pin full suite).
- `npm run lint` — clean. `npx tsc --noEmit -p tsconfig.json` — clean.
- Committed as `9c09a11` on `pi_branch` (baseline `19bd988`); `_bmad-output/implementation-artifacts/sprint-status.yaml` untouched (orchestrator-owned).

### Residual risks

- The ~380 px minimum-card-width behavior rests on CSS mechanics (flex-wrap + `shrink-0` cost + `min-w-0 truncate` params) and the SSR wrap pin — no browser-level visual check was performed; the exact wrapped-line count depends on content length.
- The Créer strip meta row still cannot wrap: at very narrow strip widths it retains the clipping hazard this story deliberately does NOT fix (frozen AC, NFR-4) — any future strip fix requires deliberate re-pinning.
- Story 5.2 will make `paramsSummary` longer and more varied; the wrap tolerance against those values is unverified until 5.2 lands (deferred-work entry).
