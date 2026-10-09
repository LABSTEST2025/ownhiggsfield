---
title: 'Story 8.1 — Purge des orphans à la suppression'
type: 'feature'
created: '2026-10-08'
status: 'ready-for-dev' # draft | ready-for-dev | in-progress | in-review | done # draft | ready-for-dev | in-progress | in-review | done
route: 'oneshot' # oneshot | dispatch — set by step-02's route gate after design
review_loop_iteration: 0 # incremented by step-04 before each review loopback
context: ['_bmad-output/implementation-artifacts/epic-8-context.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** La suppression d'une génération (flux Story 3.7 v1) retire la row mais ne garantit pas — et ne permet pas de vérifier — que les objets correspondants dans Neon (`storage_objects`) sont purgés : chaque `output.key` est déjà passé à `deleteObject` best-effort (les échecs laissent des orphans, résidu documenté), et les orphans préexistants du debug n'ont aucune procédure de purge. Les données mortes occupent indéfiniment la base.

**Approach:** Deux ACs, toutes deux maintenance-shaped contre le backend dev Postgres (Neon) — le port reste fermé (aucune surface listing/purge ajoutée à `StoragePort` : put/get/delete/presign seulement, la doc-header du port épinglant les orphans comme résidu documenté v1) :
1. **AC1 (vérification d'absence)** — la suppression continue de passer chaque `output.key` enregistré à `deleteObject` (déjà le cas, épinglé par test), et l'absence d'orphans devient vérifiable par une requête de maintenance simple : un SQL documenté dont la forme épinée (NOT EXISTS sur les rows de génération vivantes) détecte toute row `storage_objects` dont la clé `generations/{userId}/{id}/…` ne correspond plus à une row vivante.
2. **AC2 (purge documentée)** — une procédure de purge documentée ET runnable (script SQL + npm script) supprime les orphans préexistants : objects sans row de génération vivante correspondante. Les `references/*` ne sont jamais purgés automatiquement (le résidu documenté v1) — même si leur row source est supprimée.

## Boundaries & Constraints

**Always:** L'absence d'orphans est vérifiable par une requête simple documentée. La procédure de purge est runnable via npm (`storage:purge`) avec fail-loud sur erreur (`ON_ERROR_STOP`) et jamais de purge des `references/*` ni de suppression de row de génération vivante. Tout changement d'output rendu existant est ré-épinglé, jamais supprimé ni affaibli (NFR-4). Aucune surface ajoutée au port `StoragePort`.

**Never:** Ne jamais modifier `deleteGeneration`'s contract (row-first, best-effort storage, log-and-continue — le contrat reste tel quel) ; ne jamais purger automatiquement les `references/*` ; ne jamais toucher la surface listing du port ; ne jamais modifier `_bmad-output/implementation-artifacts/sprint-status.yaml` (orchestrator-owned) ; pas de purge automatique dans le cycle de vie (toute purge est une maintenance opérateur).

</frozen-after-approval>

## Implementation Notes

- `src/core/jobs/generation.ts` — `deleteGeneration` (lines ~1191–1223) : guards `getForUser` (existence-never-leaked) puis gate TERMINAL (queued/running → `not_deletable`, NO storage delete), ROW supprimée en PREMIER (`port.remove`), puis chaque `outputs[].key` passé à `storage.deleteObject(output.key)` best-effort — échec log-and-continue (« orphan left on the bucket », le résidu documenté). **AC1 « déjà le cas » : confirmé verbatim** — l'implémentation ne touche pas ce flux, elle l'épinne par test (un test unitaire du contrat deleteObject: chaque `output.key` enregistré est passé, les échecs non fatals).
- `src/adapters/persistence/schema.ts` — `storageObjects` (line ~200) : `key` PK text, `content_type`, `bytes` bytea, `size_bytes`, `created_at`. Clés du backend Postgres (`src/adapters/storage/postgres.ts`, sous le répertoire des clés du backend Scaleway, compatible): `generations/{userId}/{id}/{index}.{ext}` et `references/{userId}/{id}/{slot}.…`. **La purge ne cible que `generations/%`** — un `LIKE 'generations/%'` guard est la garantie « references/* ne sont jamais purgées ».
- `src/adapters/persistence/register.ts` — sélection backend (line ~45): `SCALEWAY_S3_BUCKET` configuré → Scaleway, sinon **PostgresStorage = dev default** (la purge AC2 cible le backend dev Neon via `DATABASE_URL`, sslmode=require, la var utilisée par `src/adapters/persistence/db.ts`).
- `scripts/maintenance/purge-orphans.sql` — NOUVEAU artifact durable, maintenance-shaped contre le backend dev. Le SQL n'ajoute rien au port : il lit la même table que l'adapter. Formes épinées :
  1. **Requête de maintenance simple (AC1)** — vérifiable par COUNT/liste :
     ```sql
     SELECT s.key
     FROM storage_objects s
     WHERE s.key LIKE 'generations/%'
       AND NOT EXISTS (
         SELECT 1 FROM generations g
         WHERE s.key LIKE 'generations/' || g.userId || '/' || g.id || '/%'
       );
     ```
  2. **Purge (AC2)** — la même forme épinée en DELETE, guarded, ran via npm:
     ```sql
     DELETE FROM storage_objects s
     WHERE s.key LIKE 'generations/%'
       AND NOT EXISTS (
         SELECT 1 FROM generations g
         WHERE s.key LIKE 'generations/' || g.userId || '/' || g.id || '/%'
       );
     ```
     Le guard `LIKE 'generations/%'` est la garantie « references/* ne sont jamais purgées » (une clé `references/{userId}/{id}/…` ne matche jamais `generations/%`, et même si sa row source est supprimée). Fail-loud via `ON_ERROR_STOP`.
- `package.json` — nouveau script `"storage:purge": "psql \"$DATABASE_URL\" -v ON_ERROR_STOP=1 -f scripts/maintenance/purge-orphans.sql"` (procédure runnable, fail-loud).
- `src/adapters/README.md` — section maintenance ajoutée sous la doc des adapters : la requête simple, la purge et la garanties (references/*, la surface du port inchangée). La forme épinée vit dans le fichier SQL, la doc pointe vers lui.
- Tests: `tests/generation-deletion.test.ts` (NOUVEAU ou extension d'un suite existant) — pin unitaire du contrat deleteObject de `deleteGeneration` (chaque `output.key` enregistré → `deleteObject`, échec non fatal, ROW-first), pin « la purge ne cible que `generations/%` » via la lecture du SQL (guard verbatim dans le fichier, la doc pointe vers lui) — le SQL lui-même est vérifié contre la vraie base dev via psql (read-only COUNT + transaction ROLLBACK, pas de purge automatique).
- Verification: `npm run typecheck`, `npm run lint`, `npx vitest run` (suite complète), `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "$(read-only COUNT)"` (vérifiable) et `BEGIN; DELETE…; ROLLBACK;` (la purge s'exécute correctement sans toucher les vraies données).

