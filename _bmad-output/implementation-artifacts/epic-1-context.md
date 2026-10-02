# Epic 1 Context: Onboarding & Secure Key Connection

<!-- Generated from planning artifacts. Regenerate with compile-epic-context if planning docs change. -->

## Goal

Give the operator a working, deployed Nova Studio to log into daily, and a trustworthy way to connect the API keys that money flows through. The operator signs in with a single personal account (email or Google), adds WaveSpeedAI/OpenRouter keys that are encrypted at rest and never re-displayed (last 4 characters only), tests each key immediately, and sees live provider balance in an always-visible top-bar pill. The epic also lays the foundation everything else stands on: the hexagonal project scaffold, the locked dark design system, the app shell/Top bar, and the EU deployment envelope (VPS + systemd + Neon/Scaleway). Key security is treated as non-negotiable: an API key is money and is protected like a card number.

## Stories

- Story 1.1: Hexagonal scaffold & EU deployment
- Story 1.2: Operator sign-in (single account)
- Story 1.3: API key add & immediate test
- Story 1.4: Live balance in the balance pill
- Story 1.5: First-launch empty states

## Requirements & Constraints

- The operator must be able to add, test, rename, and delete API keys; multiple keys per provider are supported, each with a user label.
- Keys are encrypted at rest and never re-displayed in clear — only the last 4 characters. Deleted keys are removed immediately.
- When the provider exposes it, show key balance and spend limit.
- Adding and successfully testing a key must fit into the first journey step (target: under 2 minutes from first sign-in).
- Single-user account only in v1 (email or Google sign-in); no billing, no registration of other users. Multi-account arrives with the public opening.
- Security posture: decryption only inside the worker at call time; the key never appears in logs, browser, or error messages; every decrypt access is logged (without key material); the interface recommends a dedicated capped key when the provider allows it.
- Data residency: EU hosting (EU Postgres and object storage), riding on EU provider defaults.
- Performance baseline: page interactions under 200 ms p95 outside generation.
- Deployment must be always-on and reachable from any desktop browser.

## Technical Decisions

- Hexagonal monolith (AD-1): one Next.js app + one pg-boss worker over a single TypeScript core. UI, route handlers, and worker call core functions only — never adapters, the database, or provider SDKs directly; the boundary is enforced by an architecture test/lint. No starter template: the project must match the Structural Seed layout exactly (`src/core/` with `vault/` subdomain, `src/ports/`, `src/adapters/`, `src/app/`, `src/worker/`, `drizzle/`, `fixtures/`).
- Key vault (AD-3): AEAD envelope encryption (XChaCha20-Poly1305 via `@noble/ciphers`); each key gets a data key wrapped by an env master key (KMS deferred to opening). Plaintext exists only in the worker at provider-call time; everything needing plaintext — including the connect-time key test and balance fetch — goes through a pg-boss job carrying `keyId`, never key material. The web process never decrypts. Key deletion cancels in-flight jobs first, then removes the row and wrapped key.
- Deployment envelope (AD-7): one EU VPS running Next.js (standalone) and the pg-boss worker as separate processes under separate systemd users; master-key EnvironmentFile root-owned mode 0600 readable only by the worker user, `LimitCORE=0`, `PrivateTmp=yes`; Neon Postgres EU (`sslmode=require`) + Scaleway Object Storage EU (private bucket); one encrypted off-host master-key backup; local dev uses a disposable Postgres with sandbox provider keys.
- Auth & money paths (AD-8): better-auth 1.6; every key/job/spend mutation is a server action or route handler; no secret, vault key, or decrypted key ever reaches client code; the keys API returns only id/label/provider/last4 (never ciphertext); all tables carry `user_id` from day one.
- Conventions: branded `MicroUsdInt` at every money boundary (format to USD only at UI edges); UUID v7 stored as `text`; DB tables snake_case plural, TS camelCase; `timestamptz` UTC / ISO 8601 at API edges; one logger wrapper — lint forbids raw `console.*` in `src/`, redaction before persistence; CI greps the repo (including fixtures) for key-shaped strings.
- Balance is never persisted (one read path via the worker) — a constraint that later epics' spend features rely on.
- Stack: TypeScript 5.x, Node 22, Next.js 16 (standalone), React 19, Tailwind 4, shadcn/ui, Drizzle 0.31, Zod.

## UX & Interaction Patterns

- Design tokens are locked: near-black app background with raised surface levels separated only by 1 px borders — no shadows, no gradients; a single lime accent used sparingly (accent text is always near-black); status colors (running/success/warning/error) always paired with icon + label, never color alone.
- Typography: Geist or Inter, weights 400/500/600 only; a monospace face for every number (balance, cost, limits); body 13–14 px.
- Layout: 4 px spacing base; centered 1200 px content column; every surface a full-height page under the Top bar; 8 px radii for controls, 12 px for cards/panels.
- Top bar: app-background bar with 1 px bottom border; brand with accent-highlighted suffix; three destinations only (Créer · Bibliothèque · Dépenses); active destination shown as a raised pill.
- Balance pill: always visible in the Top bar on every surface; live balance in mono 12 px with a success dot; opens the Key panel on click; shows a dash with a French tooltip when the provider exposes no balance; low balance uses warning color + icon + label.
- Key panel (Connect / Clés): a guided link opens the provider's key-creation page; the operator pastes the key; an immediate test shows an in-progress state and the result lands as a toast (key errors visually distinct from job failures); key list rows show provider, label, last 4 only, live balance where exposed; inline rename; delete with confirmation; low-balance warning treatment; recommend a dedicated capped key when the provider allows it.
- Empty states (first launch): when no key is connected, propose the Connect / Clés step first (no key → no generation); Bibliothèque/Dépenses have their own "empty" states with a CTA to Créer; centered, small secondary title + tertiary line + outline CTA.
- Platform: desktop web only, native dark only (no theme switch); product UI copy in French; `html lang="fr"`; transitions 150–200 ms; `prefers-reduced-motion` honored; visible 2 px accent focus ring on every interactive element; no action is hover-only.

## Cross-Story Dependencies

- Story 1.1 (scaffold, tokens, deployment) is the foundation for every other story in the epic and every later epic — nothing ships before the hexagonal boundary, conventions, and design tokens exist.
- Story 1.2 (auth) must precede any key mutation (1.3): unauthenticated access is denied and mutations are server-only.
- Story 1.4 (balance pill) requires a connected key from 1.3 and the worker path from 1.1; balance fetch runs as a pg-boss job through the vault, never from the web process.
- Story 1.5 (empty states) builds on the shell (1.1) and points at the Key panel (1.3/1.4).
- Downstream: Epic 2 depends on this epic's scaffold, vault, auth, and balance read path; provider connectors in Epic 2 assume adapters live in the `src/adapters/` layout and fixtures conventions established here.
- Assumption carried from planning: the WaveSpeedAI balance endpoint semantics were verified with a fixture; preserve that verification approach when implementing balance display.
