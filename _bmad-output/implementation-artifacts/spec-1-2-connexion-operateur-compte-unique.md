---
title: 'Operator sign-in (single account)'
type: 'feature'
created: '2026-10-02'
status: 'blocked'
review_loop_iteration: 0
followup_review_recommended: false
baseline_revision: '8a9f31181866a144379e6121baaf03b00b61d10c'
context:
  - '{project-root}/_bmad-output/implementation-artifacts/epic-1-context.md'
warnings: ['oversized']
deferred: []
---

<intent-contract>

## Intent

**Problem:** Nothing protects the app: any visitor reaches the shell and (in later stories) the surfaces that move money. Story 1.2 puts the operator behind authentication — a single personal account, email or Google — before any key can be connected (AD-8, FR-14).

**Approach:** Integrate better-auth 1.6 over the Drizzle persistence adapter: auth tables (users/sessions/accounts/verifications) in `src/adapters/persistence/`, the better-auth instance in `src/adapters/auth/`, the route handler mounted at `/api/auth/[...all]`. A single-account policy (core, hook-enforced) guarantees exactly one operator account in v1. Unauthenticated access to the app surfaces is redirected to a French sign-in page (`/connexion`); authenticated operators land on the existing app shell.

## Boundaries & Constraints

**Always:**
- better-auth 1.6 is the only auth library (AD-8). Its drizzle adapter reads the existing Drizzle client; auth tables follow house conventions (snake_case plural, `timestamptz`, UUID as `text`).
- Every key/job/spend mutation is (and stays) a server action or route handler — this story establishes the guard that later stories sit behind. No secret (better-auth secret, Google client secret, session token) ever reaches client code.
- Session reads on the server go through core over a port; the hexagonal boundary (lint + `tests/architecture.test.ts`) stays enforced. Where the boundary must open (auth route handler composition root, port registration import), the exception is scoped to named files and mirrored in the architecture test — same mechanism as Story 1.1's mirrored rules.
- `user_id` convention: every future domain table carries `user_id` from day one — record the convention where later stories will find it (schema README comment); auth tables already carry `sessions.user_id`/`accounts.user_id`.
- UI is French, native dark, locked tokens (UX-DR: body 13–14 px, mono for numbers, visible 2 px accent focus ring, `prefers-reduced-motion` honored). Sign-in page: `html lang="fr"` inherited, centered card on raised surface, 12 px radii.
- New env vars fail loudly through `requireEnv` and are documented in `.env.example` + `deploy/*.env.template` + `deploy/README.md`: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (web process); `NOVA_OPERATOR_EMAIL` (optional hard gate).
- Single-account policy: `user.create.before` hook rejects account creation when a user already exists, or (when `NOVA_OPERATOR_EMAIL` is set) when the email does not match — exactly one operator account in v1; no registration of other users, no billing.

**Never:**
- No multi-account support, no roles, no billing, no email verification flow (no SMTP in v1 — `requireEmailVerification` stays off).
- No key/vault/job work (Story 1.3+); no balance pill (1.4); no full first-launch empty states (1.5 — the Connect-first surface here is a minimal placeholder that 1.5 replaces).
- No Next.js `middleware.ts` — Next 16 renamed it: use `src/proxy.ts` (cookie-presence optimistic check only; the authoritative session check lives server-side).
- No raw `console.*` (logger wrapper only), no provider SDK imports, no client-side decryption or session-token exposure.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Email sign-in (first bootstrap) | No user exists, `NOVA_OPERATOR_EMAIL` unset or matching | Session created; redirect to `/` (app shell) | Sign-in form shows inline French error on bad credentials (no raw provider/DB text) |
| Email sign-up blocked | A user already exists | `user.create.before` rejects; sign-up surfaces the French error | No second account rows in `users` |
| Google sign-in | Operator completes OAuth | Session created via callback; redirect to `/` | Google errors surface as generic French message; no raw OAuth payload shown |
| Unauthenticated page access | Visitor requests `/` (or any protected surface) | Proxy redirects (cookie check) and server-side guard redirects to `/connexion` | Double guard: optimistic proxy + authoritative `requireSession` |
| Authenticated visiting `/connexion` | Session cookie valid | Redirect to `/` (no sign-in loop) | — |
| Sign-out | Operator clicks « Se déconnecter » | Server action revokes session, clears cookie, redirect to `/connexion` | Action failure logs via logger wrapper only |
| Session expired | Cookie present but expired/invalid | Authoritative guard redirects to `/connexion`; proxy cookie check alone never grants access | No crash, no redirect loop |

</intent-contract>

## Code Map

Greenfield auth layer on the Story 1.1 scaffold. Continuity from spec-1-1 (status: done): hexagonal layout + mirrored lint/arch-test rules (eslint.config.mjs `HEXAGONAL_BOUNDARY_*` ↔ tests/architecture.test.ts `FORBIDDEN_RULES`/`CALLER_RULES`), single logger wrapper (`src/core/observability/logger.ts`, redaction contract tested), `requireEnv` (`src/core/shared/env.ts`, loud-fail contract tested), design tokens in `src/app/globals.css`, Top bar shell (`src/components/top-bar.tsx`), drizzle.config.ts already points at `src/adapters/**/schema.ts`.

- `src/adapters/persistence/schema.ts` -- NEW: Drizzle auth tables (`users`, `sessions`, `accounts`, `verifications`) per better-auth 1.6 required fields; snake_case plural; first file matching drizzle.config.ts glob
- `src/adapters/persistence/db.ts` -- NEW: Drizzle node-postgres client singleton (module-scope; `requireEnv("DATABASE_URL")`)
- `src/adapters/auth/better-auth.ts` -- NEW: `betterAuth({...})` instance — drizzleAdapter(pg), `emailAndPassword.enabled`, `socialProviders.google` (env), `baseURL`/`secret` (env), `user.create.before` hook enforcing the single-account policy
- `src/adapters/auth/session-reader.ts` -- NEW: implements the `SessionReader` port via `auth.api.getSession({ headers })`
- `src/adapters/auth/register.ts` -- NEW: side-effect module registering the port impl into the core registry (`globalThis` singleton survives bundle boundaries)
- `src/ports/session-reader.ts` -- NEW: port interface (`getSessionUser(headers): Promise<SessionUser | null>`)
- `src/core/auth/registry.ts` -- NEW: port registry + accessor (`registerAuthGateway` / `getAuthGateway`, stored on `globalThis`)
- `src/core/auth/session.ts` -- NEW: `requireSession()` (authoritative guard → `redirect("/connexion")`) and `getOptionalSession()`; the only session API surfaces may use
- `src/core/auth/single-account.ts` -- NEW: pure policy function (`canCreateUser(existingCount, email, operatorEmail)`) so the hook's rule is unit-testable without better-auth
- `src/app/api/auth/[...all]/route.ts` -- NEW: `toNextJsHandler(auth)` — the single composition root; carries the documented scoped lint exception (may import `@/adapters/auth/better-auth`)
- `src/app/layout.tsx` -- EDIT: add one side-effect `import "@/adapters/auth/register"` (second documented scoped exception, mirrored in arch test) so every server render has the port registered
- `src/proxy.ts` -- NEW (src/ root, per Next 16 docs `01-getting-started/16-proxy.md`): optimistic check — redirect to `/connexion` when the better-auth session cookie is absent on protected paths; cookie-presence only, no better-auth import, matcher excludes `/api/auth`, `/connexion`, static assets
- `src/app/connexion/page.tsx` + `src/components/sign-in-form.tsx` -- NEW: French sign-in page (email/password form + « Continuer avec Google »), client component using better-auth's client (`createAuthClient`); errors inline, French, generic
- `src/app/(protected)/layout.tsx` or per-page guard -- NEW: server-side authoritative `requireSession()` wrapper for the shell surfaces; authenticated visitors of `/connexion` redirect to `/`
- `src/components/top-bar.tsx` -- EDIT: authenticated slot — operator identity + « Se déconnecter » server action button; unauthenticated visitors never see the shell (guard redirects first)
- `src/app/page.tsx` -- EDIT: landing for authenticated operator = app shell with a minimal Connect / Clés placeholder surface (title + line + outline CTA), to be replaced by Story 1.5's empty states
- `package.json` -- EDIT: add `better-auth` (^1.6) dependency; keep serverExternalPackages consideration (next.config.ts `serverExternalPackages: ["better-auth"]` if bundling complains — verify per better-auth FAQ)
- `.env.example`, `deploy/nova-web.env.template`, `deploy/nova-worker.env.template`, `deploy/README.md` -- EDIT: new env vars documented (web process: BETTER_AUTH_*, GOOGLE_*; worker needs none — no decrypt in this story)
- `drizzle/` -- generate migrations via `npm run db:generate` (db:push for local dev)
- `tests/single-account.test.ts`, `tests/session-guard.test.ts`, `tests/sign-in-page.test.tsx`, `tests/proxy.test.ts` -- NEW unit tests (pure policy, guard redirect, form render, proxy matcher/redirect); `tests/architecture.test.ts` -- EDIT: mirror the two scoped exceptions
- `tests/status-page.test.tsx`, `tests/top-bar.test.tsx` -- EDIT: adjust for auth-gated landing

**Key API facts (better-auth 1.6, from docs):** server handler `toNextJsHandler` from `better-auth/next-js`; server session `auth.api.getSession({ headers: await headers() })`; drizzle adapter `drizzleAdapter(db, { provider: "pg", schema })` (import path `better-auth/adapters/drizzle` — verify against the installed 1.6 package, one v1.6 doc snippet shows `@better-auth/drizzle-adapter`); hook `databaseHooks.user.create.before` returning `{ data }` or throwing to reject; client `createAuthClient` (`better-auth/client` / `better-auth/react` — verify in-package) with `signIn.email` / `signIn.social({ provider: "google" })` / `signOut`.

## Tasks & Acceptance

**Execution:**
- `package.json` / `next.config.ts` -- install better-auth 1.6; adjust `serverExternalPackages` only if the build requires it -- the auth library lands on the adopted stack
- `src/adapters/persistence/schema.ts` + `db.ts` + `drizzle/` migrations -- auth tables per better-auth 1.6 schema (users/sessions/accounts/verifications), house conventions -- persistence for sessions, schema-compatible multi-account extension (`user_id` on sessions/accounts from day one)
- `src/core/auth/single-account.ts` + `src/adapters/auth/better-auth.ts` -- pure single-account policy + betterAuth instance wiring it into `databaseHooks.user.create.before` -- exactly one operator account in v1, testable without better-auth
- `src/ports/session-reader.ts` + `src/core/auth/registry.ts` + `src/core/auth/session.ts` + `src/adapters/auth/session-reader.ts` + `src/adapters/auth/register.ts` -- session access stays hexagonal: port in ports, policy in core, better-auth only in adapters -- surfaces never import auth infra directly
- `src/app/api/auth/[...all]/route.ts` + `src/app/layout.tsx` -- mount the handler; register the port -- the only two scoped boundary exceptions, mirrored in lint + arch test
- `src/proxy.ts` -- optimistic cookie-presence redirect for unauthenticated visitors -- cheap first gate, authoritative check stays server-side
- `src/app/connexion/page.tsx` + `src/components/sign-in-form.tsx` + `src/components/top-bar.tsx` + `src/app/page.tsx` + protected guard -- French sign-in surface, sign-out, authenticated landing with Connect / Clés placeholder -- the operator's daily entry point
- `.env.example` + `deploy/*.env.template` + `deploy/README.md` -- new env vars, loud-fail via requireEnv -- deployment envelope stays executable by docs
- Tests (single-account policy, guard, proxy, sign-in page, arch-test mirror) + unit-test the I/O matrix edge cases -- regressions caught in CI, not review

**Acceptance Criteria:**
- Given better-auth 1.6 is configured, when the operator signs in with email or Google, then a session is established and the operator lands on the app shell under the Top bar
- Given the single-account policy, when any sign-up beyond the first operator account is attempted (email or Google implicit), then creation is rejected and `users` never holds more than one row
- Given an unauthenticated request, when any sensitive page is accessed, then access is denied and redirected to `/connexion` (proxy optimistic check + authoritative server-side guard)
- Given any key/job/spend mutation surface arrives later, when implemented, then the guard + server-only pattern from this story is what it sits behind (no provider secret, vault key, or decrypted key in client code — verified by CI grep + arch test)
- Given a first sign-in with no key connected, when the operator lands, then the Connect / Clés surface is proposed first (minimal placeholder in 1.2; full empty states in Story 1.5)
- Given the whole story, when lint/tests/build run, then the hexagonal boundary, logger contract, and CI key-shaped grep still pass unchanged

## Design Notes

- **Boundary exceptions, exactly two:** (1) `src/app/api/auth/[...all]/route.ts` imports the auth adapter (it is the composition root — the one place Next must see better-auth); (2) `src/app/layout.tsx` imports `@/adapters/auth/register` for the side effect. Both are named in eslint `overrides`-style file-scoped rules with the same mirror mechanism used in Story 1.1 (lint rule ↔ arch-test regex, one comment pointing at the other). Anything else importing adapters stays a violation.
- **Proxy ≠ auth:** `src/proxy.ts` only checks cookie presence (runs at the edge, cannot reach the DB). Session forgery is impossible to grant through it: the server-side `requireSession()` is the real gate. Keep the matcher narrow.
- **Single-account bootstrap:** with `NOVA_OPERATOR_EMAIL` unset, the first sign-in wins (bootstrap-friendly dev); set in prod to pin the operator identity. The hook rejects rather than silently rewrites data.

## Verification

**Commands:**
- `npm run lint` -- expected: passes, including the two scoped exceptions (a scratch adapter import elsewhere still fails)
- `npm run test:arch` -- expected: boundary test passes with mirrored exceptions; a violating fixture still fails
- `npm run typecheck && npm run build` -- expected: clean, standalone output includes the auth route
- `npm run db:generate && npm run db:push` (disposable local Postgres) -- expected: auth tables created, snake_case plural, no drift errors
- `npm test` -- expected: new + existing suites pass
- `npm run dev` + curl: `curl -i localhost:3000/` → 307 to `/connexion` unauthenticated; with a session cookie → 200 shell page; `curl -i localhost:3000/api/auth/ok` → better-auth responds

**Manual checks:**
- Email sign-up → sign-in → sign-out round trip in the browser; Google OAuth round trip (dev redirect URI registered) or skipped with a documented note when credentials are unavailable
- Second account attempt rejected (hook fires; `users` count stays 1)
- `prefers-reduced-motion` + 2 px accent focus ring on the sign-in form
## Review Triage Log

### 2026-10-02 — Review pass (blind-hunter 13 · edge-case-hunter 6 · verification-gap 3 · intent-alignment 0)

- verdicts: 22 findings — high 2, medium 8, low 8, false 4, maybe-false 0
- intent-alignment: descriptive audit, no findings — confirms the diff implements the spec reading 1:1 with two disclosed scope exceptions (drizzle bump, .npmrc); notes the behavioral surface is attested by command/manual verification rather than in-diff tests (accepted design; partially covered by the run's e2e smoke).
- findings (blind-hunter first, then edge-case-hunter, then verification-gap):
  - `[medium]` `[patch]` schema.ts header + drizzle/README claim "UUIDv7 generated by better-auth" is false — verified installed default `generateId` is a random 32-char string (`@better-auth/core/dist/utils/id.mjs`); fix: configure `generateId` to emit UUIDv7 (honoring the locked "UUID v7 as text" convention) or correct the comment — carried to the re-derivation
  - `[medium]` `[patch]` single-account policy enforceable only by a racy hook (select-then-insert, no DB guard): two concurrent first sign-ups both observe zero users and both create rows — fix: constant-expression unique index (`users ((1))`) + regenerated migration — carried to the re-derivation
  - `[medium]` `[patch]` the two scoped boundary exceptions are not actually mirrored: eslint override opens the whole adapters group for route.ts/layout.tsx while the arch test allows only `adapters/auth/*` imports — fix: regex-based narrowing (`^@/adapters/(?!auth)`) in the two file-scoped overrides — carried to the re-derivation
  - `[low]` `[patch]` proxy does not exclude static assets (robots.txt, sitemap, icons) as the spec requires — cookie-less asset requests get an HTML redirect — fix: extend exclusions + test rows — carried to the re-derivation
  - `[medium]` `[patch]` sign-in-form email path has no catch: a thrown authClient error escapes as unhandled rejection with no inline French error (Google path handles both) — fix: symmetric try/catch — carried to the re-derivation
  - `[low]` `[patch]` session resolved twice per protected render (root layout + protected layout each call the gateway) — fix: wrap `getOptionalSession` in React `cache()` — carried to the re-derivation
  - `[low]` `[patch]` sign-out cookie-clearing behavior is comment-only and untested (mocked revoke only) — grouped with session-reader-never-executed below: add an adapter-level unit test; the cookie-clearing itself stays attested by the run's curl e2e — carried to the re-derivation
  - `[low]` `[patch]` committed `.vitest/json/output.json` is a stale partial-run artifact with absolute machine paths — fix: gitignore `.vitest/` + `git rm --cached` — carried to the re-derivation
  - `[low]` `[patch]` sign-in error state never exercised by any test (initial render only) — fix: extract a testable generic-error UI (role=alert, French copy) and unit-test it — carried to the re-derivation
  - `[false]` `[reject]` missing composite unique index on accounts(provider_id, account_id) — refuted: better-auth's drizzle reference schema (docs and installed adapter) defines no composite unique on accounts; our schema matches the reference exactly; a duplicate-provider-row guard is a Story 1.3+ concern, not a better-auth schema requirement
  - `[false]` `[reject]` core couples to Next.js server APIs (next/headers, next/navigation) — refuted by the spec's own design (Code Map places `requireSession` in core with redirect) and by the epic boundary definition (forbids adapters/DB/provider-SDK imports only — the framework is the adopted stack; tests mock and pass)
  - `[false]` `[reject]` Top bar links to three 404 routes — refuted by intent scope: destinations (Créer/Bibliothèque/Dépenses) are later stories' deliverables; the Story 1.1 review already rejected this same claim for the shell
  - `[false]` `[reject]` `.npmrc` global `legacy-peer-deps=true` is a repo-wide hammer — refuted as tradeoff-with-no-alternative: npm `overrides` cannot express peer-optional acceptance, so no scoped mechanism exists; the committed flag keeps `npm ci` deterministic and the hazard is documented in README + Spec Change Log
  - `[medium]` `[patch]` (edge-case, same root as row 3) concurrent first sign-ups both pass the hook — shared route: DB-level singleton guard — carried to the re-derivation
  - `[medium]` `[patch]` (edge-case, same root as row 5) email path missing catch — shared route: symmetric try/catch — carried to the re-derivation
  - `[medium]` `[patch]` pg Pool emits unhandled 'error' on idle-client failure (Neon failover) → process crash — fix: `pool.on('error', ...)` through the logger wrapper — carried to the re-derivation
  - `[low]` `[patch]` (edge-case, same root as row 4) static-asset redirect — shared route — carried to the re-derivation
  - `[low]` `[reject]` session-gateway throw (DB unreachable) yields 500 instead of a graceful error — DB outage makes the 500 acceptable; a graceful error page adds branches for a state with no everyday reachability beyond the outage itself
  - `[high]` `[intent_gap]` email bootstrap is unreachable through the product: better-auth's `/sign-in/email` never creates users (verified `sign-in.mjs`: no user → `INVALID_EMAIL_OR_PASSWORD`) and the form ships no sign-up call (grep signUp src/ = 0) — the I/O-matrix row "Email sign-in (first bootstrap) → Session created" cannot happen; the epic does not settle HOW the first email account is created (public sign-up affordance pinned by NOVA_OPERATOR_EMAIL vs out-of-band bootstrap procedure — observably different products, different takeover postures) — patch attempt saved at patch-1-2-connexion-operateur-intent-gap.patch; code reverted
  - `[low]` `[patch]` (verification-gap) the wired `user.create.before` hook is never executed by any test — only the pure policy is — fix: unit test importing the auth instance with mocked db + env stubs asserting `false` on existing user / email mismatch — carried to the re-derivation
  - `[low]` `[patch]` (verification-gap) the real SessionReader adapter is never executed (port only tested through hand-written mocks) — a reader regression causes an invisible sign-in lockout with all suites green — fix: unit test asserting the response mapping incl. `image ?? null` and the null case — carried to the re-derivation
  - `[high]` `[intent_gap]` (verification-gap, same root as edge-case row 6) email bootstrap unreachable — shared route: intent gap, see above

## Spec Change Log (append-only)

- **2026-10-02 — Drizzle ORM bumped 0.31.4 → ^0.45.2 (approved mid-execution by supervisor).** The locked `drizzle-orm 0.31.4` / `drizzle-kit 0.31.11` pairing from Story 1.1 was already broken and never exercised: every `drizzle-kit` 0.27–0.31 release asserts `drizzle-orm` `compatibilityVersion === 10` (verified in the published bundles of drizzle-kit 0.30.0–0.31.11), while `drizzle-orm 0.31.4` ships `compatibilityVersion = 7` — `npm run db:generate` therefore failed with "This version of drizzle-kit requires newer version of drizzle-orm" before any better-auth code ran, and no published drizzle-kit release pairs with drizzle-orm 0.31.x. Story 1.2 verification requires `db:generate`/`db:push` to pass. Bumping drizzle-orm to ^0.45.2 (0.45.3 installed) fixes the pre-existing pairing breakage AND satisfies better-auth 1.6.33's `drizzle-orm ^0.45.2` peer (previously deduped-invalid under `--legacy-peer-deps`); `drizzle-kit` stays 0.31.11; blast radius confined to the new auth schema (nothing else imports drizzle-orm; schema uses stable pg-core APIs only, extra-config in object form). The earlier "keep drizzle 0.31 locked" decision is superseded by this evidence (supervisor-approved). `--legacy-peer-deps` remains required via `.npmrc` solely for better-auth's optional `vitest ^2‖^3‖^4` peer vs the locked vitest 5. Two other execution-time corrections against the installed 1.6.33 package: (1) with `usePlural: true`, the drizzle adapter resolves models under plural keys (`schema: { users, sessions, accounts, verifications }`), and (2) `user.create.before` rejects by returning `false` (verified in `with-hooks.mjs`: `result === false → null` → `FAILED_TO_CREATE_USER`), matching the spec's "hook rejects" intent.

## Auto Run Result

Status: blocked
Blocking condition: intent gap

Summary: implemented the Story 1.2 auth layer (better-auth 1.6.33 over Drizzle: auth tables + migration, better-auth instance with the single-account hook, SessionReader port + globalThis registry, /api/auth route mount, Next 16 proxy optimistic gate, French /connexion surface, protected landing with Connect/Clés placeholder, sign-out server action, env/deploy docs, 10 test suites) — all verification commands passed and a full curl e2e smoke validated the runtime behavior. The first review pass then surfaced one unresolved intent gap that cannot be fixed from the spec.

Blocking condition detail — email bootstrap unreachable (high): better-auth's `/sign-in/email` never creates users (verified in the installed 1.6.33 `sign-in.mjs`: no user → `INVALID_EMAIL_OR_PASSWORD`), and the shipped form only calls `signIn.email` — so the spec's I/O-matrix row "Email sign-in (first bootstrap) → Session created" cannot happen through the product. The first email account can only be created via the raw sign-up API or Google OAuth. The epic's intent does not settle HOW the first operator account is created; two defensible designs lead to observably different products and different takeover postures:
1. A sign-up affordance on /connexion ("Créer le compte opérateur"), safe-ish only when `NOVA_OPERATOR_EMAIL` pins the identity — public first-come-wins registration on a reachable URL is an account-takeover vector;
2. Out-of-band bootstrap (documented sign-up API procedure / deploy-time seed with `NOVA_OPERATOR_EMAIL` set), keeping the public surface sign-in-only.
Root cause sits inside the spec's `<intent-contract>` (the matrix row itself); per the workflow the attempted change is preserved as `patch-1-2-connexion-operateur-intent-gap.patch` (this directory) and the code changes were reverted. A future run needs the intent (or its owner) to select between the two bootstrap designs before re-deriving.

Review findings breakdown: 22 findings — high 2 (the intent gap, reported by two layers), medium 8, low 8, false 4. Two high rows share one intent gap (see triage log). 16 rows route `patch` and are carried to the re-derivation (see Review Triage Log for each fix). 4 rows rejected with recorded refutations (composite index claim, core/Next coupling, nav 404s, .npmrc hammer) plus 1 low rejected (DB-down 500).

Verification performed (all passed): `npm run lint` (exit 0, scratch adapter imports outside the two scoped files still fail); `npm run typecheck` (exit 0); `npm test` 48/48 (10 files); `npm run test:arch` 6/6; `npm run db:generate` (no drift) + `npm run db:push` (applied) against a disposable embedded Postgres; `npm run build` (standalone + auth route + worker dist); curl e2e smoke: unauth `/` → 307 `/connexion`, forged cookie → 307, `/api/auth/ok` 200, email sign-up → session cookie + users=1, authed `/` → 200 shell (identity + Se déconnecter + Connect/Clés), `/connexion` with cookie → 307 `/`, second sign-up → 400 `FAILED_TO_CREATE_USER`, sign-in existing → 200, sign-out → 200 + cookie cleared + session revoked. Google OAuth round trip: skipped (placeholder credentials only — manual check documented per spec).

Residual risks: see the intent gap above (primary); deferred items in frontmatter (Story 1.3 master-key backup procedure; usdToMicros rounding with Story 2.1); Google OAuth round trip untested against real credentials.
