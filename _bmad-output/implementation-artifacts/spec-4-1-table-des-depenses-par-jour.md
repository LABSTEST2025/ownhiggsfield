---
title: 'Story 4.1 — Table des dépenses par jour'
type: 'feature'
created: '2026-10-04'
baseline_revision: '4fe3151f005c7fa2912c5b057b50aac9ce13a097'
status: 'done'
review_loop_iteration: 0
followup_review_recommended: true
context:
  - '_bmad-output/implementation-artifacts/epic-4-context.md'
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** The « Dépenses » Top-bar destination is still the pinned Story 1.5 empty state — the operator cannot see what their generations cost per day (FR-10, UX-DR21).

**Approach:** A new derived-query domain `core/spend` (AD-5/AD-10) that buckets terminal generation rows by day, exposed through a slim projection method on the existing `GenerationsPort`, and a rewrite of the Dépenses page as an async server component rendering a spend-to-date total plus a day-bucket table in the house SSR idiom.

## Boundaries & Constraints

**Always:**
- All figures derive exclusively from queries over `generations` rows via the port — no separate spend table, no manual entries, no re-estimation (AD-5). Totals equal the exact sum of the rows.
- Day bucketing uses ONE named timezone constant in `core/spend` (default `"UTC"`), applied in queries only (AD-10); the UI labels buckets with French `Intl` formatting in the SAME timezone, never re-buckets.
- Money stays branded `MicroUsdInt` through core; `formatUsd` converts at the UI edge only. Every number renders mono (UX-DR2); currency copy exactly `formatUsd`'s French output (e.g. « 0,057 $ »), never « ≈ », never credits (UX-DR15/16).
- Every terminal row (completed, failed, cancelled) is accounted for; the terminal-status set derives from the core machine (`isTerminalStatus`), never a hand-copied list.
- Zero generations renders the pinned Story 1.5 empty state (« Aucune génération pour l'instant », existing line + Créer CTA) unchanged.
- Loading renders static skeleton blocks — surface-colored, NO `animate-pulse` (UX-DR22); the page requires the session (`requireSession`, house async server-component idiom like Bibliothèque).
- Accessibility floor UX-DR17: semantic `<table>` markup, mono figures, no color-only meaning.

**Never:**
- No per-provider / per-model breakdown bars or selection accent — Story 4.2 owns those.
- No period selector (the mockup's 7/30/90-jours segmented control is not in the story's ACs; UX-DR21 pins spend-to-date) — record as deferred scope, do not build.
- No balance pill changes, no « remaining » derivation, no pagination, no client fetching/polling.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Terminal rows exist | session user has terminal `generations` rows | Day-bucket rows newest-first (Date · Générations · Images · Vidéos · Coût) + spend-to-date total in mono = exact sum of all row figures | No error expected |
| Mixed money truth | rows with `costSource provider` / `estimated` / pending (`billed` null) / cancelled unbilled | Provider rows count `realCost`; estimated + pending rows count `estimatedCost` and flag the figure « estimé »; cancelled-unbilled (« Remboursé ») rows count 0 but still count in Générations/Images/Vidéos | No error expected |
| Zero generations | no rows at all for the user | Pinned Story 1.5 empty state with Créer CTA, byte-identical to today's page | No error expected |
| Rows loading | navigation to /depenses | Route-segment `loading.tsx` shows static skeleton blocks, no shimmer | No error expected |

</intent-contract>

## Code Map

- `src/ports/generations.port.ts` -- EDIT: append `GenerationSpendRow` (slim projection: `id`, `kind`, `status`, `billed`, `costSource`, `realCost`, `estimatedCost`, `createdAt` ISO string — NO prompt/params/references/outputs jsonb) and port method `listSpendRowsForUser(userId): Promise<GenerationSpendRow[]>` — ALL terminal rows for the user, newest first.
- `src/adapters/persistence/generations.ts` -- EDIT: implement `listSpendRowsForUser` inside `createDrizzleGenerations` (L163): one `select` of slim columns, `WHERE user_id = ? AND status IN (terminal statuses derived from GENERATION_STATUSES.filter(isTerminalStatus))`, ordered `desc(createdAt)`; a `toSpendRow` mapper beside `toRow`.
- `src/core/spend/service.ts` -- NEW (the AD-10 bucketing authority): `export const SPEND_DAY_TIMEZONE = "UTC"`; pure `spendFigureOf(row: { status, billed, realCost, estimatedCost })` — THE per-row figure rule; pure `bucketSpendByDay(rows)` → `SpendDayBucket[]` (`dayKey` ISO calendar date in `SPEND_DAY_TIMEZONE`, `generationCount`, `imageCount`, `videoCount`, `totalMicros`, `estimated` flag); async `spendByDay(userId)` over `getGenerations().listSpendRowsForUser` returning `{ buckets, totalMicros, hasRows }`.
- `src/app/(protected)/depenses/page.tsx` -- REWRITE: `requireSession` → `spendByDay(operator.id)`; zero buckets → today's pinned `EmptyState` markup unchanged; else spend-to-date header (mono total) + semantic day-bucket `<table>`; French date labels from `dayKey` via `Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", timeZone: SPEND_DAY_TIMEZONE })`; cost cells `formatUsd` + « estimé » suffix (`GENERATION_MONEY_ESTIMATED_SUFFIX`) when the bucket carries any estimated figure; keep `metadata`.
- `src/app/(protected)/depenses/loading.tsx` -- NEW: static skeleton echoing the table anatomy (aria-hidden surface/raised blocks), modeled on `src/app/(protected)/bibliotheque/loading.tsx` (read-only precedent).
- `src/core/jobs/generation.ts` -- reuse read-only: `GenerationRow`, `GenerationStatus`, `isTerminalStatus`, `GENERATION_MONEY_ESTIMATED_SUFFIX`; `GENERATION_MONEY_REIMBURSED_LABEL` ("Remboursé") is the remboursé semantics source.
- `src/core/shared/micro-usd.ts` -- reuse read-only: `MicroUsdInt`, `microUsd`, `formatUsd`.
- `src/core/jobs/registry.ts` -- reuse read-only: `getGenerations()` (ports registered by `src/adapters/persistence/register.ts` — no registration change needed).
- `src/components/empty-state.tsx` -- reuse read-only (`EmptyStateProps`).
- `tests/bibliotheque-page.test.tsx` -- READ-ONLY idiom source: house SSR test (renderToString + vi.mock of next/headers/next/navigation + adapter register mocks + core port fakes via `registerGenerations`).
- `tests/generations-store.test.ts` -- EDIT: extend the scripted fake-db idiom with `listSpendRowsForUser` coverage (the REAL SQL pinned, like Story 3.7's `remove` test).
- `tests/spend-core.test.ts`, `tests/depenses-page.test.tsx` -- NEW.

## Tasks & Acceptance

**Execution:**
- `src/ports/generations.port.ts` -- add the slim `GenerationSpendRow` type and the `listSpendRowsForUser` method to `GenerationsPort` -- the persistence contract grows one derived-read without touching any existing method.
- `src/adapters/persistence/generations.ts` -- implement the slim terminal-rows query (status set derived from the core machine; user_id in the WHERE; newest first) -- core/spend must never scan jsonb payload it does not need (< 200 ms p95).
- `src/core/spend/service.ts` -- create the spend domain: `SPEND_DAY_TIMEZONE`, `spendFigureOf`, `bucketSpendByDay`, `spendByDay` -- one bucketing authority, one figure authority (AD-5/AD-10).
- `src/app/(protected)/depenses/page.tsx` -- rewrite as the async server component rendering total + day table (or the pinned empty state) -- the outermost surface the ACs observe.
- `src/app/(protected)/depenses/loading.tsx` -- add the route-segment static skeleton (UX-DR22).
- `tests/spend-core.test.ts` -- unit-test the pure core: TZ constant, figure rules per money state, day grouping + counts + split, exact totals, empty input.
- `tests/depenses-page.test.tsx` -- SSR-pin the surface: day rows with French date labels and mono figures, « estimé » suffix on estimated buckets, total = exact sum, zero-rows empty state byte-identical, `loading.tsx` skeleton with no `animate-pulse`.
- `tests/generations-store.test.ts` -- extend with the `listSpendRowsForUser` fake-db test pinning the real WHERE/ORDER and the slim column projection.

**Acceptance Criteria:**
- Given terminal generation rows exist for the operator, when /depenses renders, then each day-bucket row shows the French date, the generation count, the image/vidéo split and the total cost in mono — derived entirely from the generation rows, and the spend-to-date total equals the sum of those rows exactly (including « estimé »-flagged figures, shown distinctly).
- Given generations launched on different calendar days in `SPEND_DAY_TIMEZONE`, when the buckets render, then each row landed in its day's bucket per the single TZ constant (default UTC) and the UI never re-buckets.
- Given a cancelled unbilled row (« Remboursé »), when the totals compute, then the row counts in Générations/images/vidéos but contributes 0 to the cost.
- Given no generation exists, when /depenses opens, then the « Aucune génération pour l'instant » empty state with the Créer CTA renders (UX-DR13).
- Given rows are loading, when the segment loads, then static skeleton blocks show (no shimmer) and the read is a single bounded query (no jsonb payload), keeping the surface < 200 ms p95.
- Given the full test suite runs, then architecture test and lint pass — `core/spend` imports ports/core only.

## Spec Change Log

<!-- Append-only. Populated by step-04 during review loops. Empty until the first bad_spec loopback. -->

## Review Triage Log

<!-- Append-only. Populated by step-04 on EVERY review pass. -->

### 2026-10-04 — Review pass
- verdicts: 37 findings — high 0, medium 3, low 24, false 10, maybe-false 0
- findings:
  - `[low]` `[patch]` blind-hunter: spend-to-date total renders bare even when it includes estimated figures — verified: `page.tsx` renders `formatUsd(totalMicros)` with no suffix while bucket rows carry « estimé » — FIX: render the « estimé » suffix on the total whenever any bucket is estimated.
  - `[low]` `[reject]` blind-hunter: `costSource` crosses the slim projection but is never read — verified true, but it is the contract documentation of the row's money state (the figure rule keys on `realCost`/`billed`); removal ripples through port/mapper/tests for zero behavioral gain.
  - `[low]` `[reject]` blind-hunter: `id` crosses the projection unused — row identity is a conventional contract surface; harmless.
  - `[medium]` `[patch]` blind-hunter + verification-gap: the `inArray` terminal-status VALUES are unpinned (a stale hand-copied list ships green) — verified: `columnNames` cannot see the value list; verification-gap demonstrated `["completed"]` passes all tests — FIX: extend the store pin to assert the values equal `GENERATION_STATUSES.filter(isTerminalStatus)`.
  - `[low]` `[reject]` blind-hunter + verification-gap: `orderBy` direction (desc) unpinned — the newest-first outcome IS pinned at the page surface (« 04 oct. » before « 03 oct. ») and core re-sorts buckets by `dayKey`, so the SQL direction is not load-bearing.
  - `[false]` `[reject]` blind-hunter + edge-case: no LIMIT on the spend read degrades < 200 ms — a cap would VIOLATE the exact-total invariant (totals must equal the sum of ALL terminal rows); no reachable slow path demonstrated for the single-user app.
  - `[low]` `[patch]` blind-hunter + edge-case (x2): `dayLabel` derives from midnight-UTC of `dayKey` — correct only while `SPEND_DAY_TIMEZONE` is "UTC"; a future TZ-constant change would silently mislabel every row by one day — FIX: build the label from the dayKey's calendar components (`Date.UTC`), TZ-independent.
  - `[low]` `[reject]` blind-hunter: French labels omit the year — the pinned mockup format is « 01 oct. » (no year); deviating would violate the visual spec.
  - `[low]` `[patch]` blind-hunter: the table has no accessible name — verified: no caption/aria-label — FIX: add `aria-label` to the `<table>`.
  - `[low]` `[reject]` blind-hunter + intent-alignment: "byte-identical" empty-state claim tested by substrings only — the markup IS the same component with identical props (no drift path); the substrings pin the observable copy.
  - `[low]` `[reject]` blind-hunter: no `<time dateTime>` machine-readable date — no pinned requirement; nice-to-have.
  - `[false]` `[reject]` blind-hunter: no narrow-viewport table handling — UX-DR23 pins desktop web only (no mobile fallback in v1).
  - `[low]` `[reject]` blind-hunter: fake-db builder-arg refactor shifted arg indices in pre-existing assertions — necessary to pin the slim projection; assertions updated consistently, suite green.
  - `[low]` `[patch]` blind-hunter: page tests never assert `listSpendRowsForUser` was called with the session operator's id — FIX: add the `toHaveBeenCalledWith(OPERATOR.id)` assertion.
  - `[false]` `[reject]` blind-hunter: in-flight (queued/running) rows excluded from totals can understate spend — AC-1's Given clause and the epic context pin terminal-only aggregation.
  - `[low]` `[reject]` blind-hunter: `GENERATION_STATUSES.filter(isTerminalStatus)` recomputed per call — negligible cost for a 5-element array; hoisting is premature.
  - `[low]` `[patch]` blind-hunter: the final `formatUsd(...)` assertion in spend-core is tautological — FIX: delete it.
  - `[low]` `[reject]` blind-hunter: weak page pins (`font-mono` substring; « estimé » suffix not asserted in test 1) — the suffix IS pinned by the dedicated test 2; mono class rides the markup.
  - `[low]` `[reject]` blind-hunter: skeleton width arrays can desync from the table columns — aria-hidden presentation-only skeleton; desync harmless.
  - `[low]` `[patch]` blind-hunter: `tests/generations-store.test.ts` ends without a trailing newline — FIX: add it.
  - `[false]` `[reject]` edge-case: non-ISO `createdAt` crashes the page — `created_at` is a NOT NULL timestamptz rendered to ISO at the port edge; no write path can store a non-date.
  - `[false]` `[reject]` edge-case: negative/non-integer stored cost throws in `toSpendRow` — all cost writes go through `microsFromUsd`/`microUsd` (non-negative integers enforced at the branded boundary); the throw is the designed tripwire.
  - `[false]` `[reject]` edge-case: unbounded terminal-row growth — same refutation as the LIMIT finding (capping violates the invariant).
  - `[low]` `[reject]` edge-case x2: `dayLabel` TZ-coupling claim variants — same root cause as the patched dayLabel finding above (carried into that fix).
  - `[medium]` `[patch]` verification-gap: count cells (Générations/Images/Vidéos) never asserted at the page surface — verified: zero count references in the page test; transposing the cells ships green — FIX: assert the seeded buckets' rendered count values.
  - `[low]` `[reject]` verification-gap: the store test comment overpromises ("THE real SQL") — addressed by the terminal-set pin extension; comment-accuracy nit.
  - `[false]` `[reject]` intent-alignment: no test renders the page against a real store — the invariant holds by construction (same rows, same figure rule); the house idiom is SSR + unit pins, no DB-gated cross-surface harness exists.
  - `[false]` `[reject]` intent-alignment: self-referential money assertions — `formatUsd`'s rules are unit-pinned in `tests/micro-usd.test.ts`; the page test pins the mapper wiring, the correct seam.
  - `[low]` `[reject]` intent-alignment: bucket-level « estimé » flag coarsens the AC's row-level wording — a per-row flag is impossible in a bucket table; the choice is a documented spec Design Note.
  - `[false]` `[reject]` intent-alignment: terminal-only filtering vs "every row of the gallery accounted for" — the epic context pins terminal-only aggregation ("for all terminal generations"); not a genuine ambiguity.
  - `[low]` `[reject]` intent-alignment: < 200 ms carried by a structural proxy, no measurement — the slim projection + single indexed read is the pinned design; no perf harness exists in the repo.
  - `[low]` `[reject]` intent-alignment: empty-state byte-identity via substrings — same refutation as the blind-hunter byte-identity finding.
  - `[false]` `[reject]` intent-alignment: diff's center of gravity below the page (port/core/adapter) — licensed by AD-5/AD-10 and the architecture spine's `core/spend` structural seed; the AC's "derived entirely from queries over the generation rows" requires exactly this seam.
  - `[false]` `[reject]` intent-alignment: « Dépensé à ce jour » header, `h1`, fr-FR date format beyond story text — UX-DR21 pins spend-to-date; the mockup pins the total block and the « 01 oct. » date format.

- grouped entries routed: 8 patch groups (terminal-set pin [medium], count-cell pin [medium], dayLabel TZ-independence [low], estimé on total [low], table aria-label [low], operator.id surface pin [low], tautological assertion deletion [low], trailing newline [low]); 0 intent_gap, 0 bad_spec, 0 defer.

## Design Notes

Per-row figure rule (one function in `core/spend`, mirrors the card's `generationMoneyLabel` truth):

```ts
// cancelled && billed === false  -> 0            (« Remboursé »: never charged)
// realCost !== null              -> realCost     (provider-confirmed truth)
// else (estimated OR pending)    -> estimatedCost, estimated: true
```

- Pending rows (`billed === null`) contribute their frozen `estimatedCost` with the « estimé » flag: the dashboard must account for every terminal row and has no other stored figure; the card's pending copy stays the card's concern (2.7 pin: never the estimate posing as truth ON THE CARD — here the figure is flagged « estimé », never presented as provider-confirmed).
- Day anchor is `createdAt` (the launch day): always present (`NOT NULL`), matches the journey reading (« soirée du 01 oct. · 0,057 $ » — the evening the operator launched) and the gallery's ordering; `completedAt` is nullable on cancelled-queued rows. This pins the one ambiguity the planning docs leave open.
- Day buckets exist only for days WITH rows (spend-to-date listing, no zero-fill).
- `bucketSpendByDay` derives `dayKey` with `Intl.DateTimeFormat` + `timeZone: SPEND_DAY_TIMEZONE` over the ISO instant — a future TZ constant change re-buckets every surface through this one module.
- Non-image/non-video kinds (audio, P1) count in Générations only.

## Verification

**Commands:**
- `npm run typecheck` -- expected: no errors.
- `npm run test` -- expected: all suites pass, including the three touched/new files.
- `npm run test:arch` -- expected: no boundary violations (`core/spend` clean).
- `npm run lint` -- expected: clean.

**Manual checks (if no CLI):**
- Render /depenses with seeded rows across two UTC days: date labels, counts, split, mono costs and the spend-to-date total read from a real server render match hand-computed sums exactly.

## Auto Run Result

Status: done

### Summary of implemented change

Story 4.1 (Table des dépenses par jour): a new derived spend domain (`src/core/spend/service.ts`) — `SPEND_DAY_TIMEZONE` (default UTC, the single AD-10 bucketing authority), `spendFigureOf` (the per-row figure rule: cancelled-unbilled → 0, provider-confirmed `realCost` otherwise the frozen `estimatedCost` flagged « estimé », pending rows included), `bucketSpendByDay` (dayKey per launch day in the one TZ, kind split, exact sums, newest first, no zero-fill) and `spendByDay(userId)` over a new slim terminal-rows port read (`GenerationsPort.listSpendRowsForUser`, no jsonb payload). The Dépenses page is now an async server component rendering the spend-to-date mono total (with the « estimé » suffix when any estimated figure contributes) and a semantic day-bucket table (Date · Générations · Images · Vidéos · Coût, French date labels, mono figures); zero generations keeps the pinned Story 1.5 empty state byte-identical; a route-segment `loading.tsx` renders static skeleton blocks without shimmer.

### Files changed

- `src/ports/generations.port.ts` — added `GenerationSpendRow` (slim projection) + `listSpendRowsForUser` port method.
- `src/adapters/persistence/generations.ts` — implemented the slim terminal-rows query (core-derived status set, user in WHERE, newest first, `toSpendRow` mapper).
- `src/core/spend/service.ts` — NEW: the TZ constant, figure rule, bucketing and page read.
- `src/app/(protected)/depenses/page.tsx` — rewritten as the spend-to-date dashboard (or the pinned empty state).
- `src/app/(protected)/depenses/loading.tsx` — NEW: static skeleton (UX-DR22).
- `tests/spend-core.test.ts`, `tests/depenses-page.test.tsx` — NEW core/page pins.
- `tests/generations-store.test.ts` — extended with the real-SQL pin (projection, WHERE incl. inArray VALUES, order) + trailing newline.
- 12 pre-existing test files — one mechanical `listSpendRowsForUser` stub each for the grown `GenerationsPort`.

### Review findings breakdown

- 37 findings across 4 layers (blind-hunter 20, edge-case 5, verification-gap 4, intent-alignment 8): high 0, medium 3, low 24, false 10, maybe-false 0.
- 8 patch groups applied (re-engaged the same implementation subagent): terminal-status VALUES pin in the store test [medium]; count-cell (Générations/Images/Vidéos) SSR assertions + operator.id call assertion [medium]; TZ-independent dayLabel (calendar-component formatting) [low]; « estimé » suffix on the spend-to-date total [low]; `aria-label` on the table [low]; tautological assertion deleted [low]; trailing newline [low].
- 0 deferred. 10 false findings rejected on their refutation (unbounded read required by the exact-total invariant; desktop-only pinned by UX-DR23; terminal-only pinned by the AC; NOT NULL timestamptz / branded-money write paths make the crash scenarios unreachable; self-referential-formatting, below-page gravity, header/format additions all pinned by UX-DR21 / mockup / architecture spine). 16 further low findings rejected as negligible or pinned elsewhere (recorded in the Review Triage Log with reasons).

### Follow-up review recommendation

`true` (two medium patch groups). Specific unverified risk: the AC's relational invariant — dashboard totals equal to the gallery records — holds by construction (same rows, same figure rule) but was never observed at a real-store cross-surface render; the evidence remains SSR + unit + fake-db pins.

### Verification performed

- `npm run typecheck` — pass (no errors).
- `npm run lint` — pass (clean).
- `npm run test:arch` — pass (7/7; `core/spend` boundary clean).
- `npm run test` — pass: 830 passed / 10 skipped (skips are the pre-existing DB-gated integration files), after the review patches.
- Matrix test audit: all 4 I/O-matrix rows covered by tests that ran and passed (spend-core figure/bucketing pins; depenses-page day rows + total + counts; empty state; loading skeleton).

### Residual risks

- The relational gallery↔dashboard equality is untested at a real-store surface (see follow-up recommendation above).
- Spend-to-date reads ALL terminal rows unbounded by design (capping would violate exactness); latency scales with history — acceptable for the single-user envelope, revisit only if the AC's p95 target is ever observed miss.
