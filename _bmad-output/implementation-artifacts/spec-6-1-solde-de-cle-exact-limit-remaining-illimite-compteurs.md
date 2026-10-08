---
title: 'Story 6.1 — Exact key balance: `limit_remaining`, « illimité », usage counters'
type: 'feature'
created: '2026-10-08'
baseline_revision: 1e28bb586b6d1789009f149b7294cbc37c3984d3
status: 'done'
review_loop_iteration: 0
followup_review_recommended: true
context:
  - '{project-root}/_bmad-output/planning-artifacts/docs/sprint2-debug-learnings.md'
  - '{project-root}/_bmad-output/implementation-artifacts/epic-6-context.md'
warnings: []
deferred: []
---

<intent-contract>

## Intent

**Problem:** An uncapped OpenRouter key displays no balance at all: the adapter computes `limit − usage` and collapses a `null` limit to "no balance exposed" (the live-verified root cause in sprint2-debug-learnings — `data.limit_remaining` gives the remaining credit directly, `null` = unlimited). The key panel shows no money data either, while UX-DR23 requires « illimité » display plus usage counters.

**Approach:** Read the remaining credit directly from `data.limit_remaining` on `GET /api/v1/key` (retiring the `limit − usage` computation), carry an explicit `unlimited` flag and the usage counters through the one existing balance read path (adapter → worker job output → core mapping), render « illimited »/« illimité » instead of an empty or zero balance, display the usage counters in the key panel only, and keep the last known balance visible with its as-of timestamp when a read fails.

## Boundaries & Constraints

**Always:**
- `data.limit_remaining` is displayed AS-IS — never recomputed from `limit − usage` (verified live contract, 2026-10-05).
- `limit_remaining === null` means UNLIMITED — a distinct state from "provider exposes no balance" (« — » + tooltip); never rendered empty or « 0 ».
- Balance is never persisted (AD-10); "last known" on a failed read lives client-side only (the last adopted value + its client adoption time) — no new storage, no second read path.
- Money crosses ports as branded micro-USD, converted exactly once via `microsFromUsd`; UI formats French USD (`formatUsd`) in mono.
- One authority per derived value: pill/panel show remaining credit; Dépenses keeps spend-to-date.
- Key secrecy unchanged: last-4 only; job payloads stay keyId-only.
- Affected pinning tests are re-pinned (updated), never deleted (NFR-4).

**Never:**
- Never add a second balance read path or persist balance/usage counters in any domain table.
- Never show usage counters on generation cards, the pill's compact display, or the Job strip — counters live in the key panel only.
- Never fabricate counters when the provider response lacks them (absent → « — » / null, never 0).
- Never let a failed read blank a previously displayed balance.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Uncapped OpenRouter key | `data.limit_remaining === null` | Pill + key row render **« illimité »** with the success dot (UX-DR23 — never empty, never « 0 ») | No error expected |
| Capped key | `data.limit_remaining: 7.5` | Pill + key row render exactly **7,50 $** (no `limit − usage` computation anywhere) | No error expected |
| Zero remaining | `data.limit_remaining: 0` | Renders 0,00 $… as a real value with the low-balance alert treatment (⚠ + « Solde bas », warning color + icon+label) — present, not absent | No error expected |
| `limit_remaining` absent/not-finite/negative | Fixture without the field | Mapped to the existing **not-exposed** state (« — » + « Solde non exposé par ce fournisseur ») — distinct from unlimited | No error expected |
| WaveSpeed key | `/v3/balance` shape | Unchanged value mapping; `unlimited: false`, `usage: null` → no counters rendered | No error expected |
| Balance read fails (error output, lost job, poll exhausted, enqueue failure) | Any of the existing failure vocabularies | `unavailable` → UI keeps the LAST KNOWN balance (or « illimité ») displayed **with its as-of timestamp**; no prior known value → plain unavailable state as today | Retryable — next refresh retries; never an empty replacement |
| Usage counters present | `usage`, `usage_daily/weekly/monthly` numbers | Key panel row shows all-time + daily/weekly/monthly in mono French format; absent fields render « — » | No error expected |

</intent-contract>

## Code Map

- `src/ports/provider.port.ts` -- `BalanceReport` DTO pinned here (single port definition): currently `{ balanceMicroUsd: MicroUsdInt | null }`. Extend with `unlimited: boolean` and `usage: UsageCounters | null` (new `UsageCounters` interface: `{ allTime, daily, weekly, monthly }`, each `MicroUsdInt | null`).
- `src/adapters/openrouter/adapter.ts` -- `getBalance` (line ~297) is the key-test primitive AND the balance producer; wire type `OpenRouterKeyResponse` (line ~41) currently has `limit`/`usage` only. Add `limit_remaining`, `usage_daily`, `usage_weekly`, `usage_monthly`; replace the `limit − usage` computation (line ~320-324) with the direct read + closed mapping. Disabled/401/403 classification unchanged.
- `src/adapters/wavespeed/adapter.ts` -- `getBalance` (line ~63, return ~116): add `unlimited: false, usage: null` to satisfy the closed DTO.
- `src/ports/jobs.port.ts` -- `BalanceJobOutput` balance case (~line 95): extend with `unlimited` + `usage` (import `UsageCounters` from provider.port). Batch-1 output stored in `pgboss.job.output` — keep it JSON-serializable plain data.
- `src/worker/handlers.ts` -- `createBalanceHandler` (~line 205): passthrough of the extended report fields; key-TEST handler (~line 171) still discards the value — untouched. The ONE balance read path (AD-3/AD-10) is unchanged.
- `src/core/keys/balance.ts` -- `BalanceView` closed vocabulary + `mapBalanceOutput` + `balanceSnapshot` (newest-active-key). Add the `unlimited` state, extend mapping for `unlimited`/`usage`, and add a per-key variant `keyMoneySnapshots(userId)` reusing the same enqueue/poll machinery (extract a shared internal read helper keyed by a `SafeKeyRecord`; poll the per-key jobs concurrently within the same bounded budget). Low-balance threshold constant stays.
- `src/core/keys/index.ts` -- export the new types/function (mirror of existing re-exports).
- `src/app/actions/keys.ts` -- server actions; add `keyMoneySnapshotAction` (session-scoped, French errors, same `ActionResult` idiom).
- `src/components/balance-pill.tsx` -- pill + `startBalanceRefreshLoop` (single-flight, visibility-gated, errors keep last state — but `unavailable` ADOPTION currently replaces a value: that is the staleness gap). Add « illimité » render + last-known-with-timestamp display (client-side `adoptedAt` on value/unlimited adoption; `Intl` fr-FR time, client-only — never rendered during SSR to avoid hydration mismatch).
- `src/components/generate-button.tsx` -- `generateButtonModel` (~line 56): the not-comparable branch (no-key/not-exposed/unavailable/null) must include `unlimited` (no gating possible — enabled with estimate only).
- `src/components/key-panel.tsx` -- rows show provider/label/last-4/status only today (no money). Add a per-row money segment + counters line, fed by `keyMoneySnapshotAction` on mount + interval while visible (reuse the refresh-loop idiom; keep single-flight + visibility-gating + error-keeps-last-known). Counters live ONLY here.
- `fixtures/openrouter/key-test-200.json` -- pinned key-response fixture: add `limit_remaining: 7.5` + counter fields (additive — live-verified shape).
- `fixtures/openrouter/key-balance-unlimited-200.json` -- NEW: `limit_remaining: null` (uncapped) fixture.
- `tests/provider-adapters.test.ts` -- pins `getBalance` against the fixtures (~line 53): extend with capped-exact/unlimited/absent/zero cases.
- `tests/keys-balance.test.ts` -- pins the `BalanceView` mapping vocabulary: add unlimited/usage/zero cases + `keyMoneySnapshots` per-key policy.
- `tests/worker-balance-handler.test.ts` -- pins job-output passthrough: extend for `unlimited`/`usage`.
- `tests/balance-pill.test.tsx` -- pins pill states + refresh loop: add « illimité » render and staleness behavior; re-pin the whole-dollar display pin if touched.
- `tests/generate-button.test.tsx` -- pins the gating matrix: add the unlimited not-comparable case.
- `tests/key-panel.test.tsx` -- SSR/behavior pins for the panel: add counters + per-row money pins.
- `tests/api-keys-route.test.ts` -- unchanged contract (`SafeKeyRecord` gains nothing; no balance ever in the keys API).
- `tests/architecture.test.ts` -- must keep passing: no new cross-boundary imports beyond the existing scoped registrations.

## Tasks & Acceptance

**Execution:**
- `src/ports/provider.port.ts` -- extend `BalanceReport` with `unlimited: boolean` and `usage: UsageCounters | null`; add the `UsageCounters` DTO -- the port DTOs are the single definition point.
- `src/adapters/openrouter/adapter.ts` -- read `data.limit_remaining` as-is (`null` → `unlimited: true, balanceMicroUsd: null`; finite non-negative number → `microsFromUsd` exactly once; absent/not-finite/negative → `unlimited: false, balanceMicroUsd: null`); carry the counters through `UsageCounters` (each field converted once, absent → `null`) -- retires the `limit − usage` root cause.
- `src/adapters/wavespeed/adapter.ts` -- return `unlimited: false, usage: null` -- keep the closed DTO total.
- `src/ports/jobs.port.ts` -- extend the `BalanceJobOutput` balance case with `unlimited` + `usage` -- the job output is the only carrier across processes.
- `src/worker/handlers.ts` -- passthrough the extended fields in `createBalanceHandler` -- the one balance producer.
- `src/core/keys/balance.ts` -- add `{ state: "unlimited"; provider: string; label: string }` to `BalanceView`; map unlimited before not-exposed; add `KeyMoneyView` (value/unlimited/not-exposed/unavailable + `usage`) and `keyMoneySnapshots(userId)` over active keys via the shared read helper -- pill mapping + per-key panel data on the SAME read path.
- `src/core/keys/index.ts` -- export `KeyMoneyView`, `UsageCountersView`, `keyMoneySnapshots` -- surface entry point.
- `src/app/actions/keys.ts` -- add `keyMoneySnapshotAction` returning `{ keyId, money }` per active key -- thin, session-scoped, French errors.
- `src/components/balance-pill.tsx` -- render « illimité » (success dot, tooltip `Solde illimité · provider · label`, accessible name includes it); on adopting `unavailable`, keep the last known value/unlimited displayed with `· à HH:MM` (client-side only) and a matching tooltip note -- AC 1 + 4.
- `src/components/generate-button.tsx` -- `unlimited` joins the not-comparable branch -- an unlimited balance cannot gate an estimate.
- `src/components/key-panel.tsx` -- per-row money segment (value / « illimité » / « — » with tooltip / last-known-with-timestamp; low balance = warning + ⚠ + label) and a mono counters line (`Usage : 2,50 $ · jour 0,80 $ / semaine 1,90 $ / mois 2,50 $`, absent fields « — »), fetched on mount + interval while visible -- AC 3 + 4; nothing added to cards/strip.
- `fixtures/openrouter/key-test-200.json` -- add `limit_remaining: 7.5` + counter fields (additive) -- the pinned capped contract.
- `fixtures/openrouter/key-balance-unlimited-200.json` -- NEW uncapped fixture (`limit_remaining: null`) -- pins the unlimited contract.
- `tests/provider-adapters.test.ts`, `tests/keys-balance.test.ts`, `tests/worker-balance-handler.test.ts`, `tests/balance-pill.test.tsx`, `tests/generate-button.test.tsx`, `tests/key-panel.test.tsx` -- extend pins per the Code Map rows and the I/O matrix (including unit tests for the matrix edge cases); re-pin any affected existing pin -- NFR-4.

**Acceptance Criteria:**
- Given an OpenRouter key with `limit_remaining: null`, when the pill and the key row render, then « illimité » is displayed with the success dot — never an empty balance, never « 0 » (UX-DR23), and the not-exposed (« — » + tooltip) state remains a distinct state for providers without a balance.
- Given a capped key with `limit_remaining: 7.5`, when the balance read completes, then the pill and the key row display exactly 7,50 $, and a unit test pins that no `limit − usage` computation remains on the read path.
- Given `limit_remaining: 0`, when the balance read completes, then a real 0-value renders with the warning alert treatment (icon + « Solde bas »), and the row/pill stay coherent (never absence).
- Given the key panel renders, then each active-key row shows the usage counters (all-time + daily/weekly/monthly) in mono French format, absent fields as « — », and no counter appears on generation cards, the pill's compact display, or the Job strip.
- Given a balance read failure after a successful one, when the UI renders, then the last known balance (or « illimité ») stays displayed with its as-of timestamp; given no prior known value, the plain unavailable state renders as today.
- Given the generate button with an unlimited balance view, when the estimate exists, then the button stays enabled with the estimate only (unlimited never gates or disables).
- Given the balance never-persisted rule, when any test or code path is inspected, then no domain table, key API response (`/api/keys`), or server-side store gains a balance or usage field.

## Review Triage Log

### 2026-10-08 — Review pass
- verdicts: 22 findings — high 0, medium 3, low 16, false 2, maybe-false 0, low→patch corrected on verification 1 (BH-5)
- findings (layers in order: blind-hunter BH-1..16, edge-case E-1..3, verification-gap VH-1..3, intent-alignment IA-1..2):
  - `[low]` `[patch]` BH-1 epic-6-context says the keys API returns balance — `src/app/api/keys/route.ts` pins the safe shape (provider/label/last4/status/lastTestCode/createdAt) with no balance ever; fixed the context doc line to state the balance is fetched out-of-band via the worker path and never appears in the keys API.
  - `[low]` `[reject]` BH-2 spec Approach line contains « illimited » typo — the fix would edit this build's spec, which is out of scope for triage.
  - `[low]` `[reject]` BH-3 not-exposed mapping drops usage counters when `limit_remaining` is absent — off-contract shape (live-verified 2026-10-05: the field is always present, number or null); adding a usage field to the not-exposed variant grows the closed vocabulary for a case the provider never sends.
  - `[low]` `[reject]` BH-4 adapter returns an all-null counters object instead of null for bare responses — the rendered all-dash line (« — » per field) is exactly what the I/O matrix specifies for absent fields; the all-absent response itself is off-contract (live response carries counters).
  - `[low]` `[patch]` BH-5 fetch-level failure (ok:false/throw) keeps the last balance WITHOUT the « à HH:MM » marker (presented as live) — VERIFICATION CORRECTED THE FIRST VERDICT: the mounted fail-after-success pins (VH-2/VH-3) demonstrated the bad outcome concretely; patched together with the same root cause — a fetch-level failure now adopts the unavailable view (pill) / degrades known rows (panel), routing the failure through the existing staleness decoration.
  - `[low]` `[patch]` BH-6 + E-1 stale tooltip loses the retry context (« réessayez ») — patched: stale pill/row tooltips now keep the unavailable retry hint alongside « dernier relevé · à HH:MM ».
  - `[low]` `[reject]` BH-7 + E-2 pill and panel each enqueue their own balance job for the same key — verified as designed: both surfaces read through the ONE sanctioned path (AD-10 forbids the caching/persistence a dedupe would need); cost is one extra key-endpoint read per minute, no correctness or drift harm.
  - `[low]` `[reject]` BH-8 keyMoneySnapshots fan-out can overrun the bounded poll with many keys — graceful degradation to the retryable unavailable state; v1 solo scale is 1–2 active keys, far inside the 8 s budget; budget-scaling adds machinery for a case the product shape excludes.
  - `[low]` `[reject]` BH-9 lastKnownMoney accumulates entries for deleted keys — entries are never read after the row leaves the list (behavior already correct); the residual cost is a few bytes per deleted key per session.
  - `[low]` `[patch]` BH-10 SSR placeholder pin is too weak (matches any element with that class) — patched: the pin now asserts the « — » money placeholder on the active row and no money segment on the pending row.
  - `[low]` `[patch]` BH-11 row money explanations are title-only (not reliably announced) — patched: the money segment carries an aria-label combining the balance and its explanation (pill idiom).
  - `[false]` `[reject]` BH-12 edge-case bodies inline instead of fixture files — house idiom already uses inline `JSON.stringify` stub bodies for edge cases in provider tests (e.g. tests/openrouter-generation.test.ts); fixtures pin the primary contract shapes.
  - `[low]` `[patch]` BH-13 trailing blank line deleted from the pinned fixture — restored (byte hygiene on a pinned contract file).
  - `[low]` `[patch]` BH-14 + IA-1 mounted wiring for staleness unpinned (same root cause as VH-2/VH-3) — patched via the mounted tests below.
  - `[low]` `[patch]` BH-15 UsageCountersView duplicates the port's UsageCounters shape — patched: aliased to the port DTO (single definition point).
  - `[false]` `[reject]` BH-16 empty Review Triage Log heading — template section, populated by this very pass.
  - `[low]` `[patch]` E-3 isUsageCounters awkward `=== true ? : false` ternary — patched as a direct simplification alongside the alias patch.
  - `[medium]` `[patch]` VH-1 keyMoneySnapshotAction is never executed by any test (pre-verified gap finding) — a wrong result envelope would leave the panel money column silently empty with the suite green; patched: keys-actions.test.ts pins session-denial, happy path and generic failure for the real action.
  - `[medium]` `[patch]` VH-2 BalancePill's last-known adoption wiring never runs under renderToString — a reverted onAdopt would blank the balance undetected; patched: mounted fail-after-success pill test pins the staleness AC at the component (and exposed the BH-5 fetch-failure gap, fixed in the same pass).
  - `[medium]` `[patch]` VH-3 KeyPanel's lastKnownMoney wiring only exercised on the happy path — patched: mounted fail-after-success panel test pins per-row staleness.
  - `[low]` `[reject]` IA-2 AC3 negative half (no counters on generation cards/Job strip) unpinned — those components are untouched by the diff and contain no counter code; negative pins in unrelated test files are scope creep (construction guarantee).
  - `[low]` `[reject]` IA-1 note that ACs are verified at seams rather than mounted end-to-end — descriptive divergence, addressed by the VH-2/VH-3 mounted-test patches for the AC4 staleness core; the remaining seam-level verification (SSR string pins) is the house test idiom.

## Design Notes

- The `unlimited` flag is a REQUIRED field on `BalanceReport`/`BalanceJobOutput` (not optional): both adapters state it explicitly, keeping the DTO closed — an absent flag can never silently re-collapse to the old bug.
- Staleness is CLIENT-side by design (AD-10): the server cannot supply "last known" because nothing persists a balance. The pill/panel track the last adopted money view + adoption time; an `unavailable` adoption decorates rather than replaces it.
- Timestamp rendering must be client-only (computed after a failed refresh) so SSR output stays stable — no hydration mismatch.
- Unlimited is not "no gating": the button cannot prove an unlimited balance covers an estimate, so it stays enabled (same idiom as not-exposed), never disabled with a fabricated shortfall.

## Verification

**Commands:**
- `npm run typecheck` -- expected: no errors (extended DTOs are total).
- `npm run lint` -- expected: clean.
- `npm run test` -- expected: all pass; new pins cover the I/O matrix rows (capped-exact, unlimited, absent, zero, staleness, counters) and existing pins are re-pinned, not deleted.

**Manual checks (if no CLI):**
- With an uncapped dev key: pill shows « illimité »; key panel row shows « illimité » + usage counters in mono.
- Kill the network and trigger a refresh: the last known balance stays visible with its timestamp.

## Auto Run Result

Status: done

### Summary of implemented change

Story 6.1 — the OpenRouter balance read now consumes `data.limit_remaining` AS-IS (the `limit − usage` computation is retired), carries a REQUIRED explicit `unlimited` flag plus the usage counters through the one existing read path (adapter → worker job output → core mapping → surfaces), renders « illimité » (never empty, never « 0 »), displays the usage counters in the key panel only, and keeps the last known balance (or « illimité ») displayed with its as-of timestamp on any failed read — including fetch-level failures, which adopt the unavailable view so the staleness decoration applies. Zero remaining stays a real value with the low-balance alert treatment. No balance/usage value is persisted anywhere (AD-10) — the keys API contract is unchanged.

### Files changed

- `src/ports/provider.port.ts` — `BalanceReport` extended (required `unlimited`, `usage: UsageCounters | null`); new `UsageCounters` DTO.
- `src/ports/jobs.port.ts` — `BalanceJobOutput` balance case extended with `unlimited` + `usage`.
- `src/adapters/openrouter/adapter.ts` — `getBalance` reads `limit_remaining` as-is (`null` → unlimited; finite ≥ 0 → converted once; absent/not-finite/negative → not-exposed); counters converted once each; `limit − usage` retired.
- `src/adapters/wavespeed/adapter.ts` — closed DTO stated (`unlimited: false`, `usage: null`).
- `src/adapters/queue/pg-boss-queue.ts` — output guard requires the `unlimited` flag and well-formed counters; pre-6.1 outputs degrade to retryable `lost`.
- `src/worker/handlers.ts` — balance handler passes `unlimited`/`usage` through (the ONE read path unchanged).
- `src/core/keys/balance.ts` — `BalanceView` gains `unlimited`; `KeyMoneyView`/`KeyMoneySnapshot`/`keyMoneySnapshots` (per-key, same read machinery); `UsageCountersView` aliased to the port DTO.
- `src/core/keys/index.ts` — new exports mirrored.
- `src/app/actions/keys.ts` — new `keyMoneySnapshotAction` (session-scoped, French errors).
- `src/components/balance-pill.tsx` — « illimité » render + client-side last-known staleness (`pillRenderState`, `formatAsOf`, `LastKnownBalance`); fetch-level failures adopt unavailable; genericized `startBalanceRefreshLoop<T>`.
- `src/components/key-panel.tsx` — per-row money segment (value/« illimité »/« — »/last-known+timestamp; ⚠ Solde bas) + mono usage-counters line (panel only); aria-label on the money segment; shared refresh driver with failure degradation.
- `src/components/generate-button.tsx` — `unlimited` joins the not-comparable branch (never gates).
- `fixtures/openrouter/key-test-200.json`, `fixtures/openrouter/key-balance-unlimited-200.json` — capped contract re-pinned additively; new uncapped fixture.
- Tests: `provider-adapters`, `keys-balance`, `worker-balance-handler`, `queue-balance`, `balance-pill`, `balance-pill-mount` (new), `key-panel`, `key-panel-mount`, `keys-actions`, `generate-button` + mock-shape re-pins across the suite — all pins updated, none deleted.

### Review findings breakdown

- 22 findings triaged (blind-hunter 16, edge-case 3, verification-gap 3, intent-alignment 2): high 0, medium 3, low 16, false 2; one low verdict corrected to patch on verification (BH-5).
- Patched entries (7 groups): VH-1 action test pins (medium); VH-2/VH-3/BH-14/IA-1/BH-5 mounted staleness pins + fetch-failure decoration (medium); BH-6/E-1 stale-tooltip retry context; BH-11 money-segment aria-label; BH-15 `UsageCountersView` alias (+E-3 guard simplification); BH-13 fixture trailing newline; BH-10 strengthened SSR pin; BH-1 epic-6-context keys-API line corrected.
- Deferred: none.
- Rejected (with reasons in the triage log): BH-2 (fix edits this build's spec), BH-3/BH-4 (off-contract shapes; closed vocabulary), BH-7/E-2 (per-surface reads are the architecture; AD-10 forbids the needed caching), BH-8 (graceful degradation at solo scale), BH-9 (entries never read post-removal), BH-12/BH-16 (no defect — house idiom / template section), IA-2 (construction guarantee; scope creep).

### Follow-up review recommendation

`true` — two or more medium entries were patched (VH-1, VH-2, VH-3). Named unverified risk: the fetch-failure staleness path is pinned by the new mounted tests only against mocked action failures; the real provider contract (`limit_remaining` on a live uncapped key, live counters) is verified per the PO's 2026-10-05 live check but not re-verified live in CI.

### Verification performed

- `npm run typecheck` — clean.
- `npm run lint` — clean.
- `npm run test` — 982 passed, 10 skipped (2 DB-integration files without `TEST_DATABASE_URL`).
- Matrix test audit — every I/O & Edge-Case Matrix row covered by at least one executed, passing test (capped-exact + non-recomposition pin, unlimited, absent/negative, zero, WaveSpeed closed fields, staleness incl. fetch-level failure, counters present/absent).
- Unified diff of all changes since baseline `1e28bb586b6d1789009f149b7294cbc37c3984d3` read and judged (not the implementer's report).

### Residual risks

- The live provider shape rests on the PO-verified 2026-10-05 contract; a provider-side change to `GET /api/v1/key` (e.g. dropping `limit_remaining`) degrades to the distinct not-exposed state rather than an error, but would need a live re-check.
- With many active keys, per-key jobs polled within the shared 8 s budget can degrade rows to the retryable unavailable state at refresh time (solo scale: 1–2 keys — well inside the budget).
