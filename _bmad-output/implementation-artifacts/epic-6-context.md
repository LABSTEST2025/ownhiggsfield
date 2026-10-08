# Epic 6 Context: Clarté des coûts — solde et usage de clé

<!-- Generated from planning artifacts. Regenerate with compile-epic-context if planning docs change. -->

## Goal

The operator always sees the remaining credit of their OpenRouter key — or « illimité » when the key has no cap — plus their usage counters, in the key panel and the always-visible balance pill. Today an uncapped key displays no balance at all (the balance read collapses an unlimited key into "no data"), leaving a mute key panel exactly where cost-before-launch clarity matters most. This epic makes the balance read trust the provider's remaining-credit figure directly and never renders an empty or zero balance where the truth is "unlimited".

## Stories

- Story 6.1: Exact key balance — `limit_remaining` + « illimité » + usage counters

## Requirements & Constraints

- The displayed balance is the provider's remaining credit read directly from the key endpoint — never a derived calculation (the previous `limit − usage` computation is the root cause of the missing balance and is retired).
- A key with no spend cap displays **« illimité »** — never an empty balance, never « 0 ».
- A capped key displays its remaining credit as-is; a remaining of zero stays coherent on the key row (alert treatment rather than the balance disappearing).
- Usage counters appear alongside the balance in the key panel: all-time usage plus daily / weekly / monthly usage. They live in the key panel only — they must not crowd the generation cards.
- When the balance read fails (network, revoked key), the last known balance stays displayed with its timestamp — never an empty display.
- Key secrecy is unchanged: only the last-4 characters are ever shown; the keys API returns id / label / provider / last-4 / status and never key material — the balance is fetched out-of-band through the worker path and never appears in the keys API.

## Technical Decisions

- Balance is never persisted; it has exactly one read path, executed in the worker. The web process never decrypts keys — the plaintext key exists only in the worker process at provider-call time, and jobs carry a key id, never key material. Balance fetches (including the key-panel refresh) go through that worker path.
- **The unlimited state must survive end-to-end.** The OpenRouter key endpoint returns the remaining credit directly; `null` there means *unlimited*, which is semantically different from "provider does not expose a balance" (the existing not-exposed case for other providers). The balance model and display must distinguish the two instead of collapsing both to null/"no balance".
- OpenRouter usage data rides on the same key endpoint response (`usage` all-time, `usage_daily` / `usage_weekly` / `usage_monthly`; `byok_usage*` and `is_free_tier` are also present but are not required for display).
- Money stays a branded integer micro-USD at every core/port boundary, converted exactly once in the adapter; UI formats to USD only at display edges.
- One authority per derived value: the balance pill and key panel show the provider's remaining credit; spend surfaces (Dépenses) show spend-to-date and never a derived "remaining" — the two must not drift or swap semantics.
- Live updates flow through the worker path; balance figures render in mono type.

## UX & Interaction Patterns

- The balance pill is always visible in the top bar on every surface, in mono 12 px, with a success dot; it opens the key panel. The pill shows the live provider balance (not spend-to-date) and signals a low balance with the warning color plus icon+label — never color-only.
- Key panel rows: provider, user label, last-4 only, live balance where exposed; when a provider exposes no balance at all, the pill and rows show « — » with a tooltip (« Solde non exposé par ce fournisseur ») — distinct from the « illimité » case.
- All numbers (balance, usage) render as exact figures in mono, French-formatted: comma decimal, non-breaking space before $, no rounding, no proprietary units.
- Insufficient balance at launch disables the Generate button with the shortfall (« il manque X $ ») — the balance read this epic feeds must be reliable enough to support that behavior.

## Cross-Story Dependencies

- Single-story epic. It builds on the v1 key vault and balance worker job (hexagonal port contract, envelope encryption, worker-only plaintext) — it amends their balance semantics rather than adding a second read path.
- If the balance pill or key-panel markup is covered by pinned byte-identical render tests, the new renders are re-pinned — the pinning tests are updated, never deleted.
