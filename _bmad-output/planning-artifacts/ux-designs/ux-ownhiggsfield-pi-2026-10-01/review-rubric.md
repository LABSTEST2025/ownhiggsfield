# Spine Pair Review — Nova Studio

Workspace: `_bmad-output/planning-artifacts/ux-designs/ux-ownhiggsfield-pi-2026-10-01/`
Pair reviewed: `DESIGN.md` + `EXPERIENCE.md`, against `.memlog.md` and frontmatter sources (prd.md, addendum.md, SPEC.md, ARCHITECTURE-SPINE.md). Shape anchors: the three design examples + two experience examples + `references/design-md-spec.md`.

## Overall verdict

**Adequate — behaviorally consumable today, visually incomplete by explicit deferral.** The behavioral spine is genuinely strong: the PRD journey maps 1:1 with a named protagonist, climax, and failure path; all 19 memlog entries are verifiably covered; every `{token}` reference and CAP/FR/AD citation resolves to a real, consistent definition. The pair fails clean source-extraction on the component-visual side: DESIGN.md §Components is an explicitly deferred scope list rather than a spec, the **job strip** (load-bearing in the Track flow) has no spec in either spine, and the Connect/Clés and Dépenses surfaces have no component patterns at all — a story-dev consumer extracting components hits gaps it cannot resolve from the pair alone.

---

## 1. Flow coverage — **strong**

Checked: extracted the PRD "User journey (solo v1)" (6 steps: Connect, Create, Launch, Track, Collect, Review spend) and memlog journey decisions (entries 6–7: Tom / 22h47 / image journey adopted; video = same path, journey scope closed, 5-surface closure). Verified against EXPERIENCE.md §8.

- ✅ All 6 PRD journey steps present in §8, same order, same names (Connect → Create → Launch → Track → Collect → Review spend).
- ✅ Named protagonist ("Tom, créateur short-form. 22h47") with concrete stakes; numbered steps; explicit **climax beat** (step 5, gallery); failure-path variant present (failed job → plain-French cause → Relancer → « non débité »).
- ✅ Memlog's additional journey-specific decisions all landed: OpenRouter key + displayed balance (step 1), favorite model resumed from recent gallery (step 2), 9:16 + live recalc (step 2), 3 variants + tab close (step 3), in-app notification (step 4), 0,057 $ evening spend on dashboard (step 6).
- ✅ Video: explicit "same path, no dedicated journey" — defensible, consistent with memlog entry 7 and SPEC CAP-4 (image+video P0).
- ✅ ARCHITECTURE-SPINE AD-4 "binds journey steps 3–5" — numbering matches the PRD/EXPERIENCE journey (Launch/Track/Collect). Cross-spine journey numbering is coherent.
- ✅ First-connection: memlog journey scope explicitly closes a dedicated connection journey; EXPERIENCE folds it into step 1 ("first run only; then invisible") + empty state (§4.7) — consistent.

### Findings
- **low** Journey step 2 cites "CAP-3/5" — a shorthand not in the sources' ID vocabulary (CAP-3 = catalog/forms, CAP-5 = cost before/after). (EXPERIENCE.md §8, step 2.) *Fix:* write "CAP-3 + CAP-5 (FR-6, FR-8)".

---

## 2. Token completeness — **strong**

Checked: every frontmatter token in DESIGN.md and every `{path.to.token}` reference in both spines' prose, against `references/design-md-spec.md`. Verified hex presence, reference resolution, and contrast for load-bearing combinations.

- ✅ **No missing hex on color tokens — zero criticals.** All 14 color tokens carry hex values, and the body restates them identically (no frontmatter↔body drift found; `accent-contrast #0B0B0D` matches the "text on accent" rule).
- ✅ All 13 `{...}` references in EXPERIENCE.md (`colors.accent` ×3, `colors.app`, `colors.status-error`, `colors.status-warning` ×3, `colors.status-running`, `colors.status-success`, `typography.mono`, `motion.transitions`) resolve to DESIGN.md frontmatter by exact name.
- ✅ Contrast targets are stated (EXPERIENCE.md §7: ≥ 4.5:1 body, ≥ 3:1 large/UI boundaries) and status colors all pass against the locked surfaces (error `#F16A6A` ≈ 6.2:1 on surface; accent/on-accent very high).
- ✅ Frontmatter covers colors / typography / rounded / spacing / motion / components — no category missing.

### Findings
- **medium** `text-tertiary #6B6B74` fails the spine's own floor in its assigned role: ≈ 3.7:1 on app background `#0B0B0D` and ≈ 3.5:1 on surface `#131316`, but DESIGN.md assigns it to "metadata, placeholders" and the type scale bottoms out at 12px (body-size text per §7 needs ≥ 4.5:1). Downstream code mirrors the token as-is. *Fix:* lighten to ≈ `#7E7E88` (≥ 4.5:1) or re-scope the token to large/disabled-only text in the Notes column.
- **low** Frontmatter schema deviations from the design-md-spec: `typography` values are strings (spec expects objects with `fontFamily`/`fontSize`/…), `rounded` values are bare numbers (spec expects CSS dimensions, e.g. `"8px"`), `components.pending` is a prose string (spec expects component-name → token-object maps), and `description` is absent from DESIGN.md frontmatter (spec-required). A strict token resolver will choke or ignore these. *Fix:* restructure at the "finalize visual specs" step.

---

## 3. Component coverage — **thin**

Checked: extracted every component name used anywhere in either spine (prompt bar, parameter chips, generation card, balance pill, fullscreen viewer, toasts, empty state — the seven "pending" components — plus job strip, top bar, Generate button, typed reference slots, Relancer button, filters/search, projects, key list rows). Cross-checked against DESIGN.md §Components and EXPERIENCE.md §4.

- ✅ The seven v1 components have **real, rule-rich behavioral specs** in EXPERIENCE.md §4 (e.g. generation card: 5 named states, persistence-on-failure with 3 numbered requirements; prompt bar: 4 typed slots, drag/paste, per-model limits, incompatibility greying; balance pill: live semantics, mono figures, low-balance signal). Not one-word descriptions.
- ✅ Component names are identical between DESIGN.md and EXPERIENCE.md for those seven.
- ❌ **DESIGN.md §Components is not a visual spec.** It opens "Visual spec to be finalized at distillation" and then restates behavioral scope (anchored bottom, 5 states, hover actions…). No anatomy, no per-component color/sizing/state appearance — every downstream extraction of a component's *look* fails today. The deferral is explicit (not silently dropped), but the pair is status: draft and the contract is not yet extractable at the visual layer.

### Findings
- **high** **Job strip has no spec in either spine.** It carries the Track behavior ("running jobs are visible live inside Créer (job strip)", §2) and the §5.2 concurrency/parallel-jobs story (up to 10, live status each), yet it appears in no component section: no DESIGN.md visual row, no EXPERIENCE.md §4 behavioral entry (its rules are scattered in §5.2). A story-dev building Créer/Track has nothing to extract. *Fix:* add "Job strip" to both §Components and §4 (placement, density vs. grid, per-job status echo, overflow behavior at 10 concurrent).
- **high** **§Components delivers zero visual specs for the seven named components** ("finalized at distillation"). Every one of the seven lacks anatomy/color-usage/sizing/state-appearance that the design examples treat as the section's job. Severity is high for consumers building UI stories *now*; acceptable if distillation precedes story-dev. *Fix:* commit the per-component visual rows (token references, not pixel restatements).
- **medium** **Connect/Clés surface (IA #1) has no component patterns in §4.** Add-key flow (guided link), immediate test, test-in-progress/test-failure feedback, key list rows (last-4 display per FR-2), rename/delete — behavior exists only as a one-line IA row + journey step 1 + toast mention (§4.6). Same for the balance-not-exposed case. *Fix:* add a §4.8 "Key panel" behavioral block.
- **medium** **Dépenses surface (IA #5) has no component or visualization definition.** §5.5 gives the data contract (derived from rows, day buckets, AD-5/AD-10) but never says what the surface *is* — table? chart? Neither spine names a component for it. *Fix:* one §4 row or §5.5 sentence naming the visualization and its states.
- **low** Top bar and Generate button are used everywhere (nav model §2, economics §5.1) but have no visual spec row in DESIGN.md (accent-on-Generate is stated only as a Colors rule). *Fix:* fold into §Components when finalizing.

---

## 4. State coverage — **adequate**

Checked: walked every IA surface (§2: Connect/Clés, Créer, Track, Bibliothèque, Dépenses) against §5 State Patterns, §4.7, §3, and the money/reconciliation rules (AD-4/AD-5/AD-6), listing empty / cold-load / focus / error / offline / key-denied per surface.

- ✅ **Money and failure states — the product's core risk — are thoroughly covered**: failed/cancelled cards persist with cause + Relancer + billed flag (§4.3, §3); insufficient balance disables Generate with shortfall (§5.1); low-balance threshold warning (§5.1); stuck-job sweep to failed with « estimé » flag (§5.2); « estimé » cost flag when provider returns no figure (§4.5); key-revoked/quota errors distinct from job failures (§5.3); jobs survive tab close with exact-grid restore (§5.2).
- ✅ First-launch empty state defined from v1 with sample prompt (§4.7); delete-with-undo covered (§4.6, §5.4); error-type taxonomy for copy given in §3 with five register examples.
- ❌ No cold-load/loading pattern anywhere: no skeleton/suspense treatment for gallery grid, catalog, dashboard, or key list. The shadcn example treats this as a baseline state row. (EXPERIENCE.md §5.)
- ❌ No offline treatment for any surface (network drop while browsing, failed status poll). Jobs survive tab close, but the client-side degradation is unspecified.
- ❌ No search/filter no-match state for Bibliothèque (§5.4 defines filters/search but not their empty result), and no Dépenses empty state (no generations yet).
- ❌ No gallery-empty-beyond-first-launch state (e.g. all artifacts deleted).

### Findings
- **medium** No loading/skeleton state pattern for any surface (EXPERIENCE.md §5 has no cold-load rows). *Fix:* one State Patterns row: grid/catalog/pill skeletons, what renders while rows load.
- **medium** No offline/failed-fetch treatment (EXPERIENCE.md §5). *Fix:* one global row — stale data remains browsable, actions queued or disabled with a single plain-French banner; never silent.
- **medium** Filter/search no-match and gallery-emptied states unspecified (§5.4). *Fix:* one row each in State Patterns.
- **low** Balance pill when the provider exposes no balance (FR-3 "where exposed"; AD-2 `getBalance() → null`): §4.4 covers live updates and low-balance but not the null case. *Fix:* one clause — pill falls back to spend-to-date or hides with tooltip.
- **low** Dépenses empty state unspecified (§5.5). *Fix:* one row.
- *(not a finding)* Keyboard focus is covered as a floor (§7 items 1–2) rather than per-surface focus states — acceptable, the floor is concrete.

---

## 5. Visual reference coverage — **strong**

Checked: full inventory of visual-reference material in the workspace — `mockups/` (absent), `wireframes/` (absent), `imports/` (exists, **empty**), `.working/` (contains exactly `directions-1.html`, verified on disk and by content header: the A/B/C direction board with frozen invariants and the decision archive note).

- ✅ The single existing artifact (`.working/directions-1.html`) is linked inline where it matters: DESIGN.md header quote (as decision archive) and EXPERIENCE.md coverage checklist row 18 — both name what it illustrates (the A/B/C comparison that produced direction A). Content matches description.
- ✅ No orphans: nothing exists that the spines fail to reference; no unspecific references.
- ✅ Its invariants (colors, mono-for-numbers, scale, radii, transitions, shimmer) match DESIGN.md exactly — the archive and the spine agree.
- ⚠️ No composition mockups exist at all (no prompt-bar layout, no gallery grid, no viewer composition). For a desktop-only v1 with a novel bottom-anchored prompt bar, the composition is a real unknown downstream.

### Findings
- **low** The "spines win on conflict" rule over visual references is never stated. EXPERIENCE.md's header only says *upstream* spines win over this document; neither spine states the spine-over-mockup precedence rule the experience examples carry. Currently moot (no composition mockups), but the rule should be present before any mockup lands. *Fix:* one line in DESIGN.md header or EXPERIENCE.md §1: "On conflict between this pair and any mockup/wireframe, the spines win."
- **low** Zero composition mockups for the five surfaces. *Fix:* not required for the contract to hold, but generate the Créer composition before distillation — the bottom-anchored prompt bar + chips + job strip arrangement is currently decided nowhere.

---

## 6. Bloat & overspecification — **strong**

Checked: every section of both spines for pixel restatements of token values, source restatement, prose-where-table-fits, consumer-irrelevant sections, and decorative narrative.

- ✅ No pixel values beyond the locked token scale; sizes are stated once as tokens and referenced. No token restatement conflicts (body values match frontmatter exactly).
- ✅ No persona/FR/scope restatement: personas, KPI tables, roadmap, provider tables, backlog F-n mapping — none are copied in. EXPERIENCE.md cites CAP/FR/AD ids instead. The 19-entry memlog coverage checklist is traceability metadata, not narrative restatement — a consumer can skip it; it earns its place as a completeness proof (and it checked out 19/19).
- ✅ Prose earns its keep: Brand & Style carries real posture ("generated media is the hero"); the aphorisms ("Silence about money is a bug, not a default", "reproducibility is a decision, not a nicety") each bind to a committed rule, not decoration.
- ✅ EXPERIENCE.md stays behavioral; §9 is three bullets, not a mood board. No editorial voice drifting into product-copy territory (French strings are correctly flagged as product content).
- ✅ Tables used where tabular (IA, Colors, components, coverage); §5's per-surface prose is appropriately short.

### Findings
- *(none — nothing rises to a finding)*

---

## 7. Inheritance discipline — **adequate**

Checked: frontmatter source paths resolve on disk; all CAP-x / FR-x / AD-x names verbatim against sources; glossary/terminology identical across spines; component names identical across sections; all EXPERIENCE.md token references resolve to DESIGN.md tokens by name.

- ✅ All 4 source paths in both frontmatters resolve to real files (verified).
- ✅ Every CAP id used (CAP-1…CAP-8) and every FR id (FR-1, FR-3, FR-4, FR-6, FR-8, FR-9, FR-10, FR-13, FR-13a, FR-13b, FR-14) exists verbatim in SPEC.md / PRD.md; every AD id (AD-3, AD-4, AD-5, AD-6, AD-10) exists verbatim in ARCHITECTURE-SPINE.md; quoted AD rules are faithful (e.g. "billed flag is the only displayed truth" = AD-6; "polling from the row, never provider APIs" = AD-4; adapter schema as single validation authority = AD-10/CAP-3).
- ✅ No glossary exists in either spine (spec doesn't require one); terminology is nonetheless consistent: surface names ("Connect / Clés", "Créer", "Track (suivi)", "Bibliothèque / Galerie", "Dépenses") used identically; the five state names ("file d'attente / en cours / terminé / échoué / annulé") map cleanly to the AD-4 state machine (`queued → running → completed | failed | cancelled`).
- ✅ Component names identical across both files and across sections within them (the seven shared names); all `{token}` references resolve (see §2).
- ✅ Memlog decisions are adapted, not blindly copied, where sources evolved them — « crédits remboursés » (memlog 10) correctly became « remboursé »/« non débité » under the no-markup/$ normalization; "il manque 4… unités" resolved to $.

### Findings
- **medium** Balance-pill semantics conflate two different AD-10 rules: §4.4 says the pill (which shows *key balance*, FR-3, via `getBalance()`) carries "'spend to date' semantics per AD-10 — never a derived 'remaining'". AD-10's spend-to-date rule governs *spend surfaces* (Dépenses), not the FR-3 provider balance read; a literal implementation could render the pill as spend-to-date instead of provider balance, contradicting FR-3. The anti-drift *intent* is right; the attribution is wrong. (EXPERIENCE.md §4.4.) *Fix:* "pill shows live provider balance per FR-3 (never persisted, per AD-10); Dépenses shows spend-to-date, never a derived remaining."
- **low** Track's IA row cites "CAP-4, FR-13a" (EXPERIENCE.md §2, surface 3): the in-app *completion notification* that defines Track belongs to FR-13b's in-app portion (correctly cited as FR-13b in §5.2); FR-13a is failure surfacing. Both ids are real; the pairing on the surface row is off. *Fix:* cite "CAP-4, FR-13b (in-app portion), FR-13a".
- **low** "CAP-3/5" shorthand (§8 step 2) — see finding under §1.

---

## 8. Shape fit — **adequate**

Checked: DESIGN.md body section order against the canonical sequence (Brand & Style → Colors → Typography → Layout & Spacing → Elevation & Depth → Shapes → Components → Do's and Don'ts); EXPERIENCE.md required defaults, defensible drops, and required-when-applicable triggers.

- ✅ **EXPERIENCE.md**: all required defaults present and in order — Foundation (§1), Information Architecture (§2), Voice and Tone (§3), Component Patterns (§4), State Patterns (§5), Interaction Primitives (§6), Accessibility Floor (§7), Key Flows (§8). Nothing dropped. **Inspiration & Anti-patterns** present (§9) — correctly triggered (memlog shows Higgsfield as reference register and the aggregator/playground reject). **Responsive & Platform** omitted — defensible: desktop-only is an explicit recorded decision restated in §1 ("no responsive fallback specified for v1"). Invented sections earn their place: §10 Open Items converts the memlog OPEN QUESTION + 5 NOTE FOR UX into tracked deferrals with v1-partial coverage noted.
- ✅ **DESIGN.md**: starts Brand & Style → Colors → Typography correctly; Components before Do's and Don'ts correctly. Motion (invented section) earns its place — it carries locked user decisions (transitions, shimmer scope, reduced-motion) with matching frontmatter tokens.
- ❌ **Elevation & Depth and Shapes are swapped** in DESIGN.md: file order is … Typography → Spacing → **Shapes** → **Elevation & Depth** → Motion …; canonical order is Layout & Spacing → **Elevation & Depth** → **Shapes** → Components. Both sections are present, so order is locked and currently violated.
- ⚠️ The spacing section is headed "Spacing — locked" rather than "Layout & Spacing" and contains no layout narrative (margins, grid columns, content width). For a desktop web app the absence of any layout/margins rule is a real (if small) hole — the media-grid gutter is the only layout token.

### Findings
- **medium** Section order violation: Shapes precedes Elevation & Depth (DESIGN.md). *Fix:* swap the two sections; retitle "Spacing" → "Layout & Spacing" (or add a minimal layout paragraph: content max-width, page margins).
- **low** No layout/margin rules anywhere in DESIGN.md — spacing covers gaps between elements but not page-level composition (this compounds the missing composition mockups, §5). *Fix:* one short paragraph in Layout & Spacing.
- *(no finding)* Dropping `description` from frontmatter is a spec deviation (logged under §2/token completeness as low), not a shape-fit issue.

---

## Mechanical notes

- **Mermaid syntax** (EXPERIENCE.md §2 flowchart): valid — dotted labeled link `-.derived from.->`, bracketed labels with `/`, accents, and em dashes all parse. Node ids unique. No issues.
- **Token reference resolution**: 13 references in EXPERIENCE.md, all resolve to DESIGN.md frontmatter by exact path. DESIGN.md prose uses no `{ref}` syntax (values restated inline) — legal per spec; verified zero drift between frontmatter and body.
- **Frontmatter completeness**: both spines have name/type/status/created/updated/sources. Deviations from `design-md-spec.md`: typography as strings (not objects), rounded as bare numbers (not CSS dimensions), `components` as a prose "pending" string (not a token map), missing `description` in DESIGN.md. All low, fixable in one pass.
- **Cross-references**: all internal §-references in EXPERIENCE.md (§5, §7, §10, §4.3, §4.7, §5.1…) point to existing sections; the `./DESIGN.md` link resolves.
- **Memlog coverage claim** ("19/19 covered or explicitly deferred — 0 silently dropped"): independently verified against `.memlog.md` — exactly 19 entries exist and each maps to a real spine location; the two classification calls (entry 1 as process-not-product decision; entry 8/18/19 owned by DESIGN.md) are correct.
- **Visual reference inventory**: `mockups/` — absent; `wireframes/` — absent; `imports/` — present, empty; `.working/directions-1.html` — present, verified, content matches both spines' description of it.
- **Sources resolution**: all four frontmatter source paths resolve on disk in both spines.
- **Contrast spot-check** (computed, not asserted): `#A0A0A8` on `#0B0B0D` ≈ 7.5:1 ✅; `#F16A6A` on `#131316` ≈ 6.2:1 ✅; `#D1FE17` with `#0B0B0D` text ✅; `#6B6B74` on `#0B0B0D` ≈ 3.7:1 / on `#131316` ≈ 3.5:1 — fails the spine's own 4.5:1 body-text floor (see §2 finding).

---

### Finding count summary

| Severity | Count | Findings |
|---|---|---|
| critical | 0 | — |
| high | 2 | Job strip unspecced in both spines; §Components delivers no visual specs (explicit deferral) |
| medium | 9 | text-tertiary contrast; frontmatter schema deviations; Connect/Clés components; Dépenses visualization; loading states; offline states; filter/empty states; pill semantics conflation; section order |
| low | 8 | CAP-3/5 shorthand; FR-13a/13b pairing; spines-win rule absent; no composition mockups; balance-null fallback; Dépenses empty state; top-bar/Generate visual row; layout paragraph absent |

Overall: **0 critical · 2 high · 9 medium · 8 low**. No silent drops anywhere; every gap is either explicitly deferred or flaggable in one pass. The pair is safe to consume for architecture and behavioral stories now; component-visual extraction must wait for the distillation step the spines themselves schedule.
