# Epic 4 Context: Tableau de bord Dépenses

<!-- Generated from planning artifacts. Regenerate with compile-epic-context if planning docs change. -->

## Goal

The operator reviews what their generations cost — bucketed by day, broken down by provider and model — on a table-first dashboard whose totals match the gallery records exactly. This is the "know precisely what a TikTok clip cost" payoff of the product: every figure on the surface is derived from the same generation rows the gallery shows, so there is a single money truth and no dashboard drift.

## Stories

- Story 4.1: Table des dépenses par jour
- Story 4.2: Breakdowns par fournisseur et modèle

## Requirements & Constraints

- The dashboard aggregates spend by day, model, and provider for all terminal generations (completed, failed, cancelled — every terminal row is accounted for).
- Totals must match the sum of the generation rows exactly — no separate ledger, no manual entries, no duplicated cost store.
- Estimated-cost rows are included in totals and shown distinctly (the « estimé » flag travels with the figure).
- Spend surfaces show spend-to-date only — never a derived "remaining" (that would drift against the never-persisted balance).
- Empty state when no generation exists: « Aucune génération pour l'instant » + CTA to Créer; loading state renders static skeleton blocks (no shimmer).
- The surface responds in < 200 ms p95 outside generation.
- Money microcopy everywhere: exact real figures in mono, currency normalized to $, French formatting (comma decimal, non-breaking space before $, e.g. « 0,057 $ »), never « ≈ », never a credits unit.
- Status/selection is never color-only (icon + label always paired); standard accessibility floor applies (keyboard reachability, visible focus ring, contrast ≥ 4.5:1 body text, reduced motion honored).

## Technical Decisions

- Spend is a derived query domain, not stored data: dashboard figures come exclusively from queries over the `generations` rows in `core/spend` (the app layer calls core only — hexagonal boundary; no direct DB or adapter access from UI/route handlers).
- Each terminal `generations` row carries `estimated_cost` (frozen at enqueue) plus `real_cost` with `cost_source ∈ {provider, estimated}`. The dashboard reads these as stored; it does not re-estimate.
- Day bucketing uses one named timezone constant in `core/spend` (default UTC), applied in queries only — one bucketing authority, never per-surface logic.
- Balance is never persisted and lives on a separate read path (worker-executed balance fetch); the Dépenses surface never derives a balance or "remaining" figure from spend.
- Money values are branded `MicroUsdInt` at every boundary; convert to formatted USD only at UI edges.
- Every spend mutation or query path is a server action or route handler behind the single-user session; all tables carry `user_id`.
- No saved filters in v1: selecting a provider/model row is visual + numeric isolation across the visible day range, not a persisted view.

## UX & Interaction Patterns

- Table-first: day-bucket rows with date, generation count, image/vidéo split, and total cost in mono (header tertiary 12 px).
- Per-provider and per-model breakdowns render as neutral 6 px bars — surface-raised fill on the app track. The accent never decorates data; it marks selection only via a 2 px accent left bar on the selected row, with the figures isolating that provider/model across the visible day range.
- The surface is a Top bar destination (« Dépenses ») rendered as a full-height page under the bar, 1200 px content column, dark token palette, 4 px spacing base.
- Deletion of a generation (gallery) removes it from derived spend totals — the dashboard always reflects current rows.

## Cross-Story Dependencies

- Depends on Epic 2: generation rows with terminal-state `real_cost` + `cost_source` and the « estimé » flag must exist before any spend figure is meaningful.
- Depends on Epic 1: design tokens, Top bar with the Dépenses destination, and the single-user auth envelope.
- Shares the money truth with Epic 3: gallery and dashboard read the same generation rows — any change to cost storage or deletion semantics (Epic 3 cancelable delete) directly affects dashboard totals.
