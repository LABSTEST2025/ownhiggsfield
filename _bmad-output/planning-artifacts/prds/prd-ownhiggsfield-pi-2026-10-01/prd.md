---
title: "Nova Studio — AI generation studio with your own API keys"
status: final
created: 2026-10-01
updated: 2026-10-01
---

# PRD — Nova Studio

*October 1, 2026 · Solo-first scope (v1 serves the author; public opening deferred)*

## Summary

Nova Studio is a web studio for AI generation (image, video, audio) that runs on the user's own API keys. The user connects their OpenRouter, WaveSpeedAI, or other provider account, generates from a single interface, and sees the cost shown before and after every generation — real when the provider returns it, flagged "estimated" otherwise. No proprietary credits, no markup on consumption.

**v1 scope is personal use first** (single operator, no billing), with a later public opening planned around subscription monetization.

## Problem

Regular users of AI aggregators pay a hidden margin inside expiring credits. The same models are available at API price from WaveSpeedAI, OpenRouter, fal.ai, or Replicate — but those APIs are built for developers: no creative interface, parameters in JSON, costs scattered across several dashboards.

Nova Studio closes that gap: a creative interface over the user's own provider keys, with cost visibility before and after every generation (real when the provider returns it, flagged "estimated" otherwise). Differentiation vs. Higgsfield-style aggregators:

- no proprietary credits, no markup;
- cost shown before and after each generation;
- freedom to choose and switch providers;
- cross-provider spend tracking.

**Primary v1 user**: the author — a short-form creator (TikTok/YouTube style content) already comfortable with API keys, generating daily images and videos.

## Goals and success criteria

Personal-phase success is practical, not metric-driven:

1. Daily use replaces the aggregator for the author's own generation needs.
2. Every generation shows a cost estimate before launch and the real billed cost after.
3. Connecting a new provider key takes under 2 minutes — observed as a stopwatch pass through the Connect journey step (step 1), not instrumented in v1.
4. No key-handling incident: the key never appears in logs, browser, or errors.

Public-opening criteria (conversion, retention, cost-accuracy gap, reliability) are preserved in the [addendum](./addendum.md) and become the PRD of record when the opening phase starts. The handoff to the commercial step is the author's go decision — no metric gate.

## User journey (solo v1)

One operator, one loop — the journey is deliberately lean:

1. **Connect** — paste an API key (OpenRouter, WaveSpeedAI…), guided by a direct link to the key-creation page; the key is tested immediately; accessible model catalog and, where exposed, remaining balance appear.
2. **Create** — pick type (image, video, audio), model, prompt, reference images; cost estimate shows in dollars before launch.
3. **Launch** — the request runs from the server with the user's key; the job continues even if the tab closes.
4. **Track** — live status; notification when the result lands.
5. **Collect** — file lands in the gallery with its record: real billed cost, model, provider, duration, parameters. On failure, the provider error is translated into plain language (insufficient balance, revoked key, content refused), with an indication of whether the failure was billed.
6. **Review spend** — dashboard by day, model, provider; the creator knows exactly what a TikTok clip cost to produce.

## Features

P0 = required for the solo MVP; P1 = nice-to-have for solo use, first candidates for the public opening.

### Keys and providers

- **FR-1 (P0)** Add, test, rename, and delete API keys; multiple keys per provider.
- **FR-2 (P0)** Keys are encrypted at rest and never re-displayed in clear (last 4 characters only).
- **FR-3 (P0)** Show key balance and spend limit when the provider exposes it.
- **FR-4 (P0)** WaveSpeedAI connector (image, video, audio).
- **FR-5 (P0)** OpenRouter connector (image models; LLM prompt improvement).

### Catalog and generation

- **FR-6 (P0)** Model catalog synced from each provider's API; parameter forms generated from the provider's schema.
- **FR-7 (P0)** Image generation (text→image, image→image) and video (text→video, image→video).

### Cost and spend

- **FR-8 (P0)** Pre-launch cost estimate, recalculated on every parameter change.
- **FR-9 (P0)** Real cost fetched after generation and stored with the result; marked "estimated" when the provider doesn't return it.
- **FR-10 (P0)** Spend dashboard by day, model, and provider.
- **FR-11 (P1)** Daily/monthly spend caps with pre-overspend alerts.
- **FR-12 (P1)** Same prompt across 2–4 models, results and costs side by side.
- **FR-13a (P0)** Failure surfacing: provider errors translated into plain language (insufficient balance, revoked key, content refused) and a billed-or-not flag on every failed job.
- **FR-13b (P1)** Completion/failure notification when a job finishes (in-app; push or email at opening).
- **FR-13c (P1)** CSV export and per-project spend view (opening-prep candidates — Pro-plan features at opening).

### Gallery

- **FR-13 (P0)** Filters, download, re-run with same parameters, projects — a project is a named folder grouping generations (one-level, for organizing by topic or client batch; no hierarchy, no sharing in v1).

### Platform (solo-reduced)

- **FR-14 (P0)** Single-user account (email or Google sign-in); no billing. Multi-account support arrives with the public opening.
- **FR-15 (P1)** Audio, upscale, lip-sync, and variant batches — the author's workflow is video-first; these open on demand.

**Explicitly cut from v1**: preset library (decided 2026-10-01; raw prompts only), Stripe subscription billing, team spaces and per-member caps (F18 = draft backlog ID for team spaces, see addendum §B, decided 2026-10-01), back-office admin (reduced to logs/metrics), fal.ai and Replicate connectors (opening phase), credits resale, mobile native apps. (The draft's CSV export and per-project spend view are not cut — they moved to FR-13c, P1.)

## Non-functional requirements

The golden rule: a user's API key is money — it is protected like a card number.

- **Key security (P0)**: envelope encryption (KMS); decryption only inside the worker, at call time. The key never appears in logs, is never returned to the browser, is deleted immediately on request, and every access is logged. The interface recommends a dedicated capped key when the provider allows it.
- **Cost accuracy (P0)**: real cost read from the provider's API when exposed; otherwise catalog price × parameters, marked "estimated". Prices and catalog synced daily.
- **Moderation, lightened (P0)**: provider-side moderation plus a refusal-translation layer, for the author's own protection — block illegal content (CSAM, non-consensual deepfakes). Full public-launch compliance machinery deferred to the opening phase.
- **Data**: EU hosting kept as a free rider of EU provider defaults (Scaleway/OVH storage; the sole user's data rights are trivially served); AI Act "AI-generated" labeling deferred to the public opening.
- **Performance**: interface < 200 ms (p95) outside generation; cost estimate < 500 ms; 10 concurrent jobs for solo use.

## Roadmap (solo-first)

Phase naming: M0 = project start.

| Phase | Content | Exit condition |
| --- | --- | --- |
| Build | P0 features, 2 connectors (WaveSpeedAI, OpenRouter), key vault, gallery, spend dashboard | Author uses it daily instead of the aggregator |
| Solo hardening | Real usage feedback; fix failure UX, cost accuracy, key handling | Author's go decision |
| Opening prep | fal.ai + Replicate connectors, spend caps, multi-model comparison, preset library, Stripe plans, moderation and ToS review, AI Act labeling | Public-opening gate from addendum §F |

The transition from solo hardening to opening prep is the author's go decision, not a metric gate. The public-opening gates (≥ 97% successful generations, < 2% cost gap, then ≥ 6% conversion and ≥ 85% retention post-launch) remain as defined in the original plan — see addendum §F and §G.

## Risks and open questions

| Risk | Impact | Mitigation |
| --- | --- | --- |
| API key leak | Financial loss, end of trust | KMS vault, security audit before opening, capped-key recommendation, bug bounty at opening |
| Provider ToS hostile to third-party tools | Loss of a provider | Legal review of each ToS; direct partnership contact; we resell nothing |
| API or pricing change | Wrong displayed costs, failures | Versioned adapters, daily sync, contract tests |
| Key-creation friction | Low activation (opening phase) | Step-by-step guide per provider, direct link, 60s video |
| Providers shipping their own studio (WaveSpeedAI has one) | Reduced differentiation | Multi-provider, model comparison, cross-provider spend tracking |
| Illegal content | Legal, reputational | Input/output moderation, scaled for solo, expanded at opening |

**Open questions**

- [ ] WaveSpeedAI: does it expose key balance and real billed cost per prediction? (blocks FR-3 and FR-10 for that provider)
- [ ] Do OpenRouter and WaveSpeedAI ToS explicitly allow a third-party tool using the client's key?
- [ ] At opening: subscription, one-time purchase, or open-source core with hosted offering?
- [ ] At opening: offer Nova credits anyway for beginners without keys?
- [x] Audio / upscale / lip-sync / variant batches: video-first workflow; they stay P1 (resolved 2026-10-01).
- [x] "Ready to open": the author's go decision, not a metric gate (resolved 2026-10-01).
