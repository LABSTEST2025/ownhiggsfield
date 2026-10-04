---
title: 'Story 4.2 — Breakdowns par fournisseur et modèle'
type: 'feature'
created: '2026-10-04'
status: 'done'
baseline_revision: '95b3b7031b59a56147f7d9d76a6eb977e2155c45'
review_loop_iteration: 0
followup_review_recommended: false
context:
  - '_bmad-output/implementation-artifacts/epic-4-context.md'
warnings: []
deferred: []
---

<intent-contract>

## Intent

**Problem:** The Dépenses surface shows day buckets only — the operator cannot see WHERE their money goes (which provider, which model) and which model earns its keep (FR-10, UX-DR21).

**Approach:** Extend the derived spend domain (`core/spend`) with per-provider and per-model breakdowns computed from the same slim terminal-row read, and render two neutral-bar panels (« Par fournisseur » / « Par modèle ») above the day table. Selecting a breakdown row marks it with the 2 px accent left bar and isolates the day table's figures to that provider/model across the visible day range — URL-param selection (house searchParams seam), visual + numeric, never a saved filter.

## Boundaries & Constraints

**Always:**
- Every breakdown figure derives from the SAME terminal-row read through `GenerationsPort.listSpendForUser`'s per-row figure rule (`spendFigureOf`) — no second query, no separate aggregation, exact sums (AD-5).
- Breakdown rows always render the FULL picture (never filtered by selection); shares are the entry's exact proportion of the grand total, rendered « N % » in mono.
- Bars are neutral: 6 px track on `bg-app` with `bg-raised` fill — the accent NEVER decorates data (UX-DR1); only the selected row carries the 2 px accent left bar.
- Selection rides the searchParams seam (bibliothèque idiom) and is validated against the rendered breakdown entries — a bogus/unknown value degrades to no selection, never an error. Selecting a row that is already selected toggles it off.
- Money microcopy unchanged (UX-DR15/16): mono numbers, `formatUsd` French output (« 0,057 $ »), « estimé » suffix when the entry carries an estimated figure, never « ≈ », never credits, never a derived "remaining".
- The spend-to-date header total stays GLOBAL (the AD-5 anchor); isolation is visible in the day table plus an isolation notice carrying the selected entry's isolated total and a « Tout afficher » clear link.

**Never:**
- No period selector (7/30/90 jours in the mockup is NOT part of this story's ACs) — the visible day range stays the spend-to-date listing.
- No client component, no client state, no fetch: the whole surface stays an async server component; selection state lives ONLY in the URL.
- No saved/persisted filter; no change to the pinned empty state or the loading skeleton's static rule (extend its anatomy only).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Breakdowns render | terminal rows across ≥ 1 provider/model | Two panels « Par fournisseur » / « Par modèle »; rows sorted by cost descending (tie: label ascending); each row = label, 6 px neutral bar (fill width = share %), mono `formatUsd` value, mono share « N % » | No error expected |
| Selection applies | `?by=provider&value=openrouter` (or `by=model`) matching a rendered entry | Selected row: 2 px accent left bar; day table isolates that provider/model across the visible day range; isolation notice shows the entry label + isolated exact total + « Tout afficher » link | No error expected |
| Bogus selection | `?by=model&value=inconnu` (unknown label, unknown `by`) | Dropped at the edge — full unselected surface renders, never an error | Degrade silently |
| Zero-figure totals | all terminal rows « Remboursé » (grand total 0) | Bars render empty, shares « 0 % », figures exact (0 $) | No error expected |
| Toggle off | the selected row's link is followed again (href without params) | Full day table + notice gone | No error expected |

</intent-contract>

## Code Map

- `src/ports/generations.port.ts` -- EDIT: `GenerationSpendRow` gains `provider: string` and `modelLabel: string` (Story 4.2 grouping keys — still slim, two text columns, no jsonb).
- `src/adapters/persistence/generations.ts` -- EDIT: `SPEND_COLUMNS` (L169) + `toSpendRow` (L181) carry the two new columns; the `listSpendRowsForUser` query itself is unchanged (same WHERE/ORDER, still one bounded indexed read).
- `src/core/spend/service.ts` -- EDIT (the authority grows): pure `spendBreakdowns(rows)` → `{ providers, models }` of `SpendBreakdownEntry { key, label, totalMicros, estimated, sharePercent }`; provider label resolved via `getCatalogEntry` (`src/core/providers/catalog.ts`, closed `PROVIDER_IDS`) with raw-id fallback for an unknown id; model key/label = `modelLabel` (the operator-visible identity). Extend `SpendByDay` with `providers`, `models`, `selection` (a `{ kind, key, label, isolatedMicros } | null` view) and an optional `spendByDay(userId, selection?)` param that isolates the BUCKETS (day table) only — `totalMicros` stays the global exact sum.
- `src/app/(protected)/depenses/page.tsx` -- EDIT: accept `searchParams` (copy the bibliotheque idiom: `Promise<Record<...>>` + `first()` helper at `src/app/(protected)/bibliotheque/page.tsx` L57-70); validate the selection against the rendered entries; render the two breakdown panels between the total header and the day table; row links toggle the selection; isolation notice + « Tout afficher » clear link; day table renders the isolated buckets when a selection is active.
- `src/app/(protected)/depenses/loading.tsx` -- EDIT: extend the static skeleton with two side-by-side panel blocks (same aria-hidden, no-animation rule).
- `src/core/providers/catalog.ts` -- reuse read-only: `PROVIDER_CATALOG`, `getCatalogEntry`, `isProviderId` (French display labels « OpenRouter » / « WaveSpeedAI »).
- `src/core/jobs/generation.ts`, `src/core/shared/micro-usd.ts` -- reuse read-only: `GENERATION_MONEY_ESTIMATED_SUFFIX`, `formatUsd`, `MicroUsdInt`.
- `src/app/globals.css` -- reuse read-only: tokens `bg-app` (track), `bg-raised` (fill), `border-border`, `text-text-tertiary`, accent + global focus ring.
- `tests/spend-core.test.ts` -- EDIT: extend the existing suites (figure rule + bucketing + `spendByDay` read).
- `tests/depenses-page.test.tsx` -- EDIT: extend the SSR pins (house idiom: `renderToString` + mocked next/headers + adapter register mocks).
- `tests/generations-store.test.ts` -- EDIT: extend the `listSpendRowsForUser` fake-db pin with the two new slim columns.

## Tasks & Acceptance

**Execution:**
- `src/ports/generations.port.ts` -- add `provider` and `modelLabel` to `GenerationSpendRow` -- the breakdown grouping keys cross the slim projection without opening the jsonb.
- `src/adapters/persistence/generations.ts` -- extend `SPEND_COLUMNS` + `toSpendRow` with the two text columns -- the read stays one bounded query; no second query for breakdowns.
- `src/core/spend/service.ts` -- add `spendBreakdowns` (provider + model groupings, exact sums via `spendFigureOf`, sharePercent = nearest integer of the entry/grand-total ratio, cost-desc ordering, zero-total → all 0 %), the `SpendSelection` view, and the optional selection parameter on `spendByDay` isolating the buckets only -- one aggregation authority, the day authority untouched.
- `src/app/(protected)/depenses/page.tsx` -- render the two neutral-bar panels, the toggle links, the isolation notice + clear link, and the isolated day table -- the outermost surface the ACs observe.
- `src/app/(protected)/depenses/loading.tsx` -- extend the static skeleton with the two panel blocks -- UX-DR22 stays: static, aria-hidden, no shimmer.
- `tests/spend-core.test.ts` -- unit-test `spendBreakdowns` (grouping by provider id and model label, exact sums, share rounding, ordering, zero-total, estimated flag travel) and the selection isolation of `spendByDay` (isolated buckets, global total preserved, unknown selection → null view) -- the I/O matrix's core rows pinned.
- `tests/depenses-page.test.tsx` -- SSR-pin: panels/labels/bars/shares mono, selection URL applied (accent bar + isolated table + notice + « Tout afficher »), toggle-off href, bogus selection degrades to the full surface, header total stays global -- the I/O matrix's page rows pinned.
- `tests/generations-store.test.ts` -- extend the `listSpendRowsForUser` pin: the projection selects exactly the slim columns INCLUDING provider/model_label and the mapped row carries both -- the slim contract stays pinned.

**Acceptance Criteria:**
- Given terminal rows across several providers and models, when /depenses renders, then « Par fournisseur » and « Par modèle » panels show one row per group sorted by cost descending, each with a neutral 6 px bar (fill proportional to its share), the exact mono figure and the share in « N % », and every figure is the exact per-figure-rule sum over that group's rows (cancelled-unbilled contribute 0, « estimé » travels).
- Given a grand total of 0 (all « Remboursé »), when the breakdowns render, then the bars are empty, shares read « 0 % » and no figure lies.
- Given the operator selects a provider or model row, when the page re-renders with the selection in the URL, then that row carries the 2 px accent left bar, the day table isolates that provider/model across the visible day range (counts + exact costs), the notice shows the isolated exact total with a « Tout afficher » link, and the spend-to-date header total is unchanged.
- Given a selection URL that matches no rendered entry, when the page renders, then the selection is dropped and the full unselected surface renders without error.
- Given the selected row's link is followed again, when the page re-renders, then the selection is gone (toggle off) and the full day table is back.
- Given the full test suite runs, then typecheck, architecture test and lint pass — `core/spend` imports core/ports only.

## Spec Change Log

<!-- Append-only. Populated by step-04 during review loops. Empty until the first bad_spec loopback. -->

## Review Triage Log

<!-- Append-only. Populated by step-04 on EVERY review pass. Empty until the first review pass. -->

### 2026-10-04 — Review pass
- verdicts: 19 findings — high 0, medium 0, low 12, false 7, maybe-false 0
- findings:
  - `[low]` `[patch]` verification-gap + blind-hunter (toggle-off href): the toggle-off test's `href="/depenses"` containment is satisfied by the « Tout afficher » clear link — verified by mutation (toggle broken, suite green) — FIX: negative assertion `not.toContain('href="/depenses?by=provider&amp;value=openrouter"')` added.
  - `[low]` `[patch]` verification-gap + blind-hunter (skeleton panels): the loading-shell test's generic containments pass with the two breakdown-panel blocks deleted — verified by mutation — FIX: added a `md:grid-cols-2` containment pinning the panel grid.
  - `[low]` `[patch]` verification-gap + blind-hunter (header « estimé » under selection): reverting `anyEstimated` to the bucket-derived form passes all tests (mutation-verified) — a selection whose isolated rows exclude the estimated row could silence the global header's flag — FIX: the selection test now carries an estimated row OUTSIDE the selected provider and pins the header block still carrying « estimé » while the isolated table carries none.
  - `[low]` `[patch]` blind-hunter (isolated counts): the selection test asserted only cost isolation, while the spec AC pins "counts + exact costs" — the isolated tbody's count cells were unasserted — FIX: `>1</td>` / `>0</td>` count assertions added to the same test.
  - `[low]` `[patch]` blind-hunter (0.5 rounding boundary): the nearest-integer share rule was unpinned at the exact .5 boundary — FIX: a new spend-core fixture (1/40 and 39/40 → 3 and 98, sum 101) pins the round-half-up and the documented non-reconciliation.
  - `[low]` `[reject]` blind-hunter + edge-case + verification-gap (AC wording "core/spend imports core/ports only"): true wording imprecision — the new `../providers/catalog` import is core→core, allowed by the enforced architecture rules (arch test green) — the only fix is editing this build's spec (a rejected fix target); the AC's operative check is the passing architecture test.
  - `[false]` `[reject]` blind-hunter (share sums ≠ 100 unpinned): refuted — the spend-core models fixture already pins 98 + 1 + 0 = 99, the exact non-reconciled case.
  - `[low]` `[reject]` blind-hunter (empty `value=` param unexercised): true coverage nit, but the bad outcome is impossible — an empty key cannot match any entry (catalog fallbacks make keys non-empty), so the degrade path already pinned for unknown values covers it; adding a near-duplicate case is not worth a test.
  - `[low]` `[reject]` blind-hunter (array-value first-value-wins unpinned): the `first()` helper is copied verbatim from the bibliotheque seam where the idiom is the proven pattern; no reachable divergence for a 3-line pure helper.
  - `[low]` `[reject]` blind-hunter (URL-decode round-trip with `&`/`%` unexercised): the encoding MECHANISM is pinned (the model-selection test asserts the `%20`-encoded href); `encodeURIComponent` handles the rest by construction and Next's searchParams seam decodes symmetrically — negligible.
  - `[low]` `[reject]` blind-hunter (`first()` duplicated inline): the house idiom IS copy-inline (bibliotheque precedent); extracting a shared module is a refactor adding a new seam beyond the smallest fix, for a pure 3-line helper.
  - `[low]` `[reject]` blind-hunter (grand total computed 3×): pure O(rows) arithmetic over the same in-memory array in a single-user app — no divergence possible (same rows, same sum), no < 200 ms impact; hoisting/extracting an authority is premature abstraction.
  - `[false]` `[reject]` edge-case (empty-string provider/modelLabel → permanently unselectable row): refuted — no write path stores an empty label: `adapters/openrouter/catalog.ts:93` and `adapters/wavespeed/catalog.ts:90` both fall back to the non-empty `providerModelId`, and `provider` is a closed non-empty `ProviderId`.
  - `[low]` `[reject]` edge-case (AC wording claim): same root cause as the AC-wording finding above — carried into that rejection (spec-edit fix rule).
  - `[low]` `[reject]` verification-gap (AC wording imprecise): same root cause as the AC-wording finding above — carried into that rejection (spec-edit fix rule).
  - `[false]` `[reject]` intent-alignment (R1/R2 fork on "the breakdown figures isolate"): the epic-context document selects the reading explicitly — "selecting a provider/model row is visual + numeric isolation across the visible day range"; the visible day range IS the day table, so isolating the day table while the panels stay full is the intent's own selection, pinned in the spec's intent-contract.

## Design Notes

**Selection encoding** (the one non-obvious seam): `?by=provider|model&value=<key>` — provider key = the raw provider id (stable, URL-safe); model key = the `modelLabel` (URL-encoded by `<a href>`; the first-value-wins `first()` idiom drops arrays). Validation is data-driven: the parsed selection matches ONLY if some rendered entry has that key — a stale label (renamed model) degrades to no selection exactly like the bibliotheque's unknown model id.

**Isolation arithmetic** stays exact: `isolatedMicros` is the exact sum of the selected group's row figures (an entry's own `totalMicros`), NOT recomputed from shares; the notice reads « {label} — {formatUsd(isolatedMicros)} sur la période ».

**Bar anatomy** (mockup `key-dépenses.html` L72-81): track `h-1.5` (6 px) `bg-app` with `border-border` and rounded ends, `overflow-hidden`; fill a plain `bg-raised` block at `width: {sharePercent}%`; label column fixed-width; value + share right-aligned mono. The 2 px accent left bar = an absolutely-positioned 2 px accent strip on the selected row (the mockup's `sel-row::before`), never a tinted background.

**sharePercent rounding**: `Math.round(entryMicros / grandTotal * 100)` — shares may sum to 99 or 101; no forced reconciliation (each share is individually true to its entry). Grand total 0 → every share 0.

## Verification

**Commands:**
- `npm run typecheck` -- expected: no errors.
- `npm run test` -- expected: all suites pass, including the three touched test files.
- `npm run test:arch` -- expected: no boundary violations (`core/spend` still clean).
- `npm run lint` -- expected: clean.

**Manual checks (if no CLI):**
- Render /depenses with seeded rows across two providers: panel rows, bars and shares read from a real server render match hand-computed proportions; selecting « OpenRouter » isolates the day table to OpenRouter rows exactly and the notice's total equals OpenRouter's panel figure.

## Auto Run Result

Status: done

### Summary of implemented change

Story 4.2 (Breakdowns par fournisseur et modèle): the slim terminal-rows projection gains the two grouping keys (`provider`, `modelLabel` — still no jsonb); `core/spend` grows THE breakdown authority — pure `spendBreakdowns(rows)` (provider grouping with catalog labels + raw-id fallback, model grouping by `modelLabel`, exact `spendFigureOf` sums, nearest-integer shares of the grand total with no forced reconciliation, cost-desc / label-asc ordering, « estimé » flag travel) — and `spendByDay(userId, selection?)` validates the URL selection data-driven against the rendered entries (unknown key → null view, never an error), isolating the day-table BUCKETS only while the spend-to-date total stays the GLOBAL exact sum and the panels stay the full picture. The Dépenses page renders the two neutral-bar panels (« Par fournisseur » / « Par modèle »: 6 px `bg-app` track, `bg-raised` fill at the share width, mono figure + « estimé », mono share « N % »), rows as toggle links on the searchParams seam, the 2 px accent left bar on the selected row only, the isolation notice (« {label} — {total exact} sur la période » + « Tout afficher ») and the isolated day table. The loading skeleton echoes the two panels, still static and aria-hidden.

### Files changed

- `src/ports/generations.port.ts` — `GenerationSpendRow` gains `provider` + `modelLabel` (slim grouping keys).
- `src/adapters/persistence/generations.ts` — `SPEND_COLUMNS` + `toSpendRow` carry the two columns; the read stays ONE bounded query.
- `src/core/spend/service.ts` — `SpendBreakdownEntry`/`SpendSelectionInput`/`SpendSelection`, pure `spendBreakdowns`, selection-isolating `spendByDay` (buckets only; global total).
- `src/app/(protected)/depenses/page.tsx` — searchParams seam, breakdown panels, toggle links, accent selection bar, isolation notice + clear link, isolated day table.
- `src/app/(protected)/depenses/loading.tsx` — skeleton extended with the two static panel blocks.
- `tests/spend-core.test.ts` — breakdown + selection-isolation + tie/zero-total/estimated-travel/0.5-boundary pins.
- `tests/depenses-page.test.tsx` — SSR pins: panels/bars/shares, selection applied (accent + isolated counts/costs + notice + global header with « estimé »), toggle-off by negation, URL-encoded model key, bogus degrade, panel-grid skeleton pin.
- `tests/generations-store.test.ts` — projection pin includes `provider`/`modelLabel`.
- `tests/empty-state.test.tsx` — Dépenses page call updated for the searchParams prop.

### Review findings breakdown

Review pass (2026-10-04): 19 findings — 5 patched (all low, grouped into 5 entries: toggle-off href pinned by negation, skeleton panel-grid pin, header « estimé » under selection pinned, isolated day-table counts pinned, 0.5-boundary share rounding pinned), 0 deferred, 14 rejected (7 false with recorded refutations — share-sum-99 already pinned, empty keys unreachable, R1/R2 fork settled by the epic context — and 7 low rejected as spec-edit fixes, proven-equivalent branches, or premature abstractions).

### Verification performed

- `npm run typecheck` — clean.
- `npm run test` — 845 passed | 10 skipped (67 files), including the four touched test files.
- `npm run test:arch` — 7 passed (core/spend boundary clean).
- `npm run lint` — clean.
- Matrix test audit: all 5 I/O-matrix rows covered by executed, passing tests.

### Residual risks

- None known. The share percentages may visually sum to 99–101 by design (documented, pinned); the header total is global by design while a selection is active (documented, pinned).
