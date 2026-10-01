# Review: Web-Verification of Architecture Spine
Target: ARCHITECTURE-SPINE.md (Nova Studio v1, 2026-10-01)
Lens: verification — every committed decision researched/reality-checked vs asserted from training data.
Method: line-by-line read of the spine; cross-check against the parent session's verified-fact list (treated as ground truth). No network verification was possible from this session; "unverified" below means not on the ground-truth list.

## Verdict
**OK with notes.** Nothing in the spine *contradicts* the verified facts. However, the spine commits several load-bearing claims that are marked [ADOPTED] but are NOT on the verified list — most critically the WaveSpeedAI `/result` no-cost claim and the treatment of OpenRouter BYOK cost semantics. These should be reality-checked before the spine exits draft.

## Ground-truth cross-check (facts that DO match)
| Spine claim | Location | Verified fact | Status |
| --- | --- | --- | --- |
| Next.js 16.x | Stack table | Next.js 16.x stable | ✅ match |
| Drizzle ORM / drizzle-kit 0.31.x | Stack table | Drizzle + drizzle-kit 0.31.5, native Neon drivers | ✅ match (0.31.x covers 0.31.5) |
| better-auth stable v1.6 [ADOPTED] | AD-8, Stack | better-auth stable 1.6.x (over next-auth@5 beta) | ✅ match |
| XChaCha20-Poly1305 via @noble/ciphers [ADOPTED] | AD-3, Stack | @noble/ciphers audited AEAD | ✅ match (XChaCha20-Poly1305 is in @noble/ciphers) |
| Tailwind CSS 4.x | Stack table | Tailwind 4.x | ✅ match |
| WaveSpeedAI `/api/v3/balance` (getBalance → USD) | AD-6 | GET /api/v3/balance returns USD | ✅ match |
| WaveSpeedAI `POST /api/v3/billings/search` reconciliation | AD-6 | endpoint exists | ✅ match |
| OpenRouter `usage.cost` stored as real cost | AD-6 | OpenRouter returns usage.cost | ✅ match |
| Video generation via OpenRouter, "published 2026-08" | AD-2 | video-generation API published 2026-08 | ✅ match |
| Node 22 (≥ 22.12 for pg-boss) | Stack | pg-boss requires Node >=22.12 | ✅ match |
| Neon Postgres vs pg-boss | AD-7, Stack | pg-boss needs PG 13+ | ✅ compatible (no contradiction) |

## Findings

### F1 — P1: WaveSpeedAI "no cost in `/result`" is asserted, not verified (AD-6)
- **Location:** AD-6, Rule: "WaveSpeedAI: no cost in `/result` [ADOPTED]".
- **Evidence:** Ground truth confirms `GET /api/v3/balance` and `POST /api/v3/billings/search` exist, but says nothing about `/result` lacking cost data. The claim is marked [ADOPTED], i.e., decided, not researched.
- **Impact:** This single assertion is the whole justification for the per-provider reconciliation split (OpenRouter → response cost; WaveSpeedAI → post-hoc billing query, worker blocks terminal state on reconciliation). If `/result` actually carries a cost or a billing id, AD-6's worker flow and `cost_source` semantics change.
- **Smallest fix:** Reality-check the `/result` response schema against the actual API (record a fixture), then upgrade the tag from [ADOPTED] to verified or adjust AD-6. Add a contract test asserting the absence of cost fields so a provider change is caught.

### F2 — P1: OpenRouter BYOK cost semantics not addressed; `is_byok` unrecorded (AD-2, AD-6)
- **Location:** AD-2 (connector design), AD-6 ("OpenRouter `usage.cost` → store as `provider`"), Capability map row FR-8/FR-9.
- **Evidence:** Ground truth explicitly states OpenRouter supports BYOK and returns `is_byok`. The spine's entire model *is* BYOK (user's own OpenRouter key, AD-8), yet the spine never mentions `is_byok` or what `usage.cost` means when the user supplies their own upstream key — under BYOK, `usage.cost` may reflect only OpenRouter fees or be zero, not the upstream model cost. Trusting it blindly as `cost_source=provider` could materially misstate spend, violating NFR-cost-accuracy.
- **Smallest fix:** Add to AD-6 (or AD-2): capture `is_byok` on the generation record; verify usage.cost semantics under a BYOK key with a recorded fixture before committing `cost_source=provider`; if semantics differ, reconcile OpenRouter real cost via the same billing-record path as WaveSpeedAI.

### F3 — P2: Verified pg-boss facts omitted from the spine (AD-4, Stack)
- **Location:** AD-4; Stack row "pg-boss | latest stable (verify at install)".
- **Evidence:** Ground truth: pg-boss current has a **native Drizzle adapter**, **exactly-once** semantics, and **PG 13+** minimum. The spine's AD-4 rule ("enqueues a pg-boss job and inserts a `generations` row in the same Postgres transaction") implicitly depends on the Drizzle adapter but never names it; the Stack row defers the version entirely.
- **Smallest fix:** In AD-4, name the native Drizzle adapter as the mechanism that makes the same-transaction enqueue safe, and record exactly-once as the delivery guarantee the status machine assumes. In Stack, pin "current (Node ≥22.12, PG 13+, native Drizzle adapter, exactly-once; verify exact version at install)". Avoid "latest" — it invites drift.

### F4 — P2: "Neon Postgres | current (PG 16)" is likely out of date and unverified
- **Location:** Stack table.
- **Evidence:** Ground truth only fixes pg-boss's minimum at PG 13+. The "PG 16" claim is asserted and not on the verified list; if this reflects a training-data snapshot, Neon's current major may have moved. The spine elsewhere leans on Neon behavior ("Neon scale-to-zero kills in-process workers", AD-7), so an accurate picture matters.
- **Smallest fix:** Change to "Neon Postgres — EU region, PG ≥ 13 (pg-boss minimum); confirm Neon's current major at provision time."

### F5 — P2: Additional asserted-but-unverified claims (inventory)
Not contradicted, but not on the verified list; each is a decision resting on un-researched fact. Listed so the spine can mark them as assumptions or verify them:
1. **React 19.x "ships with Next 16"** (Stack) — plausible, unverified.
2. **OpenRouter image generation** (Capability map: "adapters/openrouter (image + video)") — only the video-generation API (2026-08) is verified; OpenRouter image-generation surface is asserted.
3. **WaveSpeedAI P0 scope = image only** (AD-2) — WaveSpeedAI also serves video; this is a legitimate scope decision [ADOPTED], but it should cite the PRD/addendum explicitly rather than read as a fact about the provider.
4. **Scaleway Object Storage "S3-compatible, EU"** (Stack, AD-7 diagram) — unverified; cheap to confirm.
5. **shadcn/ui, Zod "current"** (Stack) — unverified, low risk.
6. **"Solo perf targets (< 200 ms p95) met by this shape"** (AD-7) — an assertion about performance, not yet measured; acceptable as a design target but not a verified fact.

## Things asserted that ARE verified (no action)
The spine is honest with tags where it can be: the `[ASSUMPTION: confirm region]` markers on VPS/Neon EU residency are correctly flagged rather than asserted. The [ADOPTED] tags on stack choices (better-auth, @noble/ciphers, Node version) match ground truth.

## Out-of-date risks summary
- Neon "PG 16" (F4) — highest staleness risk.
- pg-boss "latest stable" (F3) — unpinned; drift risk at install.
- OpenRouter image API and WaveSpeedAI `/result` schema (F1, F5.2) — provider APIs move; contract fixtures + pinned adapter docs (already mandated in AD-2) are the right mitigation once the claims are actually verified.

## Merge verdict
**OK with notes** — no ground-truth contradictions; resolve F1/F2 (verify WaveSpeedAI `/result` cost absence and BYOK usage.cost semantics) before the spine leaves draft, and fold F3/F4 into the next revision.

*Persistence note: the reviewer subagent had no write-capable tool; the parent persisted this file verbatim from the reviewer's inline return.*