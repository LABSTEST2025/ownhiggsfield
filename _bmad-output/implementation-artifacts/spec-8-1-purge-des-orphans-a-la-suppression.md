---
title: 'Story 8.1 — Purge des orphans à la suppression'
type: 'feature'
created: '2026-10-08'
status: 'done' # draft | ready-for-dev | in-progress | in-review | done
baseline_revision: '3109b1d' # current HEAD captured at step-03 start
route: 'oneshot' # oneshot | dispatch — set by step-02's route gate after design
review_loop_iteration: 0 # incremented by step-04 before each review loopback
followup_review_recommended: false # set by step-04 on status: done — true if the LLM decided another review pass is worthwhile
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


## Review Triage Log

### 2026-10-09 — Review pass

- verdicts: 28 findings — high 0, medium 3, low 12, false 13, maybe-false 0
- findings:
  - `[low]` `[reject]` Listing and purge fused in one invocation — the operator cannot run the AC1 listing alone via `npm run storage:purge` (blind-hunter) — verified real but the AC1 query is independently runnable via the spec's documented manual psql path (`psql -c`), the file prints the listing before every purge, and the purge is exactly-orphaned and idempotent; splitting files restructures the artifact the spec pinned as one durable file. Rejected low.
  - `[low]` `[reject]` No safeguard against pointing `DATABASE_URL` at a non-dev database (blind-hunter) — verified real outcome possible via a stale shell env, but the fix adds a speculative dev-marker guard (no marker exists in the schema) the intent never demanded; operator-owned tool, documented dev-backend scope. Rejected low.
  - `[false]` `[reject]` Concurrent-creation race: purge could delete in-flight bytes without an age cutoff (blind-hunter) — refuted: `generations/%` keys are only written for rows that already exist (the worker uploads outputs while the row is live/`running`), and launch uploads references BEFORE the row insert — but those are `references/…` keys the guard excludes. No in-flight window exists for generation keys.
  - `[false]` `[reject]` LIKE-concatenation ownership match imprecise (wildcards in ids) + unindexable (blind-hunter) — refuted: ids are UUIDv7 (hex + dashes only) so `%`/`_` cannot appear in real ids; the direction is retention-only anyway (an orphan is retained, never a live owner's key falsely matched).
  - `[low]` `[reject]` AC1 listing selects `s.key` only — no COUNT/size columns (blind-hunter) — verified: absence verification is the row count of the result set; the spec demands « une requête de maintenance simple », met. Rejected low.
  - `[medium]` `[patch]` (GROUP with verification-gap + intent-alignment) No test ever EXECUTES the purge SQL — every pin is a source-text assertion, so a jointly-wrong shape or key-convention drift ships green and an operator purge could delete live generations' object rows (blind-hunter; verification-gap pre-verified: repo-wide search shows no integration test runs the statements, and the repo idiom `TEST_DATABASE_URL`-gated integration tests exists at tests/queue-retention.integration.test.ts / tests/generations-launch.integration.test.ts). PATCHED: new `TEST_DATABASE_URL`-gated integration test seeding a live generation's output key + an orphan `generations/%` key + a `references/{userId}/{id}/{slot}` key whose source row is gone, executing the SQL file's statements and asserting only the orphan row is deleted.
  - `[false]` `[reject]` Missing `deleteGeneration` coverage: the lost-race branch (remove resolves false) (blind-hunter) — refuted: pinned by the existing Story 3.7 suite at tests/generation-core.test.ts:1955.
  - `[false]` `[reject]` Missing `deleteGeneration` coverage: empty/null outputs (blind-hunter) — refuted: « every terminal status is deletable » (generation-core.test.ts) pins rows with the factory-default `outputs: null` resolving `deleted`.
  - `[false]` `[reject]` Terminal gate only exercises `running` in the new file (blind-hunter) — refuted: `queued` is pinned by generation-core.test.ts:1869 (`it.each(["queued","running"])`).
  - `[false]` `[reject]` Foreign-id case untested (blind-hunter) — refuted: pinned at generation-core.test.ts:1857 (row owned by user-2, delete by user-1 → generation_unknown).
  - `[false]` `[reject]` Relative-path `readFileSync` in tests assumes repo-root cwd (blind-hunter) — refuted: the bare-relative read is the house idiom (openrouter-parameters.test.ts:88,275 reads `fixtures/...` the same way); vitest runs from the repo root.
  - `[low]` `[patch]` `epic-8-context.md` missing a trailing newline (blind-hunter) — verified (file ends `ADR.` with no 0a). PATCHED: newline appended.
  - `[false]` `[reject]` Docs don't scope the purge to the Postgres backend / psql undeclared (blind-hunter) — refuted: src/adapters/README.md says « for the dev Postgres storage backend » verbatim and the run command names psql explicitly.
  - `[low]` `[reject]` Test stub's `remove(id)` drops the userId argument (edge-case-hunter) — verified: the stub is weaker than generation-core.test.ts:1832's (which checks userId), but core cannot pass a foreign owner (the `getForUser` guard precedes `remove`), the lost-race/foreign branches stay pinned by the Story 3.7 suite, and the duplicate suite itself is spec-mandated. Rejected low.
  - `[false]` `[reject]` user_id/id containing `%` or `_` widens the constructed LIKE pattern (edge-case-hunter) — refuted: same UUIDv7 refutation as the blind-hunter wildcard finding.
  - `[low]` `[reject]` Listing SELECT and purge DELETE run as separate implicit transactions — printed purged set can diverge under concurrent mutation (edge-case-hunter) — verified in theory; the divergence is benign (the DELETE still removes exactly the orphans at its execution moment — only the printed preview can drift), single-operator dev maintenance tool. Rejected low.
  - `[low]` `[reject]` `sql.match(...)` returns null on marker drift → TypeError instead of a clean assertion (edge-case-hunter) — verified: vitest fails the test either way (the TypeError IS the failure); cosmetic failure mode. Rejected low.
  - `[low]` `[reject]` `shape()` with `indexOf` at -1 reduces to `slice(-1)` — pin could pass vacuously (edge-case-hunter) — verified: but the guard `toContain` assertions independently pin the guard text (`s.key LIKE 'generations/%'`), so the meaningful drift is caught; full vacuous pass requires simultaneous contradictions. Rejected low.
  - `[low]` `[patch]` `references: undefined` cast `as GenerationRow` violates the declared non-optional `references: GenerationReferenceRecord[]` contract (edge-case-hunter) — verified: the field is non-optional in GenerationRow and the cast silences tsc. PATCHED: `references: []` everywhere in the factory/overrides; cast dropped where it then compiles.
  - `[low]` `[reject]` « asserted verbatim from disk » overclaims — the pin is shape-level (comment-strip/normalize), not byte-verbatim (edge-case-hunter) — verified cosmetic: the test body documents its own shape-level pinning via `stripComments`/`normalized`; wording-only. Rejected low.
  - `[low]` `[reject]` Spec sketch uses `g.userId` while the SQL uses `g.user_id` (edge-case-hunter; also blind-hunter P2) — verified: the delivered SQL is correct and pinned; the fix would edit this build's spec — rejected per the spec-edit rule.
  - `[medium]` `[patch]` (verification-gap, pre-verified — same GROUP root as the executed-verification gap) No `TEST_DATABASE_URL`-gated integration test executes the SQL; the repo idiom exists. PATCHED with the group (see the blind-hunter group row).
  - `[false]` `[reject]` epic-context tension: « object purge happens at that finalization step » vs delivered operator-only purge (verification-gap; intent-alignment same root) — refuted: `deleteGeneration` DOES purge the deleted generation's recorded output keys at finalization (best-effort, pinned by the new tests); the epic-context sentence describes exactly that; the operator script covers only the pre-existing-orphan backlog per AC2. No contradiction.
  - `[false]` `[reject]` LIKE over-match is retention-only asymmetry (verification-gap observation) — refuted: same UUIDv7 refutation.
  - `[low]` `[reject]` The new `deleteGeneration` block duplicates the Story 3.7 pins in generation-core.test.ts (verification-gap observation; edge-case-hunter stub finding same root) — verified: spec-mandated (the spec demands a new pin file for the contract); harmless defense-in-depth. Rejected low.
  - `[false]` `[reject]` Reading A/B divergence: title/epic-context suggest finalization-surface behavior while the diff is operator-surface (intent-alignment) — refuted: AC1's own « (déjà le cas) » selects the verification+tooling reading; the diff implements the intent's own reading; the auditor's divergence is between the epic-context's summary wording and AC1, not between intent and diff.
  - `[medium]` `[patch]` (intent-alignment, same GROUP root) Tests exercise the SQL surface only textually — PATCHED with the executed-verification group.
  - `[false]` `[reject]` AC1 pin runs against stubs, not the real Postgres adapter (intent-alignment) — refuted: the epic explicitly assigns adapter-level integration tests to Story 8.2; the stub-level contract pin is this story's chosen surface per AC1 « déjà le cas ».

## Auto Run Result

Status: done

### Summary of implemented change

Story 8.1 — « Purge des orphans à la suppression » : deux livrables maintenance-shaped contre le backend dev Postgres (Neon), sans toucher le code applicatif (le port `StoragePort` reste fermé ; `deleteGeneration` inchangé — row-first, best-effort storage, log-and-continue, épinglé par tests) :
1. **AC1 (vérification d'absence)** — le contrat `deleteGeneration` est épinglé par 6 tests unitaires (chaque `output.key` enregistré passe à `deleteObject`, row-first avec l'ordre vérifié, `generation_unknown` avant tout write, gate terminale `not_deletable` sans write ni delete, `references/*` jamais deleteObject'd même avec des outputs, échec deleteObject non fatal) + la requête de maintenance simple documentée (SELECT NOT EXISTS sur les rows de génération vivantes) vit en tête du fichier SQL et dans la doc adapters.
2. **AC2 (purge documentée)** — `scripts/maintenance/purge-orphans.sql` : listing AC1 read-only puis DELETE guarded (`s.key LIKE 'generations/%'` + `NOT EXISTS` une row vivante `(user_id, id)`) — le guard épiné garantit que `references/{userId}/{id}/{slot}.{ext}` ne matche JAMAIS (les références réutilisables survivent à leur row source). Runnable via `npm run storage:purge` (psql `$DATABASE_URL` -v ON_ERROR_STOP=1, fail-loud). Doc : section « Maintenance scripts (Story 8.1) » dans src/adapters/README.md (operator-only, jamais wire dans l'app/worker).
3. **Exécution réelle épinglée** (patch review) — `tests/purge-orphans.integration.test.ts` (gated `TEST_DATABASE_URL`, idiom queue-retention/generations-launch) : exécute le texte COMPLET du script SQL contre une vraie base seedée (row vivante + son objet, orphan sans row, référence sans row source) et asserte que SEUL l'orphan est supprimé.

### Files changed

- `scripts/maintenance/purge-orphans.sql` (NEW) — l'artifact durable : header contractuel (OPERATOR MAINTENANCE ONLY, run command, guard/orphan shapes, garantie references/), AC1 SELECT listing, AC2 DELETE purge — mêmes shapes (test épiné).
- `tests/generation-deletion.test.ts` (NEW) — 6 pins du contrat deleteGeneration (AC1) + 4 pins du SQL (header opérateur, shapes identiques AC1/AC2, guard ne matche jamais une référence, script npm fail-loud) ; fabrique de rows type-safe (`references: []`, cast supprimé — patch review).
- `tests/purge-orphans.integration.test.ts` (NEW, patch review) — exécution réelle du script SQL contre une DB seedée, gated TEST_DATABASE_URL, skip propre sans env.
- `package.json` — script `storage:purge` (psql, ON_ERROR_STOP=1, fail-loud).
- `src/adapters/README.md` — section « Maintenance scripts (Story 8.1) » : opérateur-only, jamais wire, guard = garantie key-compatible, résidu documenté.
- `_bmad-output/implementation-artifacts/epic-8-context.md` (NEW) — contexte épic compilé au step-01 (newline final ajouté au patch review).
- `_bmad-output/implementation-artifacts/spec-8-1-purge-des-orphans-a-la-suppression.md` — cette spec (statut, baseline, triage log, résultat).

### Review findings breakdown

- 28 findings triés (blind-hunter 13, edge-case-hunter 8, verification-gap 4, intent-alignment 3) : high 0, medium 3, low 12, false 13, maybe-false 0.
- Patched (2 groupes / 4 findings) : (1) **medium** — le SQL n'était jamais EXÉCUTÉ (pins texte seulement ; drift de convention de clé ou shape conjointement fausse passerait au vert) → integration test gated TEST_DATABASE_URL exécutant le script complet (3 findings : blind-hunter, verification-gap pré-vérifié, intent-alignment — même racine) ; (2) **low** — `references: undefined` + cast `as GenerationRow` violant le contrat non-optionnel → `references: []` cast supprimé (edge-case-hunter) + newline final manquant sur epic-8-context.md (blind-hunter).
- Deferred : aucun.
- Rejected lows (10) : listing+purge fusionnés (la requête AC1 reste exécutable standalone via le psql documenté ; le purge est idempotent et exactly-orphaned) ; pas de garde anti-mauvaise-DB (garde speculative jamais demandée par l'intent) ; listing sans COUNT/size (le décompte = cardinal du résultat) ; stub remove sans userId (le guard getForUser précède remove ; branches épinglées par la suite Story 3.7) ; drift transactionnel listing/delete (divergence bénigne — le DELETE reste exactly-orphaned) ; match null → TypeError (vitest échoue le test de toute façon) ; slice(-1) vacuous (les assertions toContain du guard protègent indépendamment) ; « verbatim » surclaim (cosmétique — le corps du test documente le pin shape-level) ; sketch spec g.userId vs SQL g.user_id (le fix éditerait la spec — rejeté) ; duplication des pins Story 3.7 (mandatée par la spec, défense en profondeur).
- Rejected falses (13) : race concurrente (les clés generations/% n'existent que pour des rows déjà vivantes — worker uploade pendant running ; les références, uploadées avant l'insert, sont guard-exclues) ; wildcards LIKE (ids UUIDv7 — hex+dashes, pas de % ou _) ; lost-race/non-testé (épinglé génération-core.test.ts:1955) ; outputs null (épinglé par « every terminal status is deletable ») ; queued non-testé (génération-core:1869) ; foreign id (génération-core:1857) ; readFileSync relatif (idiome maison — openrouter-parameters.test.ts) ; docs non scopées backend (le README dit « dev Postgres storage backend » verbatim) ; tension epic-context (deleteGeneration purge BIEN les outputs de la row supprimée à la finalisation — la phrase epic-context décrit exactement cela) ; asymétrie retention-only (UUID refutation) ; reading A/B (l'AC1 « déjà le cas » sélectionne la lecture verification+tooling) ; pin stub-level vs adapter (Story 8.2 détient les integration tests adapter, per epic context).

### Follow-up review recommendation

`false` — patched counts by verdict : high 0, medium 1 (le groupe executed-verification, fermé par l'integration test qui passe contre la vraie DB de test), low 2 (cast type-safe + newline). Aucun `high` patché, un seul groupe `medium` — le risque non-vérifié nommé (exécution réelle du SQL) est désormais couvert par un test automatisé qui passe.

### Verification performed

- `npm run typecheck` — clean (tsc --noEmit).
- `npm run lint` — clean (eslint .).
- `npx vitest run` — 70 fichiers passés + 3 skipped, 994 tests passés + 11 skipped (suite complète, incluant les 10 tests de generation-deletion.test.ts ; l'integration test skip proprement sans TEST_DATABASE_URL).
- `TEST_DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/nova npx vitest run tests/purge-orphans.integration.test.ts` — 1/1 PASSED : le script SQL exécuté contre la vraie DB seedée supprime exactement l'orphan, la row vivante et la référence survivent.
- Vérification dev-DB réelle (psql, `DATABASE_URL` de .env.local) : listing AC1 read-only → `0` orphans (tous les objets stockés sont vivants) ; `BEGIN; DELETE…; ROLLBACK;` → `DELETE 0`, ROLLBACK, la table garde ses rows (aucune donnée touchée).
- `npm run storage:purge` exécuté par l'implémenteur contre la dev-DB (exit 0 ; SELECT + DELETE exécutés, fail-loud vérifié par une statement bidon → exit 1).
- Matrix test audit : les 4 rows de l'I/O & Edge-Case Matrix sont couvertes — « Report happy path » + « Purgable + blocked mixed » + « References never purge » par les pins SQL + l'integration test exécuté (listing == purge, guard references) ; « Delete finalization » par les 6 pins du contrat deleteGeneration — toutes les tests couvrants ont tourné et passé dans la sortie de vérification ci-dessus.

### Residual risks

- La procédure de purge est opérateur-only par design (le lifecycle ne purge jamais les orphans résiduels — résidu documenté v1) : un orphan créé par un échec deleteObject reste jusqu'à ce qu'un opérateur tourne `npm run storage:purge`.
- Le script purge la DB nommée par `DATABASE_URL` sans garde de marker dev (rejeté low) : un shell avec un env stale pointerait ailleurs — la procédure documentée cible la dev Neon.
- Les orphans du backend Scaleway bucket (le résidu documenté original) n'ont pas de chemin de purge dans cette story — le script ne touche que `storage_objects` (Neon) ; l'ADR/les tests integration de la Story 8.2 cadrent le reste.
- La listing AC1 dans le fichier SQL s'exécute fusionnée avec le purge via le npm script (rejeté low) : pour vérifier l'absence SANS purger, l'opérateur utilise le psql manuel documenté (psql -c) — la divergence de preview sous écritures concurrentes reste possible (bénigne : le DELETE reste exactly-orphaned).

