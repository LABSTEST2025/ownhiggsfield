-- Story 8.1 — Purge des orphans à la suppression (AC1 listing + AC2 purge).
-- OPERATOR MAINTENANCE ONLY: nothing in the app or worker wires this — the
-- deletion lifecycle (`deleteGeneration`) never purges; an output delete that
-- failed (the documented storage residual) leaves the orphan, and only THIS
-- script cleans it.
--
-- Run: `npm run storage:purge` (psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f
-- scripts/maintenance/purge-orphans.sql). Fail-loud: at the first error
-- ON_ERROR_STOP aborts the script — nothing half-runs.
--
-- The pinned shape (the deletion test asserts both statements verbatim —
-- the purge removes exactly the AC1 listing, nothing else):
--   guard:    s.key LIKE 'generations/%'
--   orphan:   NOT EXISTS a live row whose (user_id, id) owns the key
--
-- Why references/ can never be deleted: the guard pins the object-key
-- convention BOTH StoragePort backends share (key-compatible). An
-- `references/{userId}/{id}/{slot}.{ext}` key (an operator-uploaded reusable
-- input) never matches 'generations/%', so reference bytes survive even when
-- their source generation row is long gone.
--
-- Output keys are owned by (userId, id): `generations/{userId}/{id}/{index}.{ext}`.

-- AC1 — read-only orphan listing: absence verification for the dev Postgres
-- storage backend. SELECT before the purge — the purged set is printed, never
-- guessed.
SELECT s.key
FROM storage_objects s
WHERE s.key LIKE 'generations/%'
  AND NOT EXISTS (
    SELECT 1 FROM generations g
    WHERE s.key LIKE 'generations/' || g.user_id || '/' || g.id || '/%'
  );

-- AC2 — the purge itself: removes exactly the AC1 orphans (same shape, DML).
DELETE FROM storage_objects s
WHERE s.key LIKE 'generations/%'
  AND NOT EXISTS (
    SELECT 1 FROM generations g
    WHERE s.key LIKE 'generations/' || g.user_id || '/' || g.id || '/%'
  );
