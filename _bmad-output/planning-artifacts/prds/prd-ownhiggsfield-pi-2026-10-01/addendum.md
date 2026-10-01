# Nova Studio — PRD Addendum

Context preserved for downstream documents (architecture, stories). Not part of the PRD narrative.

## A. Original personas (from user's draft)

Kept for the future public launch; v1 solo scope serves the "Tech-savvy freelancer" persona (the author).

| Persona | Profile | Primary need | v1 relevance |
| --- | --- | --- | --- |
| Advanced creator | TikTok / YouTube, existing aggregator customer | Pay per video at provider price, no expiring credits | Later opening |
| Marketer / agency | Visuals for multiple clients | Track and re-bill real cost per project or client | Later opening |
| Tech-savvy freelancer | Already has API keys | A real creative interface instead of the playground or code | **v1 target (solo owner)** |
| Team | Multiple members, one budget | Shared key with per-member caps | Cut from scope (2026-10-01 decision) |

## B. Full feature backlog (pre-scoping, from user's draft)

Reference for later phases. IDs below are the original draft's IDs (F-n); the PRD uses its own FR numbering. Mapping: PRD FR-11=F13 (spend caps), FR-12=F16 (multi-model), FR-13=F17 (gallery), FR-13c=F12's CSV/per-project part, FR-14=F1 (accounts minus 2FA), FR-15=F14 (audio/upscale/lip-sync/batches); all other PRD FR-n ≈ same-named F-n. "F18" referenced in the PRD's cut list = team spaces below. No other FR-n maps to the same-named F-n — check this list first.

| ID | Domain | Requirement | Original priority |
| --- | --- | --- | --- |
| F1 | Accounts | Email / Google signup, email verification, optional 2FA | P0 |
| F2 | API keys | Add, test, rename, delete keys; multiple keys per provider | P0 |
| F3 | API keys | Key encrypted at rest, never re-displayed (last 4 chars only) | P0 |
| F4 | API keys | Show key balance and spend limit when the provider exposes it | P0 |
| F5 | Providers | WaveSpeedAI connector (image, video, audio) | P0 |
| F6 | Providers | OpenRouter connector (image models, LLM prompt improvement) | P0 |
| F7 | Providers | fal.ai and Replicate connectors | P1 |
| F8 | Catalog | Models synced from each provider's API; settings form generated from their schema | P0 |
| F9 | Generation | Image (text→image, image→image) and video (text→video, image→video) | P0 |
| F10 | Cost | Pre-launch estimate, recalculated on every parameter change | P0 |
| F11 | Cost | Real cost fetched after generation, stored with result, marked "estimated" when provider doesn't return it | P0 |
| F12 | Spend | Dashboard by day, model, provider, project; CSV export | P0 |
| F13 | Spend | Daily/monthly spend caps and pre-overspend alerts | P1 |
| F14 | Generation | Audio, upscale, lip-sync, batches of variants | P1 |
| F15 | Presets | Preset library (UGC, product ads, camera effects) pre-filling model + prompt | Cut from solo v1 (2026-10-01) — deferred to opening prep |
| F16 | Presets | Same prompt across 2–4 models, results and costs side by side | P1 |
| F17 | Gallery | Filters, download, re-run with same parameters, projects | P0 |
| F18 | Teams | Shared space, team key, per-member cap | P2 — cut (2026-10-01) |
| F19 | Subscription | Stripe billing — the only payment we collect | P0 → deferred to "opening" phase (solo-first decision) |
| F20 | Admin | Back-office users, connector health, per-provider error rates | P0 → reduced to logging/metrics for solo v1 |

## C. Business model (from user's draft, deferred)

Solo-first scoping decisions (2026-10-01): single-user account confirmed; video-first workflow (audio/upscale/lip-sync/batches stay P1); 10 concurrent jobs; presets cut from v1; moderation = provider-side + refusal translation; transition to commercial step = author's go decision (no metric gate for that handoff).

Nova Studio never touches consumption: the user pays providers directly at API price; the tool monetizes via subscription. This is the working hypothesis for the future public opening.

| Plan | Price/month | Includes |
| --- | --- | --- |
| Free | €0 | 1 connected provider, 50 generations/month, gallery kept 30 days |
| Creator | €12 | Unlimited providers and generations, presets, spend dashboard |
| Pro | €29 | + multi-model comparison, spend caps, CSV export, projects |
| Team | €19/member | + shared space, team key, per-member cap — cut from scope |

Alternatives considered: consumption commission (rejected — breaks the "provider price" promise), one-time purchase, open-source self-hostable version with hosted offering. Prices to be validated by interviews and price testing before any public launch.

## D. Provider capability table (to re-verify before development)

| Provider | Launch a generation | Cost before | Cost after | Key balance |
| --- | --- | --- | --- | --- |
| WaveSpeedAI | POST per model, then polling or webhook | Free pricing endpoint, no prediction needed | Price per model execution; provider invoice is authoritative | To verify |
| OpenRouter | OpenAI-compatible API | Per-model price via models API | "generation" endpoint returning total cost in dollars | Key endpoint: consumption and limit |

Sources: [WaveSpeedAI](https://wavespeed.ai/fal-ai-alternative) · [OpenRouter logs and costs](https://openrouter.ai/docs/guides/features/logs.md)

## E. Proposed technology choices (architecture input — decisions belong to bmad-architecture)

| Component | Proposal | Why |
| --- | --- | --- |
| Front | Next.js + Tailwind | SSR for preset SEO (at public opening) |
| Backend | Node.js (NestJS) or Python (FastAPI) | Provider SDKs available |
| Database | PostgreSQL | Generations, costs, catalog |
| Key vault | KMS (AWS, GCP, or Scaleway) + envelope encryption | One encryption key per secret, rotation |
| Job queue | Redis + BullMQ | Retries, priorities, delays |
| Realtime | WebSocket or SSE | Live job status |
| Storage | S3-compatible (Scaleway, OVH) + CDN | EU hosting |
| Observability | Sentry + per-provider metrics | Outages and cost drift |

Generation flow: app → backend (auth, key test, cost estimate) → job queue → orchestration worker (one adapter per provider; fetches decrypted key from vault; calls provider) → object storage + CDN → cost tracker. Calls always originate from our servers, never the browser; the key transits once, at entry. [ASSUMPTION] Solo-first scale may justify a simpler single-process design (no separate worker fleet) — revisit at architecture.

## F. KPI targets from the original draft (for the public opening)

| Goal | KPI | 6-month target |
| --- | --- | --- |
| Activation | % of signups with a connected valid key | ≥ 50% |
| Activation | % of connected keys followed by a first generation < 24h | ≥ 80% |
| Conversion | % of active users on a paid plan | ≥ 6% |
| Retention | % of paying users still active next month | ≥ 85% |
| Cost accuracy | Gap between displayed and provider-billed cost | < 2% |
| Reliability | Successful generations (excluding provider-side errors) | ≥ 97% |

## G. Original roadmap (public-launch framing, superseded in PRD by solo-first roadmap)

| Phase | Period | Content |
| --- | --- | --- |
| Scoping | M0 → M1 | Customer interviews, provider API tests, ToS review |
| MVP & closed beta | M1 → M3 | P0 features, key vault, 2 APIs, 100 beta testers |
| Public launch | M3 → M5 | P1 features, fal.ai and Replicate, spend caps |
| Growth | M5 → M12 | Team spaces, community presets, audio and tools |

Gates: public launch requires ≥ 97% successful generations and < 2% cost gap; growth requires ≥ 6% conversion and ≥ 85% retention.
