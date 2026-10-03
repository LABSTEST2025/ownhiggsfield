---
title: 'Story 2.3 — Estimation de coût live dans le bouton Générer'
type: 'feature'
created: '2026-10-03'
status: 'done'
baseline_revision: '051aa9513df16f008b32bbc831c3e595843cf601'
review_loop_iteration: 0
followup_review_recommended: true # two medium patch entries this pass — see Auto Run Result
context:
  - '_bmad-output/implementation-artifacts/epic-2-context.md'
  - '_bmad-output/planning-artifacts/architecture/architecture-ownhiggsfield-pi-2026-10-01/ARCHITECTURE-SPINE.md'
warnings: []
deferred: []
---

<intent-contract>

## Intent

**Problem:** Créer shows parameter chips (Story 2.2) but no price: the operator cannot see what a launch will cost before firing it (FR-8, CAP-5 — every generation shows an estimate before launch). No estimator exists in the codebase, and the Generate button of UX-DR15 does not exist.

**Approach:** One pure core estimator — `src/core/cost/estimate.ts`, the sole place estimation math lives (AD-5) — computes the estimate from the already-client-side `CatalogModelRow.priceMicroUsd` × the effective parameters, on every chip change (< 500 ms, no network). The Generate button renders the live estimate inside itself in mono French formatting, disables with a French shortfall when the estimate exceeds the live balance (reusing the Story 1.4 balance read path), and shows a non-blocking low-balance warning. The enqueue-time freeze (`estimated_cost`/`priced_at` on the `generations` row) is pinned as the immutable `FrozenEstimate` DTO now; the actual write lands with Story 2.5's launch transaction (AD-5 sole-writer — no write path exists before the row does).

## Boundaries & Constraints

**Always:**
- `src/core/cost/estimate.ts` is the ONLY module containing estimation math (AD-5 sole-writer discipline); every consumer (chips bar now, Story 2.5 enqueue later) calls it — never re-derives the price.
- Money is `MicroUsdInt` end to end; formatting happens only at the UI edge via `formatUsd` (French comma decimal, non-breaking space before $). Never « ≈ », never a credits unit, currency always $.
- Balance comparison reuses the Story 1.4 read path verbatim: `balanceSnapshotAction` → core `balanceSnapshot`; the low-balance threshold is the named core constant `LOW_BALANCE_THRESHOLD_MICRO_USD` — never a re-declared copy.
- Warning states follow the accessibility floor: icon + French label + `status-warning` color (never color-only).
- All operator-facing copy in French; the button visual follows DESIGN.md §: accent background, accent-contrast text, 13 px / 600, radius 8, 8/14 padding; live cost inside in mono at lower opacity, same color.

**Never:**
- No launch path, no pg-boss enqueue, no `generations` table, no `estimated_cost`/`priced_at` DB columns (Story 2.5 owns the row + the same-transaction insert; this story only pins the `FrozenEstimate` DTO).
- No provider/network call for estimation — the estimate is pure math over already-synced catalog data present in client props.
- No gating on parameter validity (Story 2.2's chip flagging stays informational; pre-enqueue validation is Story 2.5).
- No prompt bar, reference slots, or launch button wiring (Story 2.4/2.5).
- No real provider keys or key-shaped strings in fixtures (CI grep).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Chip change recalc | any param change (model, ratio, duration, output count) | `estimateGeneration` recomputed synchronously from the selected row's price × effective `output_count`; button label updates in < 500 ms (pure, no network) | none expected |
| Priced model, balance covers job | `priceMicroUsd` set, estimate ≤ balance | enabled button « Générer · 0,019 $ » (mono, formatUsd) | — |
| Estimate exceeds balance | estimate > balance micros | button disabled, shows the shortfall « il manque 4 $ » (formatUsd of estimate − balance) | — |
| Low balance, job covered | balance < `LOW_BALANCE_THRESHOLD_MICRO_USD` but ≥ estimate | button stays enabled; warning near the button: ⚠ + « Solde bas » in status-warning | — |
| Unpriced model | `priceMicroUsd: null` (video rows today) | button disabled, « Prix indisponible » | — |
| Balance not comparable | BalanceView `unavailable` / `not-exposed` / `no-key` | no gating possible — button enabled with the estimate only (the pill carries the balance state signal) | refresh loop retries, keeps last view |
| Estimate freeze contract | enqueue-time consumer (Story 2.5) | `FrozenEstimate { estimatedCost: MicroUsdInt; pricedAt: Date }` pinned immutable in core/cost — the row write happens only in 2.5's transaction | — |

</intent-contract>

## Code Map

- `src/core/shared/micro-usd.ts` -- READ. `microUsd`, `microsToUsd`, `formatUsd` (French narrow-symbol). Estimator output type + the only formatter.
- `src/ports/catalog.port.ts` -- READ. `CatalogModelRow` (carries `priceMicroUsd: MicroUsdInt | null` — already in client props of the chips), `ParameterSchema`. No edit.
- `src/core/providers/validate.ts` + `src/components/parameter-chips.tsx` -- READ/EDIT. Chips already compute `effectiveParams` (defaults filled) and the selected `CatalogModelRow` each render; the generate bar mounts inside this tree. Header comment currently says "No Generate button (Stories 2.3–2.5)" — update. Public props contract (`models`/`schemas`/`initialValues`) unchanged.
- `src/components/balance-pill.tsx` -- READ. House idiom to copy: `startBalanceRefreshLoop` (exported, injectable `fetchView`/`onAdopt`, visibility-gated, single-flight, 60 s) + `balanceSnapshotAction` import. Reuse, do not duplicate the logic.
- `src/app/actions/keys.ts` -- READ. `balanceSnapshotAction(): Promise<ActionResult<BalanceView>>` — the only balance read path (AD-8 server-only money).
- `src/core/keys/balance.ts` -- READ. `LOW_BALANCE_THRESHOLD_MICRO_USD = 1_000_000` (1,00 $) and the closed `BalanceView` vocabulary (`no-key | value | not-exposed | unavailable`); `value` carries `micros` + `lowBalance`.
- `src/core/cost/estimate.ts` -- NEW. `estimateGeneration(model: CatalogModelRow, params: Record<string, unknown>): { kind: "priced"; micros: MicroUsdInt } | { kind: "unpriced" }` — pure; per-output price × integer `output_count` (missing/non-integer count = 1); ratio/duration do NOT scale (P0 basis decision; `rawPricing` retained on rows for Story 2.7 reconciliation). Also pins `FrozenEstimate { estimatedCost: MicroUsdInt; pricedAt: Date }` (AD-5 enqueue-time write lands in Story 2.5).
- `src/components/generate-button.tsx` -- NEW client component. Props: the estimate result (+ nothing else). Owns the balance refresh loop (copied idiom) and renders per the I/O matrix: accent button with mono cost inside / disabled + shortfall / low-balance warning line. `type="button"`, NO onClick — launch arrives with Story 2.5 (decision: enabled-but-inert is acceptable mid-epic; recorded in Design Notes).
- `tests/micro-usd.test.ts`, `tests/balance-pill.test.tsx` -- READ. Test idioms: pure-function matrix; `renderToString` SSR pins + injected `fetchView` for the loop (never calling the real action in tests).
- `tests/cost-estimate.test.ts`, `tests/generate-button.test.tsx` -- NEW. Estimator matrix + freeze DTO pin; button label/gating/warning matrix per the I/O table (shortfall text, low-balance warning, unpriced, balance-unavailable, mono class, no « ≈ », no credits unit).
- `tests/parameter-chips.test.tsx` -- EDIT if the chips SSR pin asserts the whole subtree (the new bar must not break existing pins; extend only to cover the mounted button presence).

## Tasks & Acceptance

**Execution:**
- `src/core/cost/estimate.ts` -- NEW: pin the closed estimate result, the pure `estimateGeneration` (per-output basis, `output_count` multiplier, unpriced tolerance) and the immutable `FrozenEstimate` DTO BEFORE any UI code. -- File-first single definition (AD-2 discipline; the sole-writer module AD-5 names).
- `src/components/generate-button.tsx` -- NEW: client button with the balance refresh loop (injected `balanceSnapshotAction`), label economics « Générer · X $ », shortfall disable, low-balance warning, unpriced/balance-unavailable fallbacks. -- The observable surface of this story.
- `src/components/parameter-chips.tsx` -- EDIT: mount `GenerateButton` under the chips/messages (selected row + effective params feed `estimateGeneration`); update the stale header comment. -- Smallest integration point without lifting 2.2's state contract.
- `tests/cost-estimate.test.ts` + `tests/generate-button.test.tsx` (+ `tests/parameter-chips.test.tsx` pin extension) -- NEW/EDIT: full I/O matrix + unit pins of extracted helpers. -- Fixture-free pure tests; injected fetch loop (house idiom).
- `npm run test:arch` + `npm run lint` + `npm run typecheck` -- keep green (client components importing core/actions follow the balance-pill precedent — no new architecture exception expected). -- Hexagonal boundary + conventions.

**Acceptance Criteria:**
- Given any chip change, when the parameter updates, then the button label shows the recomputed « Générer · X $ » synchronously (pure core call, no network) in mono French formatting — comma decimal, non-breaking space before $, never « ≈ », never a credits unit.
- Given an estimate exceeding the live balance, when the button renders, then it is disabled and shows « il manque X $ ».
- Given a balance below `LOW_BALANCE_THRESHOLD_MICRO_USD` but covering the job, when the button renders, then a ⚠ + « Solde bas » warning shows near it in status-warning without disabling.
- Given the estimate freeze contract, when Story 2.5 enqueues, then it consumes the pinned `FrozenEstimate` DTO (immutable, `pricedAt`); no other module performs estimation math (type/grep pin).

## Spec Change Log

## Review Triage Log

### 2026-10-03 — Review pass
- verdicts: 27 findings — high 0, medium 4, low 12, false 11, maybe-false 0
- findings:
  - `[false]` `[reject]` (blind) zero-price model renders « 0 $ » enabled — correct product behavior for a free model; the strict-`null` check is the typed contract, nothing breaks.
  - `[low]` `[reject]` (blind) formatUsd rounds sub-milli micros and display can disagree with the frozen micros — display rounding is inherent; a < 0,001 $ model is not met in everyday use; the stored micros stay exact for 2.5.
  - `[false]` `[reject]` (blind) mixed precision uncited — UX-DR15's own goldens (« 0,057 $ », « 12,40 $ ») plus the AC's « il manque 4 $ » license exactly this mixed precision.
  - `[low]` `[reject]` (blind) NBSP pin normalized by `replace(/\s/g)` — Intl fr-FR is the sole separator source and the normalization is the pre-existing Story 1.4 idiom; a separator regression would be an ICU change, not a code change.
  - `[low]` `[reject]` (blind) aria-live warning conditionally mounted — the warning is persistent browsable content (icon + label, never color-only as pinned); live-region semantics are beyond the spec's accessibility floor; restructuring adds complexity.
  - `[false]` `[reject]` (blind) estimate === balance unpinned — the spec matrix pins "estimate ≤ balance → enabled"; the code implements exactly that.
  - `[low]` `[patch]` (blind) AD-5 grep pin walks only src/app + src/components — extended to also walk src/core (excluding src/core/cost) so a price re-derivation in core outside cost is caught; ports stay excluded (type-definition site).
  - `[false]` `[reject]` (blind) `@/core/keys` import unverified — typecheck and the passing tests prove the re-export (`src/core/keys/index.ts:23,25`).
  - `[medium]` `[patch]` (blind) button-side balance adoption untested — grouped with verification-gap V1; fixed by an effect-executing happy-dom test mounting the real component.
  - `[false]` `[reject]` (blind) hydration flash unspecified — the pre-fetch enabled state is the spec's pinned not-comparable branch and matches the Story 1.4 pill idiom exactly.
  - `[low]` `[patch]` (blind) weak `toContain("disabled")` pin in the chips test — replaced with the `disabled=""` attribute pin used elsewhere.
  - `[false]` `[reject]` (blind) ≈/credits check missing at chips integration — the chips-bar SSR render includes the button, where the pin lives; formatUsd callers are the only money text in the bar.
  - `[low]` `[reject]` (blind) missing trailing newlines — lint and typecheck are green; no house rule enforces EOF newlines.
  - `[false]` `[reject]` (blind) spec status inconsistent with diff maturity — the workflow-owned frontmatter had already advanced to in-review at triage time; stale snapshot.
  - `[low]` `[reject]` (edge) price×count overflows MAX_SAFE_INTEGER — requires a > $2.25 M-per-output catalog price with count 4; the sync edge degrades non-integer conversions to null and the schema bounds count; unreachable in practice.
  - `[false]` `[reject]` (edge) undefined (not null) price crashes the render — `CatalogModelRow.priceMicroUsd` is typed `MicroUsdInt | null` and every producer (Drizzle store, adapters) emits null; an untyped undefined cannot reach the estimator through any typed caller.
  - `[low]` `[reject]` (edge) sub-milli estimates display « 0,00 $ » — grouped with the blind rounding finding: < 0,001 $ per-output prices are not met in everyday use; a clamp adds branch complexity for a display-only edge.
  - `[medium]` `[patch]` (edge) whole-dollar formatter change silently hits the Story 1.4 pill — grouped with verification-gap V2; fixed by a whole-dollar pill pin.
  - `[medium]` `[patch]` (verification-gap, pre-verified) GenerateButton effect wiring never executed by any test — fixed by an effect-executing test (happy-dom environment, real mount, mocked action adopting a value view) asserting the real component gates (disabled shortfall) after adoption.
  - `[medium]` `[patch]` (verification-gap, pre-verified) shared formatUsd whole-dollar output change unpinned at the pill — fixed by one whole-dollar balance-pill fixture pin.
  - `[low]` `[patch]` (verification-gap) grep-pin scope note — same fix as the blind grep-scope finding above.
  - `[low]` `[reject]` (verification-gap) trailing newline note — same rejection as the blind finding above.
  - `[low]` `[patch]` (verification-gap) weak `toContain("disabled")` note — same fix as the blind weak-pin finding above.
  - `[false]` `[reject]` (intent-alignment) freeze AC (estimated_cost/priced_at) not implemented — deliberate staging per the epic's own dependency order (Story 2.5 owns the enqueue + the generations row; AD-5 sole-writer has no write path before the row exists); the diff pins the FrozenEstimate DTO and the spec records the split.
  - `[low]` `[reject]` (intent-alignment) < 500 ms latency argued, not measured — the estimate is a pure synchronous function over client props with no network; the bound is met by construction and measuring it adds machinery for a trivially-satisfied property.
  - `[false]` `[reject]` (intent-alignment) inert button is a gloss beyond the epic — recorded decision in the spec's Design Notes; the launch transaction is Story 2.5's surface by the epic's story order.
  - `[false]` `[reject]` (intent-alignment) unpriced/balance-unavailable states overshoot the epic ACs — defensive completeness under CAP-5 ("no money question ever left open"); they are additive, tested, and don't contradict any AC.

## Design Notes

- **Pricing basis (P0 decision):** `priceMicroUsd` is per output unit — OpenRouter `pricing.image` is per-image (verified in Story 2.2 fixtures); WaveSpeed's payload price is treated as per-output (assumed shape, To-verify at first live sync). Ratio/duration do not scale the P0 estimate; the verbatim `rawPricing` stays on the row for Story 2.7's reconciliation. A future basis change is a one-module edit (sole-writer payoff).
- **Balance duplication:** the button runs its own 60 s `startBalanceRefreshLoop` (same as the pill) — two loops per Créer page, accepted for the solo spec; consolidation is not scheduled (Stories 2.4/2.5 restructure the bar anyway).
- **Inert button:** clicking Générer does nothing until Story 2.5 — no toast, no fake progress. The AC's disabled states (shortfall/unpriced) are already observable; the click wiring is 2.5's launch transaction.
- Golden label examples: `Générer · 0,019 $` · `Générer · il manque 4 $` · `⚠ Solde bas` · `Prix indisponible`.

## Verification

**Commands:**
- `npm run test` -- expected: all suites green, incl. the new cost-estimate + generate-button matrices.
- `npm run test:arch` -- expected: green (no new boundary exception).
- `npm run lint && npm run typecheck` -- expected: clean.
- `npm run dev` + Créer with an active key and a synced catalog -- expected: chips row followed by the accent Generate button showing « Générer · X $ »; changing output count updates it immediately; with a drained test balance the button disables with « il manque X $ ».

## Auto Run Result

Status: done

### Summary

Story 2.3 delivered: the sole AD-5 estimator (`src/core/cost/estimate.ts` — pure `estimateGeneration` per-output price × positive-integer output_count, unpriced tolerance, immutable `FrozenEstimate` DTO pinned for Story 2.5's enqueue transaction) and the Generate button economics (`src/components/generate-button.tsx` — live « Générer · X $ » inside the accent button, disabled shortfall « il manque X $ », non-blocking ⚠ « Solde bas » warning, « Prix indisponible » fallback, balance gating via the shared Story 1.4 refresh-loop read path, inert until Story 2.5). Mounted under the Story 2.2 chips (`src/components/parameter-chips.tsx`); `formatUsd` extended to sub-cent (3-decimal) and whole-amount display to hit the spec goldens (Story 1.4 goldens unchanged and re-pinned).

### Files changed

- `src/core/cost/estimate.ts` -- NEW: sole estimator + `EstimateResult` + `FrozenEstimate` (AD-5).
- `src/components/generate-button.tsx` -- NEW: button economics (pure `generateButtonModel` matrix, view-injected display, client wrapper with the shared balance loop).
- `src/components/parameter-chips.tsx` -- EDIT: mounts `GenerateButton`, feeds selected row + effective params to `estimateGeneration`.
- `src/core/shared/micro-usd.ts` -- EDIT: `formatUsd` fraction-digit policy (0/2/3) for the spec goldens.
- `tests/cost-estimate.test.ts` -- NEW: estimator matrix, FrozenEstimate pin, widened AD-5 grep pin (src/app + src/components + src/core minus core/cost).
- `tests/generate-button.test.tsx` -- NEW: I/O matrix (pure model + SSR pins).
- `tests/generate-button-mount.test.tsx` -- NEW: effect-executing mount test (happy-dom) proving the real component gates after loop adoption.
- `tests/parameter-chips.test.tsx` -- EDIT: mounted-button pins (estimate follows output_count, unpriced fallback with `disabled=""` pin).
- `tests/micro-usd.test.ts` -- EDIT: formatter goldens (« 0,019 $ », « 4 $ », « 0,95 $ », « 12,40 $ » unchanged).
- `tests/balance-pill.test.tsx` -- EDIT: whole-dollar pill pin (« 12 $ », « 12,00 » pinned out).
- `package.json` / `package-lock.json` -- EDIT: devDependency `happy-dom` for the effect-executing wiring test.

### Review findings breakdown

27 findings across 4 layers (blind-hunter 14, edge-case 4, verification-gap 5, intent-alignment 4): verdicts high 0, medium 4, low 12, false 11, maybe-false 0.
- Patched (4 entries): [medium] effect-wiring execution gap → happy-dom mount test; [medium] unpinned whole-dollar pill impact of the shared formatter change → pill pin; [low] weak `toContain("disabled")` pin → `disabled=""` pin; [low] AD-5 grep-pin scope → widened to src/core (minus core/cost).
- Deferred: none.
- Rejected false (11) and low (12) — refutations recorded in the Review Triage Log (zero-price/free-model behavior, typed-contract undefined-price impossibility, intent-licensed mixed precision, spec-pinned equality/enabled branch, deliberate Story 2.5 freeze staging per the epic's dependency order, unreachable overflow, etc.).

### Follow-up review recommendation

Recommended: true — two medium entries were patched. Specific unverified risk: the wiring test's mocked `balanceSnapshotAction` return shape is inferred from the mock itself, so a future drift between the mock and the real action's `ActionResult<BalanceView>` contract would not be caught by that test alone (typecheck pins the real side; the mock side is unchecked).

### Verification performed

- `npm run test` -- 343 passed / 4 skipped (pre-existing skips), 38 files + 1 skipped, incl. the new mount/wiring test.
- `npm run test:arch` -- 7 passed (no new boundary exception).
- `npm run lint` -- clean; `npm run typecheck` -- clean (after a direct `globalThis.IS_REACT_ACT_ENVIRONMENT` typing fix in the new test).
- I/O matrix audit: all 7 rows covered by tests that ran and passed.
- `npm run dev` manual check not run — requires a live DB, active key and synced catalog (no human available).

### Residual risks

- Pricing basis is the P0 decision (per-output; WaveSpeed payload shape assumed, To-verify at first live sync — rawPricing retained for Story 2.7 reconciliation).
- The `npm run dev` manual check remains outstanding for whoever next runs the app with live data.