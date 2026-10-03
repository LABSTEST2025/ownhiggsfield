# Epic 2 Context: Créer & Lancer avec coût live

<!-- Generated from planning artifacts. Regenerate with compile-epic-context if planning docs change. -->

## Goal

The operator creates image and video generations from the Créer surface — prompt, four typed reference slots, parameters generated from the provider's schema, and a live cost estimate inside the Generate button (< 500 ms). Launched jobs are owned by the server, survive tab close (up to 10 concurrent), are tracked live in the job strip, and failures are surfaced in plain French with a billed-or-not flag and one-click retry. This epic is the product's core value: cost-before and cost-after on every generation, with no money question ever left open.

## Stories

- Story 2.1: Connecteurs & contrat ProviderPort
- Story 2.2: Catalogue synchronisé & formulaires de paramètres
- Story 2.3: Estimation de coût live dans le bouton Générer
- Story 2.4: Prompt bar avec références typées
- Story 2.5: Lancement serveur & cycle de vie des jobs
- Story 2.6: Suivi live — job strip, cartes 5 états & notification
- Story 2.7: Échecs en français clair & réconciliation des coûts

## Requirements & Constraints

- Image (text→image, image→image) and video (text→video, image→video) generation are both in scope. WaveSpeedAI serves image only at P0; video is served by the OpenRouter connector.
- The model catalog is synced daily from each provider's API; parameter forms are generated from the provider's schema — never hand-built parameter JSON.
- The pre-launch cost estimate recalculates on every parameter change in under 500 ms and is frozen once a job is enqueued.
- Real cost is fetched after generation and stored with the result; when the provider doesn't return a figure, the estimate is kept and flagged « estimé ».
- Provider failures are translated into plain French (insufficient balance, revoked key, content refused, timeout, invalid parameter) with a billed-or-not flag on every failed or cancelled job. Silent money is never acceptable.
- In-app completion/failure notification (toasts); video completions get a specific in-app notification. Push/email is out of scope.
- Moderation is provider-side plus a refusal-translation layer; illegal content must be blocked. Full compliance machinery is deferred.
- Performance: interface < 200 ms p95 outside generation; cost estimate < 500 ms; up to 10 concurrent jobs.

## Technical Decisions

- Hexagonal boundary: UI, route handlers, and worker call core functions only — never adapters, the database, or provider SDKs directly. One Next.js app + one pg-boss worker over a single TypeScript core.
- One versioned `ProviderPort` contract pins the DTOs (`GenerationRequest`, closed `ProviderStatus` vocabulary, `ProviderOutputs`, `BalanceReport`, `BillingRecord`) with methods `submit/poll/cancel/getBalance/getBillingRecords`. Estimation is NOT on the port. A type-level contract test asserts every adapter `satisfies ProviderPort`. OpenRouter also exposes the LLM prompt-improvement path via `LlmPort` (server-side chat completions).
- Adapters convert provider floats to branded `MicroUsdInt` exactly once (round half-even, raw value retained); money formatting happens only at UI edges.
- Server owns every generation: a launch enqueues a pg-boss job and inserts a `generations` row in the same Postgres transaction (native Drizzle adapter, exactly-once). The worker polls the provider, streams status into the row, and uploads outputs before marking `completed`. The UI reads status from the row (poll endpoint), never from provider APIs.
- Closed status machine `queued → running → completed | failed | cancelled` with a `billed` flag on every terminal state (cancelled included — mid-run cancels may still incur charges). Crash recovery sweeps stuck-`running` rows to `failed` with `cost_source: estimated` and a `stale` flag.
- Cost lives on the generation row; spend is derived, never a ledger: `core/cost.estimate()` is the sole writer of `estimated_cost`; terminal rows carry `real_cost` + `cost_source ∈ {provider, estimated}`.
- Real-cost reconciliation is per provider capability: OpenRouter `usage.cost` stored as `provider` (verify BYOK semantics with a fixture first; capture `is_byok`); WaveSpeedAI reconciles against its billings-search endpoint on both terminal states — its result payload carries no cost field (verify with a fixture). The `billed` flag is set only by response usage or reconciliation, never by adapter classification.
- The adapter's exported parameter schema is the single validation authority, consumed by both the form builder and pre-launch validation; catalog rows carry display metadata only.
- Output storage: durable object keys only (`outputs jsonb [{ key, contentType, bytes }]`); signed GET-only URLs are short-TTL, minted per request, never persisted. Private bucket.
- One normalized `ProviderError { code, providerMessage, plainMessage, providerClaimsBilled, retryable }`; adapters never propagate raw provider response bodies. Plaintext keys exist only in the worker at call time; everything needing plaintext goes through a pg-boss job carrying `keyId`.

## UX & Interaction Patterns

- Créer layout: parameter chips (Model · ratio · duration · output count) attached above a multi-line prompt bar anchored as the surface's last element; the Generate button is part of that bar.
- Generate button economics: the live estimate lives inside the button (« Générer · 0,019 $ » in mono); French formatting (comma decimal, non-breaking space before $), currency always $, never « ≈ » or credits. Insufficient balance disables the button and shows the shortfall (« il manque 4 $ »); a low-balance warning (icon + label, never color-only) does not block launch while balance covers the job.
- Four typed reference slots (Départ · Fin · Personnage · Style): each accepts drag-drop AND paste AND an « Ajouter » file-picker button (the keyboard path). Per-model reference limits show as a mono counter; incompatible references are grayed with an explanation, never silently removed. (Full model-change keep/reset behavior is a recorded open question.)
- Job strip at the top of Créer: one compact row per queued/running job (spinner + duration/queue label, type·model, mono cost, Cancel); overflow as a counter row; clicking scrolls to the card. The strip is a status echo only — all actions live on cards — and is NOT a live region.
- Generation card, five states (queued · running · done · failed · cancelled): state rendered as icon + French label (never color or shimmer only; shimmer aria-hidden); primary label = prompt excerpt (~80 chars) + model + format; native media ratio preserved. Done cards expose hover/focus-within actions as real buttons in permanent tab order. Failed/cancelled cards persist in place with the readable cause, an accent Relancer button, and the billed flag.
- Toasts announce completion (role="status") and failure (role="alert") via aria-live; API-key errors are visually distinct from job failures.
- Jobs survive tab close: state is server-side; reopening restores the exact grid, running jobs rendered statically without announcement.
- Accessibility floor: fixed tab order in Créer (nav → Balance pill → job strip → chips → reference slots → prompt → Generate); 2 px accent focus ring; keyboard reachability of every action; `prefers-reduced-motion` honored; status never color-only.

## Cross-Story Dependencies

- Epic 1 is a hard prerequisite: it delivers the hexagonal scaffold and conventions, auth, the key vault (no key → no generation), the balance pill, and the locked design tokens.
- Story order follows the data flow: connectors (2.1) → catalog sync + schema-driven forms (2.2) → estimator over synced catalog prices (2.3) → prompt bar with typed references (2.4, first LlmPort consumer — owns the production LLM adapter registration) → server job lifecycle (2.5) → live tracking UI (2.6) → failure UX and reconciliation (2.7).
- Story 2.7's reconciliation depends on 2.1's fixture work (OpenRouter BYOK cost semantics; WaveSpeedAI result schema) — verify before relying on either path.
- Downstream: Epic 3's gallery reuses the generation card and requires rows to carry the full record (prompt, model, seed, parameters, references, output keys, cost columns); Epic 4's spend dashboard is derived from the same rows — the cost columns and `billed` flag set here must be trustworthy per the "cost lives on the row" invariant.
