# Validation Report — Nova Studio Spine Pair

- **DESIGN.md:** `_bmad-output/planning-artifacts/ux-designs/ux-ownhiggsfield-pi-2026-10-01/DESIGN.md`
- **EXPERIENCE.md:** `_bmad-output/planning-artifacts/ux-designs/ux-ownhiggsfield-pi-2026-10-01/EXPERIENCE.md`
- **Run at:** 2026-10-02

## Overall verdict

**Rubric verdict:** Adequate — behaviorally consumable today, visually incomplete by explicit deferral. The behavioral spine is genuinely strong: the PRD journey maps 1:1 with a named protagonist, climax, and failure path; all 19 memlog entries are verifiably covered; every `{token}` reference and CAP/FR/AD citation resolves to a real, consistent definition. The pair fails clean source-extraction on the component-visual side: DESIGN.md §Components is an explicitly deferred scope list rather than a spec, the job strip (load-bearing in the Track flow) has no spec in either spine, and the Connect/Clés and Dépenses surfaces have no component patterns at all.

**Accessibility review shifts the picture on one point:** contrast was computed, not asserted — all locked text/status/accent pairs pass WCAG AA except one hard, math-confirmed failure (`text-tertiary #6B6B74`, 3.51:1 on surface in a 12–14 px body role). More broadly, the right commitments (focus ring, keyboard paths, alt strategy, aria-live) are stated as principles rather than mechanisms: each needs a one-to-three-line specification before story-dev can build it.

## Category verdicts

- Flow coverage — strong
- Token completeness — strong
- Component coverage — **thin**
- State coverage — adequate
- Visual reference coverage — strong
- Bloat & overspecification — strong
- Inheritance discipline — adequate
- Shape fit — adequate

## Findings by severity

Totals: **0 critical · 5 high · 14 medium · 16 low**

### Critical (0)

—

### High (5)

**[Component coverage]** Job strip has no spec in either spine (EXPERIENCE.md §2, §5.2)
Carries the Track behavior and the 10-concurrent-jobs story, yet appears in no component section — a story-dev building Créer/Track has nothing to extract.
Fix: add "Job strip" to both §Components and §4 (placement, density vs. grid, per-job status echo, overflow behavior at 10 concurrent).

**[Component coverage]** §Components delivers zero visual specs for the seven named components (DESIGN.md §Components)
Explicit deferral ("finalized at distillation"), not a silent drop — but every one of the seven lacks anatomy/color-usage/sizing/state-appearance. High for consumers building UI stories now; acceptable if distillation precedes story-dev.
Fix: commit the per-component visual rows (token references, not pixel restatements).

**[Accessibility]** text-tertiary #6B6B74 fails AA body-text contrast everywhere it appears (DESIGN.md Colors)
3.51:1 on surface, 3.25:1 on raised, 3.73:1 on app — assigned to metadata/placeholders at 12–14 px (not large-text-exempt).
Fix: lighten to #84848E (4.63:1 on raised / 5.01:1 on surface / 5.31:1 on app), or restrict #6B6B74 to non-text uses.

**[Accessibility]** Focus-visible ring claimed but not buildable — no geometry (EXPERIENCE.md §7 item 2)
No width, no offset, no exception list. Token choice right; geometry missing.
Fix: 2 px #D1FE17 ring, 2 px outline-offset, all interactive elements; inset variant on media; never remove outlines without this ring.

**[Accessibility]** Viewer has no focus-trap, Escape-to-close, or focus-return spec (EXPERIENCE.md §4.5)
v1 ships the viewer — in scope, not deferred.
Fix: opening moves focus to media/actions container; trapped while open; Escape closes and returns focus to originating card; defined order (media → actions → parameters).

Also high: **[Accessibility]** hover-action keyboard mechanism asserted, not specified (§6/§7) — pick the mechanism in §4.3 (focusable article with permanent tab order, or "Actions" menu button); **[Accessibility]** no alt-text strategy for the hero content itself (§4.3/§4.5/§4.1) — card alt = prompt excerpt + model + format; generated-content disclosure.

### Medium (14)

1. **[Token completeness]** text-tertiary #6B6B74 fails the spine's own 4.5:1 floor in its assigned role (DESIGN.md Colors) — lighten to ≈ #7E7E88 or re-scope the token.
2. **[Component coverage]** Connect/Clés surface has no component patterns (EXPERIENCE.md §4) — add a §4.8 "Key panel" behavioral block.
3. **[Component coverage]** Dépenses surface has no component or visualization definition (§5.5) — name the visualization and its states.
4. **[State coverage]** No loading/skeleton state pattern for any surface (§5) — one State Patterns row.
5. **[State coverage]** No offline/failed-fetch treatment (§5) — stale data browsable, single plain-French banner.
6. **[State coverage]** Filter/search no-match and gallery-emptied states unspecified (§5.4) — one row each.
7. **[Inheritance]** Balance-pill semantics conflate two AD-10 rules (§4.4) — "pill shows live provider balance per FR-3 (never persisted, per AD-10); Dépenses shows spend-to-date."
8. **[Shape fit]** Section order violation: Shapes precedes Elevation & Depth (DESIGN.md) — swap; retitle "Spacing" → "Layout & Spacing".
9. **[Accessibility]** Border #26262C fails 3:1 as interactive-element boundary (DESIGN.md Colors) — split border role; interactive elements get a higher-contrast resting boundary.
10. **[Accessibility]** Focus order within Créer unspecified (§6) — tab order: nav → pill → job strip → chips → slots → textarea → Generate.
11. **[Accessibility]** Reference slots have no keyboard file-selection path (§4.1) — per-slot "Ajouter" button.
12. **[Accessibility]** Viewer navigation has no v1 keyboard minimum (§4.5/§10) — state Escape+trap+return as v1 minimum (or pull arrows into v1).
13. **[Accessibility]** Video playback unspecified — controls/mute/autoplay rule (§4.5).
14. **[Accessibility]** aria-live politeness unspecified (§4.6) — polite + role="status" for completions; alert or card-as-primary for failures. Also: job-strip live updates need the "not a live region" rule (§5.2); grid semantic roles unspecified (§4.3/§5.4).

### Low (16)

CAP-3/5 shorthand (§8) · frontmatter schema deviations (DESIGN.md) · top-bar/Generate visual row (DESIGN.md) · balance-pill null fallback (§4.4) · Dépenses empty state (§5.5) · "spines win on conflict" rule absent (headers) · zero composition mockups · layout paragraph absent (DESIGN.md) · FR-13a/13b pairing (§2) · gray-on-accent guardrail Don't (DESIGN.md) · five card states icon+label sentence (§4.3) · low-balance warning icon+label restatement (§5.1) · queued/running shimmer aria-hidden (§4.3) · "non-essential transitions" classification (§6) · `lang="fr"` root attribute (§1) · French number formatting SR guardrail (§3).

## Reviewer files

- `review-rubric.md` — 8 categories, verdict strong×4 / adequate×3 / thin×1
- `review-accessibility.md` — 8 dimensions, math-computed contrast audit

---

*Report HTML twin: `validation-report.html`*
