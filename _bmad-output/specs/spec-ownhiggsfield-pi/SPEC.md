---
id: SPEC-ownhiggsfield-pi
companions:
  - ../../planning-artifacts/prds/prd-ownhiggsfield-pi-2026-10-01/addendum.md
  - ../../planning-artifacts/architecture/architecture-ownhiggsfield-pi-2026-10-01/ARCHITECTURE-SPINE.md
sources:
  - ../../planning-artifacts/prds/prd-ownhiggsfield-pi-2026-10-01/prd.md
---

> **Canonical contract.** This SPEC and the files in `companions:` are the complete, preservation-validated contract for what to build, test, and validate. Source documents listed in frontmatter are for traceability — consult them only if you need narrative rationale or prose color this contract intentionally omits.

# Nova Studio v1 — AI generation studio on the user's own API keys

## Why

Regular users of AI aggregators pay a hidden margin inside expiring credits. The same models are available at API price from WaveSpeedAI and OpenRouter, but those APIs are developer-facing: no creative interface, JSON parameters, costs scattered across dashboards. Nova Studio closes that gap for its first user — the author, a short-form creator generating daily images and videos — with a pain-to-solve spec: a creative interface over the author's own provider keys, cost shown before and after every generation, no proprietary credits, no markup on consumption.

## Capabilities

- **CAP-1** — Key management (FR-1, FR-2, FR-3)
  - **intent:** User can connect, test, rename, and delete multiple API keys per provider; keys are encrypted at rest, never re-displayed (last 4 characters only); key balance and spend limit are shown when the provider exposes them.
  - **success:** Connecting a new provider key takes under 2 minutes (stopwatch pass through the Connect step); the plaintext key never appears in logs, browser, or errors; WaveSpeedAI balance is displayed (verified endpoint `GET /api/v3/balance`).

- **CAP-2** — Provider connectors (FR-4, FR-5)
  - **intent:** User can generate through WaveSpeedAI (image) and OpenRouter (image, video, LLM prompt improvement).
  - **success:** A text→image via WaveSpeedAI and a text→video via OpenRouter each complete end-to-end with a recorded cost.

- **CAP-3** — Model catalog & parameter forms (FR-6)
  - **intent:** User sees a model catalog synced from each provider's API and forms generated from the provider's parameter schema.
  - **success:** A newly added provider model appears in the catalog and its form validates parameters before launch (adapter schema is the single validation authority — spine AD-10).

- **CAP-4** — Generation jobs (FR-7)
  - **intent:** User can launch text→image, image→image, text→video, and image→video; requests run server-side and survive tab close; 10 concurrent jobs; live status.
  - **success:** Closing the tab mid-generation still yields the completed artifact and its record on return.

- **CAP-5** — Cost before/after + failure surfacing (FR-8, FR-9, FR-13a)
  - **intent:** User sees a cost estimate recalculated on every parameter change before launch, the real billed cost stored after, flagged "estimated" when the provider doesn't return it, and provider failures translated into plain language with a billed-or-not flag on every failed job.
  - **success:** Every generation record shows an estimate before and a real-or-flagged cost after; every failed job shows a translated provider error plus its billed flag.

- **CAP-6** — Spend dashboard (FR-10)
  - **intent:** User can review spend by day, model, and provider.
  - **success:** Dashboard totals equal the sum of generation rows (derived, no separate ledger — spine AD-5).

- **CAP-7** — Gallery & projects (FR-13)
  - **intent:** User can filter, download, and re-run generations with the same parameters, and group them into one-level projects.
  - **success:** Re-run reproduces identical parameters; project grouping works.

- **CAP-8** — Single-user account (FR-14)
  - **intent:** The single operator signs in with email or Google; no billing.
  - **success:** Only the operator account can access the app; sign-in works by both methods.

## Constraints

- A user's API key is money — protected like a card number: envelope encryption, plaintext in the worker process only, never in logs, browser, or database (spine AD-3). Zero key-handling incidents tolerated.
- Provider calls originate server-side only; a generation survives tab close; 10 concurrent jobs (spine AD-4).
- Never a margin on consumption: the user pays providers directly at API price; no proprietary credits, no resale.
- Cost accuracy: real cost read from the provider's API when exposed, otherwise catalog price × parameters marked "estimated"; prices and catalog synced daily.
- EU hosting end to end (VPS, Neon Postgres, object storage); solo performance: < 200 ms p95 outside generation, estimate < 500 ms.
- Moderation is provider-side plus a refusal-translation layer; illegal content (CSAM, non-consensual deepfakes) is blocked.
- The ten invariants of `ARCHITECTURE-SPINE.md` (AD-1…AD-10) bind every build downstream.

## Non-goals (v1)

- Preset library; Stripe subscription billing; team spaces and per-member caps; multi-account.
- fal.ai and Replicate connectors (opening prep).
- Spend caps (FR-11), multi-model comparison (FR-12), push/email notifications (FR-13b), CSV export and per-project spend view (FR-13c) — P1, first opening candidates.
- Audio, upscale, lip-sync, variant batches (FR-15) — P1, on demand.
- Back-office admin beyond logging; AI Act labeling and full public-launch compliance machinery.

## Success signal

The author's daily generation runs through Nova Studio instead of the aggregator — every generation shows a cost estimate before launch and the real billed cost after, and no key-handling incident occurs.

## Assumptions

- v1 is personal use (single operator); the public opening is deferred; the transition to the commercial phase is the author's go decision, not a metric gate.
- WaveSpeedAI `/result` carries no cost field (verify with a fixture at adapter dev) — real cost reconciles via `POST /api/v3/billings/search`.
- OpenRouter `usage.cost` under BYOK equals the upstream model cost (verify with a fixture; `is_byok` captured on the row).
- Video is served by the OpenRouter connector; WaveSpeedAI P0 scope is image (PRD delta adopted 2026-10-01); the operator's VPS is EU-resident (region to confirm).

## Open Questions

- Do provider ToS explicitly allow a third-party tool using the client's key? (legal review at opening prep; does not block v1 solo.)
- At opening: subscription, one-time purchase, or open-source core with hosted offering? Offer Nova credits for beginners without keys? (opening-phase decisions.)