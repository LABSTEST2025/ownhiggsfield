# src/adapters

Implementations of the ports in `src/ports/`. Adapters may import core types
and ports, plus the concrete technology they wrap (drizzle, Neon/Scaleway
clients, provider SDKs). Route handlers, components and the worker must go
through core — never import from here directly (lint-enforced).

Backend selection (dev Neon Postgres vs prod Scaleway bucket, AWS rejected
this sprint, key compatibility across backends) is recorded in the ADR:
`docs/adr/0001-storage-backend-selection.md` (repo-root relative).

## Maintenance scripts (Story 8.1)

`scripts/maintenance/purge-orphans.sql` is OPERATOR-ONLY maintenance: the
orphan listing (read-only) and the orphan purge for the dev Postgres storage
backend — run manually via `npm run storage:purge` (psql fail-loud:
`$DATABASE_URL` `-v ON_ERROR_STOP=1`). NOTHING in the app or worker wires it —
the deletion lifecycle (`deleteGeneration`) never purges; a failed output
delete leaves the documented orphan, and only this script cleans it. The guard
pins the key-compatible object-key convention of both backends: `s.key LIKE
'generations/%'` never matches an `references/{userId}/{id}/{slot}.{ext}` key
(operator-uploaded reusable inputs survive their source generation forever).
