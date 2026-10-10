# ADR 0001 — Storage backend selection: Neon Postgres (dev), Scaleway S3 (prod)

- **Status:** Accepted — 2026-10-10 (Story 8.2, epic 8 "Stockage dev Neon — consolidation et fiabilité")
- **Deciders:** Operator (PO decision on AWS recorded 2026-10-05)
- **Scope:** the private object storage behind `StoragePort` (src/ports/storage.port.ts) — generation outputs and reusable references (AD-9: durable keys, ephemeral signed URLs).

## Context

The app needs private object storage for generation outputs (`generations/{userId}/{id}/{index}.{ext}`) and reusable reference inputs (`references/{userId}/{id}/{slot}.{ext}`), served only through short-TTL signed URLs. The production target has always been Scaleway Object Storage (`src/adapters/storage/scaleway.ts`, live since Story 2.5). Development runs bucket-less: a Neon Postgres (`DATABASE_URL`) is already the dev database, and during Sprint 2 the dev flow moved onto a Postgres-backed storage adapter (`src/adapters/storage/postgres.ts`, rows in `storage_objects`). An AWS S3 backend was proposed to unify dev and prod on one provider and was rejected this sprint (PO decision 2026-10-05).

## Decision

1. **Dev backend = Neon Postgres** (`PostgresStorage`, de facto since Sprint 2): binary puts live in the `storage_objects` table (`bytea`), idempotent upsert on the key primary key. The dev database growth is bounded by the Story 8.1 operator-only orphan purge (`npm run storage:purge`).
2. **Prod backend = Scaleway Object Storage, unchanged.** No migration, no behavior change.
3. **AWS S3 = rejected this sprint** (PO decision 2026-10-05). Revisit only if a concrete need (region, egress pricing, existing AWS estate) appears.
4. **Backend selection stays a one-line change:** `src/adapters/persistence/register.ts` picks Scaleway when `SCALEWAY_S3_BUCKET` is configured, else Postgres — core, ports, and UI never branch on the backend.

## Key compatibility

Both adapters share the SAME object-key convention, flowing through the port unmodified: `generations/{userId}/{id}/{index}.{ext}` and `references/{userId}/{id}/{slot}.{ext}`. A backend migration copies rows/objects verbatim (a future dev→prod promotion tool can be written against the port alone); keys are never reformatted per backend, and the Story 8.1 purge guard (`s.key LIKE 'generations/%'`) is valid against both backends' key spaces.

## Consequences

- **Serving differs by backend:** the bucket backend returns presigned object URLs; the Postgres backend has no direct object URL — `signedGetUrl` mints self-authenticating `/api/storage` URLs (HMAC presign over `BETTER_AUTH_SECRET`, TTL + content type inside the signed payload, bucketed half-TTL for mint stability) and the app proxies the bytes (src/app/api/storage/route.ts, pinned by tests/storage-route.test.ts).
- **Signed-URL contract (NFR-3) is backend-independent, with concrete numbers:** house TTL = `SIGNED_URL_TTL_SECONDS = 300` (src/core/jobs/generation.ts); served cache = `Cache-Control: private, max-age=150` (half the TTL — private: never a shared/CDN cache on a signed surface); the expiry is bucketed to half-TTL steps so consecutive mints inside one window are byte-identical (mint stability). Pinned by tests/storage-route.test.ts and tests/storage-presign.test.ts.
- **Dev data is proxied and auditable:** every dev object is a queryable row (count/size by SQL), which enabled the Story 8.1 maintenance tooling (`scripts/maintenance/purge-orphans.sql`).
- **Future AWS adoption:** implement a third `StoragePort` adapter + extend the one-line selection in `register.ts`; no core change expected (that is the property this ADR protects).

## References

- `src/ports/storage.port.ts` — the backend-agnostic contract (`put/get/deleteObject/signedGetUrl`)
- `src/adapters/storage/postgres.ts` · `src/adapters/storage/scaleway.ts` — the two adapters
- `src/adapters/persistence/register.ts` — the one-line backend selection
- `src/core/storage/presign.ts` · `src/core/storage/serve.ts` · `src/app/api/storage/route.ts` — the Postgres serving path
- `scripts/maintenance/purge-orphans.sql` — Story 8.1 dev-data maintenance
- Epic 8 context: `_bmad-output/implementation-artifacts/epic-8-context.md`