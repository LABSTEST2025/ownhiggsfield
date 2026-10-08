# Epic 7 Context: Interface Without Overflows

<!-- Compiled from planning artifacts. Edit freely. Regenerate with compile-epic-context if planning docs change. -->

## Goal

The generation cards and the "voir" overlay must remain readable and fully operable at every width they actually render at — narrow cards must never clip, hide, or truncate away the cost or any action. The first test cycle showed that fixed, non-wrapping flex layouts in the card meta row and the overlay action bar overflow as soon as the card is narrow, which can make the cost and the Delete/project actions unreachable. This epic fixes both surfaces with responsive layout treatment while protecting the byte-identical pinned rendering tests that guard the UI.

## Stories

- Story 7.1: Card meta line without overflow
- Story 7.2: Overlay action bar without overflow

## Requirements & Constraints

- The card meta line (model · params · amount · ★ · project · Delete) must never overflow: allow wrapping or a two-line structure, truncate the params summary with an ellipsis, and keep the **amount always readable** — verified at the minimum card width of the grid (UX-DR21).
- The overlay action bar (Supprimer / download / vary / use as reference) must apply the same treatment: every action remains reachable and clickable at the minimum width — no cut-off actions (UX-DR22). Wrap or an overflow menu is acceptable, as long as no action is lost.
- The Créer job-strip meta row (which has no Delete chip and no project select) must remain unchanged unless the altered render is deliberately re-pinned (NFR-4 scope guard).
- Any change to the rendered output of chips or the action bar must be covered by **updating** the pinned rendering tests — they are never deleted to make a change pass (NFR-4).

## Technical Decisions

- The overflow risk lives in the card meta row and the overlay action bar, which currently lay out several fixed-size flex items (no wrap, all `shrink-0`, with the amount pushed right and the project select width-capped) — the fix is a wrapping/stacking layout, not removing elements.
- Rendered output of these surfaces is pinned by byte-identical rendering tests (established in the v1 card work). The workflow is: change the component → re-pin the new expected renders in the existing tests. Deleting or weakening pins is not an acceptable fix.
- Grid geometry that defines "minimum card width": Créer renders a 2-column media grid, Bibliothèque a 3-column grid; media keeps native ratio and is height-capped. The fix must hold at the narrowest card this produces, not only at default widths.

## UX & Interaction Patterns

- Card meta content is: model · params summary · cost (monospace, always visible) · favorite ★ · project select · Delete chip. The cost is primary money-truth display on the card — it is the one element that must never be sacrificed by the layout fix.
- Done-card actions (Télécharger · Variation · Utiliser comme référence · Voir) are real buttons in the permanent tab order, visible on hover and focus-within — never hover-only. Any restructuring of the overlay action bar must preserve this keyboard reachability.
- Overlay focus behavior (focus trapped while open, Escape returns focus to the originating card) must be preserved when touching the overlay bar.

## Cross-Story Dependencies

- Story 5.2 will change the parameter chips/forms to values taken from each model's real parameter surface, which feeds the params summary shown in the card meta line (longer and more varied values). The overflow fix must tolerate this, and the pinned tests will need re-pinning again after 5.2's changes land.
- Epic 6 (key balance/usage) requires usage counters to appear in the key panel **without crowding the generation cards** — this epic's card layout must stay lean; balance/usage belongs to the key surface, not the cards.
- NFR-4 makes this epic's acceptance jointly dependent on the pinned-test discipline established for the v1 card rendering; both stories' test updates follow the same rule.
