# src/core

The pure hexagonal core. Contains business logic, shared conventions, and the
logger wrapper — and **nothing else**:

- **Never** import from `src/adapters/`, database clients (`drizzle-orm`, `pg`,
  `postgres`, …), job queues (`pg-boss`), or provider SDKs. This is enforced by
  `eslint.config.mjs` (`no-restricted-imports` on `src/core/**`) and by
  `tests/architecture.test.ts`.
- Need I/O? Define an interface in `src/ports/` and let adapters implement it.
- **Never** call `console.*` — import the logger from
  `src/core/observability/logger.ts` (the only file allowed to write to the
  console).

Sub-domains: `shared/` (MicroUsdInt, env), `observability/` (logger),
`vault/` (arrives with Story 1.2/1.3).
