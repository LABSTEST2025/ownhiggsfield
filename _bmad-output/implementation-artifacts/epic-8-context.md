# Epic 8 Context: Stockage dev Neon — consolidation et fiabilité

<!-- Generated from planning artifacts. Regenerate with compile-epic-context if planning docs change. -->

## Goal

Consolidate the dev storage backend (Neon Postgres) into a reliable, well-tested foundation: deletion of a generation must actually free storage (no orphaned `storage_objects` rows left behind, including orphans created during debug), the Postgres storage adapter and the `/api/storage` serving route must be pinned by integration tests, and an ADR must record the backend selection so that returning to the bucket (or moving to AWS later) remains a one-line change.

## Stories

- Story 8.1: Purge des orphans à la suppression
- Story 8.2: Tests d'intégration et ADR du backend stockage

## Requirements & Constraints

- Deleting a generation (via the existing cancellable-delete flow) must finalize with every recorded `output.key` passed to `deleteObject`, and the absence of orphans must be verifiable with a simple maintenance query.
- A documented purge procedure must clean up pre-existing orphans (created during the debug phase). Only objects matching the live-generation key pattern (`generations/{userId}/{id}/…`) with no corresponding live generation row may be purged. `references/*` objects remain reusable and must never be purged automatically.
- Integration tests for the Postgres storage adapter (put/get/delete/round-trip against a real test database) must pin: idempotent upsert, null read on unknown key, effective delete.
- Integration tests for the `/api/storage` route (mint → serve) must pin: 403 on tampered or expired signature, 404 on signed-but-unknown key, 200 serving the recorded content type with `Cache-Control: private, max-age=150`.
- The MINT STABLE property must be pinned by tests: two mints within the same window produce an identical URL; UI polling must never cause a visible re-download.
- The ADR must record: Neon Postgres = dev backend (de facto), Scaleway Object Storage = prod (unchanged), AWS rejected this sprint (PO decision 2026-10-05), and key compatibility across backends.

## Technical Decisions

- Object storage sits behind the `StoragePort` (hexagonal ports/adapters); the backend is selected in `persistence/register.ts` so backend swaps stay trivial.
- Dev backend is the Postgres storage adapter backed by the `storage_objects` table; object keys are Scaleway-compatible so the same key shapes work across backends.
- Serving uses an HMAC presign core (mint + verify) producing self-authenticating `/api/storage` URLs with a bucketed half-TTL (deterministic mint), derived from `BETTER_AUTH_SECRET`.
- Generation rows store durable object keys only (outputs as `{ key, contentType, bytes }`); signed URLs are short-TTL, minted per request server-side, never persisted and never logged. With the Postgres backend, bytes are proxied through the app (no direct object URLs exist), and download redirects must absolutize relative minted URLs.
- The dev Postgres backend currently has no purge policy: deletion leaves orphaned `storage_objects` rows (the documented v1 residue) — this epic formalizes the cleanup.

## Cross-Story Dependencies

- Story 8.1 hooks into the deletion finalization from the v1 cancellable-delete story: deletion only finalizes after the grace window expires, and object purge happens at that finalization step (cancelled deletions purge nothing).
- `references/*` objects are reused by reference-slot flows (e.g., image-to-image and frame inputs); the purge must never delete them, even when their source generation is gone.
- The NFR-3 verification/documentation obligation (mint stability + short TTL) is discharged by this epic's route tests and ADR.
