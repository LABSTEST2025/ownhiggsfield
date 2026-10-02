---
title: 'Hexagonal scaffold & EU deployment foundation'
type: 'feature'
created: '2026-10-02'
status: 'done'
review_loop_iteration: 0
followup_review_recommended: true
baseline_revision: '1cbb1023aff0439a4c3a88d41c2fec3a06d0fb7b'
context: []
warnings: []
deferred:
  - summary: >-
      Encrypted off-host master-key backup procedure is an obligation without
      operational steps in deploy/README.md.
    evidence: |-
      deploy/nova-worker.env.template notes the backup as mandatory (AD-7) but no
      command, cadence, or storage location is documented. The master key itself
      does not exist until Story 1.3 (NOVA_MASTER_KEY placeholder is empty), so
      the procedure cannot be exercised in this story; it must land with Story 1.3
      when the vault and master key exist.
    location: >-
      deploy/nova-worker.env.template / deploy/README.md
    severity: low
  - summary: >-
      No usdToMicros conversion with an explicit rounding policy in
      core/shared/micro-usd.ts.
    evidence: |-
      Later stories must convert provider USD floats to MicroUsdInt. AD-2 fixes
      the policy (convert exactly once, round half-even, raw retained) at the
      adapter boundary in Epic 2; adding the helper now, with no consumer, risks
      baking in the wrong rounding semantics before the adapters define it.
      Implement with Story 2.1.
    location: >-
      src/core/shared/micro-usd.ts
    severity: low
---

<intent-contract>

## Intent

**Problem:** The repository is empty — no application, no conventions, no deployment story. Every other Nova Studio story depends on a hexagonal scaffold, a locked design system, and an EU deployment envelope existing first.

**Approach:** Scaffold the Structural Seed layout on the adopted stack, enforce the hexagonal boundary and shared conventions with lint + an architecture test + CI, implement the locked design tokens and the Top bar shell with a status page, and deliver the systemd/deployment envelope as versioned artifacts (units, env templates, scripts) — configured via environment, never executed against a real VPS in this story.

## Boundaries & Constraints

**Always:**
- Match the Structural Seed layout exactly: `src/core/`, `src/ports/`, `src/adapters/`, `src/app/`, `src/worker/`, `drizzle/`, `fixtures/`.
- Stack: TypeScript 5.x, Node 22, Next.js 16 (standalone output), React 19, Tailwind 4, shadcn/ui, Drizzle 0.31, Zod.
- Hexagonal boundary enforced mechanically: core must not import adapters, database clients, or provider SDKs — checked by an architecture test and/or lint `no-restricted-imports`.
- One logger wrapper in core; lint forbids raw `console.*` under `src/`.
- Shared conventions from day one: branded `MicroUsdInt` money type (format to USD only at UI edges), UUID v7 stored as `text`, DB tables `snake_case` plural, TS `camelCase`, `timestamptz` UTC / ISO 8601 at API edges.
- Design tokens exactly as locked (see Design Notes); `html lang="fr"`, `prefers-reduced-motion` honored, transitions 150–200 ms.
- All runtime config via environment variables; provide `.env.example` with `DATABASE_URL` (Neon EU, `sslmode=require`) and storage placeholders; never commit real secrets or the master key.
- Local dev runs against a disposable Postgres (docker or Neon branch) documented in the dev README.

**Never:**
- No starter template (`create-next-app` output must not define the layout — the Seed does).
- No auth, no key vault, no provider connectors, no `generations`/`keys` tables — those are Stories 1.2/1.3/2.x.
- No real VPS provisioning/execution — systemd units and deploy scripts are written and linted, not run remotely.
- No UI beyond the Top bar shell and the status/landing page.
- Nothing anywhere (code, fixtures, docs, CI exceptions) that trips the CI key-shaped-string grep.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Fresh checkout | `npm ci && npm run build` | Standalone Next.js build + worker entry compile; typecheck passes | Missing env vars fail loudly with a message pointing at `.env.example` |
| Boundary violation | A `src/core/**` file imports from `src/adapters/**` or a DB client | `npm run test:arch` fails (and lint blocks it) with a clear error naming the file | Test is deterministic, no network |
| Missing balance env (status page) | Page rendered without provider config | Status page renders fine — scaffold page has no runtime dependency on provider config | No error expected |

</intent-contract>

## Code Map

Greenfield — every path below is created by this spec.

- `package.json` / `tsconfig.json` / `next.config.ts` -- workspace manifest (scripts: dev/build/lint/typecheck/test/test:arch), TS 5 strict, Next 16 standalone output
- `eslint.config.mjs` -- `no-console` under `src/` (allow the logger wrapper file), restricted imports for core
- `src/core/`, `src/ports/`, `src/adapters/`, `src/worker/`, `drizzle/`, `fixtures/` -- Seed directories with README-stated conventions (ports define interfaces; adapters implement them; worker is the only plaintext-key process later)
- `src/core/shared/micro-usd.ts` -- branded `MicroUsdInt` type + `formatUsd()` (French formatting, only UI edge) 
- `src/core/observability/logger.ts` -- single logger wrapper, redaction hook, child loggers
- `src/app/globals.css` -- Tailwind 4 `@theme` tokens (locked palette/spacing/type scale)
- `src/app/layout.tsx` / `src/app/page.tsx` -- root layout (`lang="fr"`, dark native, reduced-motion) and status page
- `src/components/top-bar.tsx` -- Top bar per UX-DR4 (brand, nav pills, balance-pill slot)
- `tests/architecture.test.ts` -- boundary test (core purity) 
- `drizzle.config.ts` -- Drizzle config reading `DATABASE_URL`
- `deploy/systemd/*.service`, `deploy/README.md` -- web + worker units (separate users, `LimitCORE=0`, `PrivateTmp=yes`), EnvironmentFile template, install steps
- `.github/workflows/ci.yml` -- typecheck/lint/tests + key-shaped-string grep across repo (including `fixtures/`)

## Tasks & Acceptance

**Execution:**
- `package.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `.gitignore` -- scaffold manifest, strict TS, standalone build, lint rules -- the toolchain every later story assumes
- `src/core/**`, `src/ports/**`, `src/adapters/**`, `src/app/**`, `src/worker/**`, `drizzle/`, `fixtures/` -- Seed directories with minimal exports (micro-usd, logger) and no business logic -- the layout contract
- `src/core/shared/micro-usd.ts`, `src/core/observability/logger.ts` -- conventions implemented once in core -- later stories import, never re-implement
- `src/app/globals.css`, `src/app/layout.tsx`, `src/components/top-bar.tsx`, `src/app/page.tsx` -- design tokens + shell + status page -- the locked visual identity made executable
- `tests/architecture.test.ts`, `.github/workflows/ci.yml` -- mechanical boundary + convention enforcement -- gaps are caught in CI, not in review
- `drizzle.config.ts`, `.env.example`, `deploy/systemd/*.service`, `deploy/README.md` -- deployment envelope artifacts -- EU posture recorded, not executed

**Acceptance Criteria:**
- Given the repository is initialized, when the project is scaffolded, then the layout matches the Structural Seed exactly (`src/core/`, `src/ports/`, `src/adapters/`, `src/app/`, `src/worker/`, `drizzle/`, `fixtures/`) on the adopted stack (TypeScript 5.x, Node 22, Next.js 16 standalone, React 19, Tailwind 4, shadcn/ui, Drizzle 0.31, Zod), core imports adapters/DB/provider SDKs only through ports (enforced by lint + architecture test), all logging goes through one wrapper with `console.*` lint-forbidden in `src/`, and shared conventions are in place (branded `MicroUsdInt`, UUID v7 as `text`, snake_case plural tables, `timestamptz` UTC, CI grep for key-shaped strings)
- Given the deployment envelope, when reviewed, then systemd units place Next.js and the pg-boss worker as two processes under separate systemd users with a root-owned mode-0600 EnvironmentFile readable only by the worker user, `LimitCORE=0`, `PrivateTmp=yes`; the database is Neon Postgres EU (`sslmode=require`) and storage Scaleway Object Storage EU (private bucket) via env config; local dev docs specify a disposable Postgres with sandbox provider keys
- Given the locked design tokens, when any page renders, then the app is native dark (#0B0B0D base) with the locked palette, Geist/Inter + mono for every number, 1200 px content column, 8/12 px radii, no shadows or gradients, 150–200 ms transitions, `html lang="fr"`, `prefers-reduced-motion` honored
- Given the VPS deployment procedure, when followed, then the app is reachable under the Top bar shell (UX-DR4: brand, nav Créer · Bibliothèque · Dépenses) rendering in under 200 ms p95 outside generation

## Design Notes

Locked token values (from DESIGN.md — implement as CSS custom properties / Tailwind theme):

```css
--app: #0B0B0D; --surface: #131316; --raised: #1B1B20; --border: #26262C;
--border-interactive: #6B6B74; --text: #EDEDEF / #A0A0A8 / #6B6B74;
--accent: #D1FE17; --accent-text: #0B0B0D;
--status: running #58C4DD / success #3DDC97 / warning #F5B54A / error #F16A6A;
spacing 4px base (8/12/16/24/32/48); type 12/13/14/16/20/28; radii 8/12;
```

- Borders are the only separator — no shadows, no gradients, no tinted surfaces. Accent marks selection/interactive state, never decoration.
- The pg-boss worker process needs its entry (`src/worker/index.ts`) to exist as a buildable target even though it has no jobs yet.
- Unit-test framework: Vitest (runs `tests/architecture.test.ts` and later unit tests).

## Verification

**Commands:**
- `npm ci && npm run build` -- expected: standalone build succeeds, no type errors
- `npm run lint` -- expected: passes; deliberately importing a DB client in `src/core` in a scratch file fails lint (verify then remove)
- `npm run test:arch` -- expected: boundary test passes; reversed (violating) fixture fails
- `npm run dev` + `curl localhost:3000` -- expected: status page renders under the Top bar in dark theme with the three nav destinations
- `grep -rEni '[A-Za-z0-9_-]{20,}' --include='*.ts' --include='*.env*' .` spot-check -- expected: no key-shaped literals committed

**Manual checks:**
- Systemd units: separate users, `EnvironmentFile` path root-owned 0600 comment, `LimitCORE=0`, `PrivateTmp=yes` present in both units
- `prefers-reduced-motion`: emulate in devtools — transitions disabled, content unchanged

## Spec Change Log

<!-- Append-only. Empty until the first bad_spec loopback (none so far). -->

## Review Triage Log

### 2026-10-02 — Review pass (blind-hunter 16 · edge-case-hunter 16 · verification-gap 6 · intent-alignment 0)

- verdicts: 38 findings — high 3, medium 12, low 14, false 6, maybe-false 0
- findings:
  - `[high]` `[patch]` Logger KEY_SHAPED_VALUE misses provider key shapes (sk-or-v1-, sk-ant-, sk_live_, AKIA, AIza, ghp_) caught by CI grep — regex aligned with .github/workflows/ci.yml (mirrored, commented); fake test fixtures built at runtime so source stays grep-clean
  - `[medium]` `[patch]` Architecture test and lint rules out of sync (wavespeed*, @vercel/postgres missing from FORBIDDEN_RULES) — mirrored exactly
  - `[medium]` `[patch]` Caller boundary narrower than documented (app/components/worker could import DB clients/SDKs) — DB/queue and provider-SDK groups added to HEXAGONAL_BOUNDARY_CALLERS; arch test scan extended to src/app, src/components, src/worker
  - `[medium]` `[patch]` Worker exits immediately → systemd unit dead under Type=simple — keep-alive interval added; verified boots, stays alive, SIGTERM shuts down cleanly
  - `[medium]` `[patch]` SIGTERM handler registered after main() returns (unreachable) — registered before start
  - `[low]` `[patch]` deploy/README.md lacks Node 22 prerequisite despite hardcoded /usr/bin/node — prerequisite step added
  - `[low]` `[patch]` deploy/README.md lacks post-install smoke check — systemctl status/journalctl/curl step added before reverse proxy
  - `[low]` `[defer]` Master-key backup obligation without procedure — procedure cannot be exercised until NOVA_MASTER_KEY exists (Story 1.3); recorded in deferred
  - `[false]` `[reject]` .env.example NODE_ENV=production poisons dev server — refuted: node_modules/next/dist/server/lib/router-server.js:110 forces NODE_ENV by invoked mode; next dev never inherits production from .env
  - `[low]` `[reject]` Nav links point at routes that 404 — out of scope: the intent excludes UI beyond the Top bar shell + status page (spec Never); destinations are later stories' deliverables
  - `[low]` `[patch]` Nav hover adds a border → 1px layout shift — permanent transparent border on inactive pills
  - `[low]` `[patch]` No drizzle workflow commands — db:generate/db:push scripts added and documented in README
  - `[low]` `[defer]` Missing usdToMicros with explicit rounding policy — implement with Story 2.1 adapters per AD-2 (round half-even, convert exactly once); recorded in deferred
  - `[low]` `[patch]` Meta can clobber reserved record fields (ts/level/message/service) — stripReserved applied to meta and user-supplied bindings
  - `[low]` `[patch]` CI lacks permissions block/concurrency group; test:arch duplicates npm test — permissions:contents:read + concurrency added; duplicate step removed
  - `[low]` `[patch]` Nearly every new file lacked a trailing newline — all terminated
  - `[medium]` `[patch]` Child bindings bypass the redaction hook — user bindings redacted at logger construction
  - `[medium]` `[patch]` Message field written without redaction — message passes through the redactor
  - `[high]` `[patch]` KEY_SHAPED_VALUE misses sk-or-v1-/sk-ant-/AKIA shapes — same root cause as finding 1, same fix
  - `[medium]` `[patch]` JSON.stringify can throw on circular/BigInt meta (crashes caller) — try/catch fallback record; walker made cycle-safe (WeakSet)
  - `[low]` `[patch]` Error instances serialize as {} — Error → {name, message, stack}
  - `[medium]` `[patch]` Worker has no keep-alive — same root cause as finding 4
  - `[medium]` `[patch]` Architecture test missing wavespeed*/@vercel/postgres — same root cause as finding 2
  - `[false]` `[reject]` eslint '../adapters/**' misses deep relative imports — refuted empirically: scratch import '../../adapters/persistence/db' flagged by '**/adapters/**'
  - `[medium]` `[patch]` Caller rule message claims DB/SDK enforcement while banning only adapters — same root cause as finding 3
  - `[low]` `[patch]` CI lacks concurrency group — same root cause as finding 15
  - `[low]` `[patch]` CI grep --include whitelist omits file types while comment claims whole-repo — includes dropped, excludes kept
  - `[false]` `[reject]` isActive misses nested sub-routes — no nested route is reachable in v1; correct behavior for reachable states
  - `[false]` `[reject]` microUsd accepts values beyond MAX_SAFE_INTEGER — unreachable scale (~9×10¹² USD); no plausible path
  - `[false]` `[reject]` formatUsd throws on invalid locale — no caller passes a custom locale; default is a constant
  - `[low]` `[patch]` requireEnv returns whitespace-padded value — returns trimmed
  - `[low]` `[patch]` drizzle-kit before Story 1.2 fails with an opaque internal error — db:* scripts added; requireEnv already fails loudly on the URL (pointed message)
  - `[medium]` `[patch]` Redaction contract has no verification anywhere — tests/logger.test.ts added (redaction of bindings/meta/message, reserved protection, Error serialization, circular safety)
  - `[low]` `[patch]` requireEnv loud-failure contract unverified — tests/env.test.ts added (missing/blank throw with .env.example pointer, trimmed return)
  - `[low]` `[patch]` Top bar active-destination pill unverified — tests/top-bar.test.tsx added (aria-current + raised-pill classes, mocked usePathname)
  - `[high]` `[patch]` KEY_SHAPED_VALUE diverges from CI grep pattern — same root cause as finding 1
  - `[false]` `[reject]` I/O matrix row 1 "missing env fails loudly on the build path" unimplemented — the scaffold build reads no env; no missing-env state is reachable at build time; the loud-fail contract belongs to runtime consumers (requireEnv, now tested)
  - `[medium]` `[patch]` Arch test openai pattern (optional (?:\/|$)) over-matches openai* prefixes — aligned with eslint's exact list

## Auto Run Result

Status: done

Summary: implemented the Story 1.1 scaffold — Structural Seed hexagonal layout (src/core, src/ports, src/adapters, src/app, src/worker, drizzle/, fixtures/), locked design tokens + Top bar shell + French status page, mechanical boundary enforcement (eslint no-restricted-imports + tests/architecture.test.ts extended to callers), single logger wrapper with full redaction contract, MicroUsdInt + requireEnv conventions, CI (typecheck/lint/tests/build/key-shaped grep, permissions + concurrency), EU deployment envelope artifacts (systemd units with hardening, env templates, install + smoke-check procedure).

Files changed:
- package.json / tsconfig.json / tsconfig.worker.json / next.config.ts / postcss.config.mjs / eslint.config.mjs — toolchain, standalone build, hexagonal lint rules (core + callers)
- src/core/shared/micro-usd.ts, src/core/shared/env.ts, src/core/observability/logger.ts — money boundary, loud env failure, single logger with redaction
- src/app/globals.css, src/app/layout.tsx, src/app/page.tsx, src/components/top-bar.tsx — design tokens, shell, status page
- src/worker/index.ts — buildable worker entry, keep-alive + clean SIGTERM
- tests/architecture.test.ts, tests/micro-usd.test.ts, tests/logger.test.ts, tests/env.test.ts, tests/top-bar.test.tsx, tests/status-page.test.tsx — boundary (core + callers), conventions, redaction, active pill, env-independent status page
- drizzle.config.ts, .env.example, deploy/systemd/*.service, deploy/*.env.template, deploy/README.md — EU deployment envelope (documented, never executed)
- .github/workflows/ci.yml — full verification pipeline incl. key-shaped-string grep (word-boundary anchored)
- README.md, CLAUDE.md — conventions and commands

Review findings breakdown: 38 findings — 3 high, 12 medium, 14 low all patched (24 grouped patch entries applied in this pass); 2 deferred (master-key backup procedure → Story 1.3; usdToMicros rounding → Story 2.1); 7 rejected (6 false with refutations recorded, 1 out-of-scope: nav 404 — intent excludes UI beyond the shell).

Follow-up review recommendation: true — unverified risk: the redaction contract is now unit-tested, but no production call site logs metadata yet (the worker logs fixed strings); real job logging arrives with Stories 1.3/1.4 and should get a review pass on first use. Patched counts: high 1 (grouped entry covering 3 findings), medium 7 (grouped), low 9 (grouped).

Verification performed:
- npm ci && npm run build — exit 0 (standalone server.js + dist-worker compiled)
- npm run lint — exit 0
- npm run typecheck — exit 0
- npm test — 6 files, 20/20 passed; npm run test:arch — 5/5 passed
- next dev + curl — HTTP 200, lang="fr", Créer/Bibliothèque/Dépenses nav present
- worker binary — boots, logs JSON via wrapper, stays alive (keep-alive), SIGTERM → clean shutdown (both lines observed)
- key-shaped-string grep (CI pattern, word-boundary anchored) — clean across repo
- Manual: systemd units carry separate users, root-owned 0600 EnvironmentFile (read by PID 1 before privilege drop), LimitCORE=0, PrivateTmp=yes in both units

Residual risks:
- No real VPS/Neon/Scaleway execution happened (by design — envelope is documented, not provisioned); first real deploy should be treated as a new verification surface.
- Logger redaction is unit-tested but has no production call site with metadata yet (first exercised in Stories 1.3/1.4).
- Nav destinations (/creer, /bibliotheque, /depenses) 404 until their stories land.
- Pi-lens advisory (informational): relative import without extension in src/worker/index.ts:9 — intentional, adding .js would break the worker's moduleResolution: node build.
