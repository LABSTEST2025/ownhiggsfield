# Security Review — Architecture Spine v1 (Nova Studio)

**Reviewer:** security lens (architecture spine review gate)
**Date:** 2026-10-01
**Scope:** `ARCHITECTURE-SPINE.md` against PRD + addendum; golden rule: *a user's API key is money, protected like a card number* (PRD NFR-key-security).
**Verdict: OK with notes** — the security posture is directionally right (envelope encryption, server-only provider calls, redaction convention, EU-only infra), but AD-3 contains one internal contradiction and several enforceability gaps that must be amended before build stories are sliced from it. No P0 blocker.

## 1. Judging AD-3 ("worker-only plaintext") — does it enforce what it claims?

**Claim (AD-3):** "Plaintext exists in exactly one place: inside worker/process memory at provider-call time" and "Prevents: any path where a plaintext API key reaches logs, errors, the browser, or the database."

**Finding F-1 (P1 — internal contradiction):** As written, AD-3 is false in the spine's own architecture.
- FR-1 requires the key to be "tested immediately" at the Connect step; FR-3/AD-2/AD-6 require `getBalance()` and `estimateCost()` at UI latency; AD-8 routes these as server actions. All of these happen in the **Next.js web process**, not the worker — and the key test (`submit`-style auth check) and balance call both need plaintext or a decrypt-capable path in the web process.
- AD-7's own mermaid diagram shows "VPS — Next.js + worker" sharing one host and the conventions say "config/secrets via env only" — i.e., **if the master key is in shared env config, the web process can decrypt everything**, whether or not it is supposed to.
- **Smallest fix:** pick one of two and write it into AD-3: (a) route key-test and balance through pg-boss jobs so the worker is genuinely the only decryptor; or (b) amend the invariant to "plaintext exists only in server-side processes, never in the browser, logs, DB, or job payloads," plus a structural enforcement (below, F-2). Option (a) is stronger and matches PRD NFR-key-security ("decryption only inside the worker").

**Finding F-2 (P1 — env master key exposure, process isolation unstated):** The deferred-KMS tradeoff ("env master key is fine for one operator") is acceptable *only* with stated hardening the spine omits:
- Web and worker must run as **separate systemd users**; the master-key `EnvironmentFile` must be root-owned, mode 0600, readable only by the worker user. Today AD-7/AD-8 imply one deployable, one user — an SSR RCE or a supply-chain compromise in any Next.js server dependency then reads `/proc/*/environ` and unwraps every key. This is the single highest-value hardening line in the document.
- Additional cheap rules worth one sentence each: no core dumps (`LimitCORE=0`), `PrivateTmp=yes`, no interactive shell accounts on the VPS.
- Also note (P2): rotation/backup is unspecified — if the VPS dies, wrapped keys are unrecoverable; one sentence on encrypted master-key backup closes it.

**Finding F-3 (P1 — redaction is named but not enforceable):** "Errors and logs are scrubbed by a single redaction helper — never by ad-hoc code" states an aspiration, not a mechanism. Gaps:
- Nothing makes the helper the *only* logging path. Next.js route handlers, server actions, and pg-boss error hooks can all `console.error` raw objects. Fix: the convention should say **all logging goes through one wrapper module** (the only allowed sink), and CI/lint forbids raw `console.*` in `src/` — that makes the rule checkable.
- Pattern-based scrubbing cannot reliably catch a key echoed inside a provider 4xx body (`providerMessage`). WaveSpeedAI/OpenRouter error payloads are attacker- and provider-controlled strings. Fix: add the stronger rule that **adapters never propagate raw provider response bodies into `providerMessage`** — classify, extract a bounded message, drop headers/bodies; raw payloads are never logged even in debug.
- Log persistence is unstated (P2): journald on the VPS retains logs indefinitely and survives reboots; redaction-before-persist should be explicit.

**Finding F-4 (P1 — plaintext lifetime edges):** Beyond F-1, three lifetime rules are missing from AD-3:
- **pg-boss job payloads:** must carry `keyId`, never key material; failed/retried jobs retain payloads in the DB, so this is a DB-persistence path for whatever the payload holds. One sentence fixes it.
- **In-flight deletes:** AD-3 says delete removes the row + wrapped key "immediately," but a queued/running job holding the key id may still execute; specify behavior (cancel in-flight job, or decrypt-once-then-call semantics).
- **Memory hygiene:** Node heap holds plaintext after the provider call; combined with F-2's no-core-dump rule this is acceptable for solo, but the spine should say *why* core dumps and swap-on-disk matter here (heap dump = every key).

**Finding F-5 (P1 — contract-test fixtures are a real-key leak path):** AD-2 mandates "contract-tested against recorded fixtures." Recorded responses captured against the author's real account can contain: `Authorization`/`X-API-Key` headers, account ids, real balances/costs. The addendum even lists "open-source core" as a candidate opening model — fixtures land in the repo. Fix (one convention line): fixtures are **synthetic or sanitized**, never recorded from the operator's live account; add a CI grep for key-shaped strings (`sk-or-v1-`, WaveSpeed key format) across the repo including `fixtures/`.

**Finding F-6 (P1 — signed URLs underspecified):** AD-7's diagram shows `B -.fetch outputs.-> S` with "signed URLs" but specifies nothing about scope, TTL, or minting. Needed rules:
- Bucket is **private**; no public ACLs, no `list`/`write` scope in any issued URL — GET-only, short TTL (minutes, not days).
- Signed URLs are minted **server-side only**, for authenticated gallery views — they are bearer credentials and must never be logged (they bypass auth on replay).
- Gallery rows persist object keys, not signed URLs, so expiry never breaks the gallery.

**Finding F-7 (P2 — Neon shared infrastructure):** Acceptable at solo scale; two one-line notes: enforce TLS (`sslmode=require`) on the Neon connection string; don't use Neon branching/preview in ways that copy the vault ciphertext outside the EU region without reason. pg-boss tables live in the same DB — covered by the payload rule in F-4.

**Finding F-8 (P2 — cost/balance display leak surface):** The `last4`-only rule covers the key row, but two adjacent surfaces should be pinned: `/keys` API returns only id/label/provider/last4/balance (never wrapped-key ciphertext to the client, even "harmless" fields); and CSV export / dashboard queries (FR-13c) are derived from `generations` rows only, so they can't drag key metadata along — worth stating because export is a classic over-collection path.

## 2. Judging AD-4 — does it enforce what it claims?

**Substantially yes.** The rule genuinely removes the client-side-key path (server actions + pg-boss + "UI reads status from the row, never from provider APIs") and the transactional enqueue+insert removes the dual-source-of-truth drift. Two amendments:

**Finding F-9 (P2 — closed state machine has no crash-recovery terminal):** `queued → running → completed | failed` with `billed` on terminal states: if the worker dies mid-`running`, the row is stuck forever — money may have been spent with no cost record, violating the golden rule's *visibility* half. Fix: specify pg-boss `expire`/retry semantics mapping stuck-`running` rows to `failed` (with `cost_source: estimated` + a flag), or add a `stale` sweep. Also verify explicitly that the "same Postgres transaction" enqueue uses pg-boss's same-DB connection option (otherwise the atomicity claim doesn't hold).
- Minor: no `canceled` state — FR-1 doesn't require cancellation, so acceptable, but note it as deliberate.

## 3. What is already good

- Envelope encryption with per-key data keys + `@noble/ciphers` AEAD is the right primitive and correctly sized for solo.
- `user_id` on all tables from day one costs nothing now and prevents a class of opening-phase authz bugs.
- "Every decrypt is logged (who/what/when, no key material)" — good audit posture.
- EU-only envelope (VPS, Neon, Scaleway) keeps the residency claim coherent; `[ASSUMPTION: confirm region]` is honestly flagged.
- Provider calls server-only (AD-4) + no provider secrets in client code (AD-8) correctly kills the biggest leak path (browser-side keys).
- Deferred-KMS with a re-wrap script at opening prep is a reasonable, honest tradeoff.

## 4. Consolidated findings

| ID | Severity | Summary |
|----|----------|---------|
| F-1 | P1 | AD-3's "worker-only plaintext" is contradicted by FR-1 key-test + FR-3/AD-2 balance/estimate paths in the web process — resolve (route via worker jobs, or amend invariant) |
| F-2 | P1 | Env master key: no process isolation rule (separate service users, 0600 env file worker-only, no core dumps) — SSR RCE ⇒ total key compromise |
| F-3 | P1 | Redaction helper is aspirational: make a single logger wrapper the only sink + forbid raw provider bodies in `providerMessage` |
| F-4 | P1 | Plaintext lifetime edges: job payloads key-id-only; delete-vs-in-flight-job semantics unstated |
| F-5 | P1 | Recorded contract fixtures can contain real keys/account data; require sanitized fixtures + repo-wide key-shape CI grep |
| F-6 | P1 | Signed URLs: no TTL, scope (GET-only), private-bucket, server-side-minting, or no-logging rules |
| F-7 | P2 | Neon: enforce TLS; no casual branching of the vault schema |
| F-8 | P2 | Pin `/keys` API response shape; note CSV/export derives from `generations` only |
| F-9 | P2 | AD-4: stuck-`running` rows on worker crash = spent money with no cost record; add expire/recovery semantics |

## Merge verdict
**OK with notes** — F-1…F-6 are one-sentence-to-one-paragraph amendments to AD-2/AD-3/AD-4/AD-7 and the conventions table; none changes the architecture shape. Resolve F-1 and F-2 before story slicing on the vault.

*Persistence note: the reviewer subagent had no write-capable tool; the parent persisted this file verbatim from the reviewer's inline return.*