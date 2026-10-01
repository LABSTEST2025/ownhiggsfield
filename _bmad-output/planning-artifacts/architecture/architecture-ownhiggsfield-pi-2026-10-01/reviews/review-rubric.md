# Architecture Spine Review — Rubric Walker (review-rubric.md)

- Reviewed: ARCHITECTURE-SPINE.md (Nova Studio v1, 2026-10-01, draft)
- Inputs: prd.md, addendum.md (prds/prd-ownhiggsfield-pi-2026-10-01/)
- Gate: architecture spine review, checklist items 1–6
- Verdict: **Fix**

## Checklist findings

### 1. Divergence points fixed for the level below — misses none?
Mostly yes, three misses.
- Fixed well: AD-1 (per-provider logic leaking into UI/worker; enforceable via import rules), AD-4 (dual job-state truth; single-transaction enqueue+insert, UI reads only from the row), AD-5 (spend-ledger drift; spend is derived queries over `generations`). These are the real two-process divergence seams.
- **P1 miss — key-test path undecided and contradicts AD-3.** AD-3: "Plaintext exists in exactly one place: inside a worker/process memory at provider-call time." FR-1/journey step 1: the key "is tested immediately" on connect; AD-8 routes key mutations through server actions. A key test is a provider call with the plaintext key — the naive implementation places plaintext in the web process, violating AD-3. The spine must decide: test-as-job (enqueue to pg-boss) or an explicit, scoped exception rule.
- **P1 miss — no `cancelled` state.** AD-2's ProviderPort mandates `cancel(taskId)`; AD-4's closed machine is `queued → running → completed | failed`. Implementers must invent a state or overload `failed`, breaking the billed-flag contract on mid-run cancels. Add `cancelled` with billed semantics to AD-4.
- **P1 miss — FR-5 "LLM prompt improvement" has no home.** ProviderPort v1 (`estimateCost/submit/poll/cancel/getBalance/getBillingRecords`) is generation/billing-only; `core/` has no prompt/llm module (Structural Seed); the capability map routes FR-5 to AD-2 with no further decision. Result: builders will either call OpenRouter from `app/` (violating AD-1) or wedge chat-completion semantics into ProviderPort. Name a home (e.g., `LlmPort` or an OpenRouter-only core service behind a port).

### 2. Every AD's Rule enforceable and prevents its stated divergence?
- AD-1: yes (statically checkable import ban). AD-2: yes (interface + recorded-fixture contract tests; `getBillingRecords` matches AD-6's need). AD-3: rule is enforceable as written but **contradicted by the undecided key-test path** (see §1). AD-4: enforceable except the cancel gap (see §1). AD-5: enforceable (no separate spend table; queries only). AD-6: enforceable (per-provider capability encoded in cost_source; WaveSpeedAI balance endpoint claimed "verified"). AD-7: enforceable (systemd, always-on worker; correctly prevents serverless/pg-boss scale-to-zero breakage). AD-8: enforceable (server-only money paths; `user_id` from day one).

### 3. Nothing under Deferred could let two units diverge?
Clean, with two notes (P2): (a) "observability stack" deferred is ambiguous — PRD cut list reduces F20 back-office to "logs/metrics for solo v1"; structured logs survive in the Conventions, but per-provider error metrics appear nowhere, not even as deferred scope — either add metrics to deferred scope explicitly or drop the v1 claim in the PRD; (b) FR-15 "no architectural impact (just adapters/models)" is plausible but variant *batches* mildly stress the one-row-per-generation job model — acceptable to leave to the level below, since ports/row shape accommodate it. KMS migration, connector additions, Stripe/multi-account, moderation deferrals all carry their migration path — no silent divergence vectors.

### 4. Named tech verified-current?
**Not verifiable here (P2).** No network access and no lockfile/package.json in this repo. All version claims (better-auth 1.6 "stable", Next.js 16.x, React 19, Drizzle 0.31.x, Tailwind 4, Node ≥ 22.12, @noble/ciphers, Zod, pg-boss) are asserted without a checked-on date or source; only pg-boss is honestly flagged "verify at install". Add provenance (date + source per claim) or run a version-verification pass before build starts. The `[ADOPTED]` claims that shape scope (OpenRouter video-generation API published 2026-08; WaveSpeedAI no cost in `/result`; WaveSpeedAI `/api/v3/balance`) likewise carry no source — addendum §D itself says "to re-verify before development".

### 5. Covers the driving spec's capabilities (FR map)?
All 13 P0 FRs are bound and mapped: FR-1,2 (AD-3, AD-8), FR-3 (AD-2, AD-6), FR-4,5 (AD-2), FR-6 (AD-2 + conventions), FR-7 (AD-2, AD-4), FR-8,9 (AD-5, AD-6), FR-10 (AD-5), FR-13 (AD-4), FR-13a (ProviderError conventions), FR-14 (AD-8). NFRs: key-security (AD-3), cost-accuracy (AD-6), performance (AD-4, AD-7). Every P1 FR (11, 12, 13b, 13c, 15) is explicitly deferred. Gaps:
- **P1:** FR-5's prompt-improvement sub-capability unmapped (see §1).
- **P2:** FR-4 re-scoped (PRD P0 "image, video, audio" → spine: image only, video via OpenRouter, audio unassigned) with inline `[ADOPTED]` but no PRD-delta or open-question trace. FR-7 video remains covered via OpenRouter, so the capability survives — but the PRD contradiction should be surfaced to the PRD owner for confirmation, not absorbed silently.
- **P2:** frontmatter `binds` omits `NFR-data`, though AD-7 binds it.

### 6. Every owned dimension decided / deferred / open — especially the operational envelope?
Strong core, two silent spots (P2):
- Decided: deployment shape (one EU VPS, Next.js standalone + systemd worker), infra/provider strategy (Neon, Scaleway S3, no CDN/autoscaling), hosting/runtime (always-on worker), auth (better-auth, single operator), secrets (env master key → KMS at opening).
- **Silent — environments:** no decision, deferral, or open question on dev vs prod environments (local dev DB strategy, provider sandboxes vs live keys). One-line fix in AD-7 or Deferred.
- **Silent — data durability:** no backup/retention stance for Neon rows and Scaleway objects (gallery is the product's memory). Add to AD-7 or an open question.
- Metrics: see §3 (F20 reduction partially dropped).

## Summary
The spine is structurally sound: the hexagonal monolith, single job-state truth, derived-spend, and reconciliation rules fix the genuine divergence seams, and P0 FR coverage is complete at the map level. Three P1 gaps (key-test path vs AD-3, missing `cancelled` state, homeless FR-5 prompt improvement) are enforceable-rule holes that will force ad-hoc implementer decisions — exactly what a spine exists to prevent. All are one-to-three-line amendments; no redesign needed. **Verdict: Fix.**

*Persistence note: the reviewer subagent had no write-capable tool; the parent persisted this file verbatim from the reviewer's inline return.*