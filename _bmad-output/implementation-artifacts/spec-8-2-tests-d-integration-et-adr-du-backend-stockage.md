---
title: 'Story 8.2 — Tests d-integration et ADR du backend stockage'
type: 'feature'
created: '2026-10-10'
status: 'done' # draft | ready-for-dev | in-progress | in-review | done
baseline_revision: 'cd77fa81320e2413188f29956aef95d2221722c3' # current HEAD captured at step-03 start
route: 'oneshot' # oneshot | dispatch — set by step-02's route gate after design
review_loop_iteration: 0 # incremented by step-04 before each review loopback
followup_review_recommended: false # set by step-04 on status: done — true if the LLM decided another review pass is worthwhile
context: ['_bmad-output/implementation-artifacts/epic-8-context.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Le backend stockage dev (l'adapter `PostgresStorage` + la route `/api/storage`) est livré mais non cadré au niveau intégration : les comportements put/get/delete de l'adapter (upsert idempotent, lecture null sur clé inconnue, delete effectif) et la cartographie HTTP de la route (403 signature modifiée/expirée, 404 clé inconnue signée, 200 avec le content type enregistré et `Cache-Control: private, max-age=150`) ne sont exécutés contre aucune vraie base ni aucun vrai handler. Et le choix backend (Neon = dev, Scaleway = prod, AWS rejeté) ne vit nulle part comme décision consignée : l'épic exige que le retour au bucket (ou le passage à AWS plus tard) reste un changement d'une ligne, documenté.

**Approach:** Trois livrables, tests-first contre les surfaces existantes (aucun changement de code de production) :
1. **AC1 (adapter, integration)** — des tests d'intégration `PostgresStorage` (gated `TEST_DATABASE_URL`, idiome maison queue-retention/generations-launch) contre une vraie base de test : round-trip put→get (contentType + bytes identiques), upsert idempotent (deux puts sur la même clé → une seule row, dernier write gagnant), lecture `null` sur clé inconnue, `deleteObject` effectif (get → null après), delete d'une clé inconnue résout sans erreur.
2. **AC2 (route, mint → serve)** — des tests du handler `GET /api/storage` (idiome maison generations-detail-route : handler importé et appelé avec un `Request`, register mocké, port de stockage stub enregistré) : 403 sur signature modifiée et sur URL expirée, 404 sur clé inconnue correctement signée (l'existence ne fuit jamais passé le gate de signature), 200 avec le content type ENREGISTRÉ (celui minté, jamais la métadonnée stockée) et `Cache-Control: private, max-age=150` exact, `Content-Disposition: attachment` quand `fn` est présent. La propriété MINT STABLE est épinglée à ce niveau aussi (NFR-3 déchargé par ces tests + l'ADR) : deux mints dans la même fenêtre → URL byte-identique.
3. **AC3 (ADR)** — un ADR consignant le choix backend : Neon Postgres = dev (fait, de facto), Scaleway Object Storage = prod (inchangé), AWS rejeté ce sprint (décision PO 2026-10-05), compatibilité des clés entre backends (même convention `generations/{userId}/{id}/{index}.{ext}` / `references/{userId}/{id}/{slot}.…` à travers le port), swap = une ligne dans `register.ts`. Emplacement : `docs/adr/0001-storage-backend-selection.md` (décision de l'implémentation — le repo n'a pas de répertoire ADR ; `docs/` est le home project-knowledge de la config BMAD).

</frozen-after-approval>

## Boundaries & Constraints

**Always:** Les tests d'intégration adapter sont gated `TEST_DATABASE_URL` et skip proprement sans env (CI déterministe, réseau/DB-free) ; les tests de route sont déterministes et DB-free (port stub enregistré via le registry core). Toute sortie rendue modifiée est ré-épinglée, jamais supprimée ni affaiblie (NFR-4). L'ADR cite la ligne de décision de `register.ts` et la convention de clés partagée.

**Never:** Ne jamais modifier la surface du port `StoragePort` ni le contrat mint/verify (`src/core/storage/presign.ts` — déjà épinglé par `tests/storage-presign.test.ts`, on étend, on n'affaiblit pas) ; ne jamais toucher `src/adapters/persistence/register.ts` ni aucun code de production ; ne jamais modifier `_bmad-output/implementation-artifacts/sprint-status.yaml` (orchestrator-owned) ; aucun changement de schéma ; l'ADR n'est jamais wire dans le runtime (document only).

## Implementation Notes

- `src/adapters/storage/postgres.ts` — l'adapter testé tel quel via `createPostgresStorage()` : `put` upsert (`onConflictDoUpdate` sur `storageObjects.key` — l'idempotence AC1 est ce comportement), `get` (null sur absent), `deleteObject` (delete par clé), `signedGetUrl` délègue au presign core. La connection est lazy — les modules se chargent sans DB ; les tests pointent `process.env.DATABASE_URL = TEST_DATABASE_URL` AVANT le chargement des modules (idiome generations-launch.integration.test.ts:41-50).
- `src/adapters/persistence/schema.ts` — `storageObjects` (line ~200) : `key` text PK, `content_type`, `bytes` bytea, `size_bytes`, `created_at`. Les tests de l'adapter utilisent des clés préfixées et uniques (ex. `tests/postgres-storage/{uuid}/…`) et nettoient après eux (afterAll) — aucune interférence avec les clés `generations/%` ou `references/%` réelles.
- `src/app/api/storage/route.ts` — le handler `GET(request)` : parse searchParams (malformed URL → 403) → `serveStorageObject` (core) → 403 `invalid` / 404 `not_found` / 200 avec `Content-Type` = le content type MINTÉ, `Content-Length`, `Cache-Control: private, max-age=150` exact, `Content-Disposition: attachment; filename="…"` quand `fn` non vide. Le module importe `@/adapters/persistence/register` en side-effect — les tests le mockent (`vi.mock("@/adapters/persistence/register", () => ({}))`, idiome generations-download-route.test.ts:17-18) et enregistrent un port stub via `registerStorage` du registry core (`src/core/storage/registry`).
- `src/core/storage/presign.ts` — `mintStorageUrl(key, { ttlSeconds, responseContentType?, downloadFilename? })` (bucketed half-TTL — MINT STABLE) et `verifyStorageUrl(searchParams)` (TTL + signature dans le payload signé). Nécessite `BETTER_AUTH_SECRET` — idiom de stub dans les tests : save/restore env (idiome storage-presign.test.ts:9-20). TTL house = `SIGNED_URL_TTL_SECONDS = 300` (src/core/jobs/generation.ts:323).
- `src/core/storage/serve.ts` — `serveStorageObject` : verify → `getStorage().get(key)` → `{ kind: "object", contentType (minté), bytes, downloadFilename }`. Le stub de port implémente `put/get/deleteObject/signedGetUrl` (interface `StoragePort` complète) — get renvoie l'objet seedé ou null.
- `tests/postgres-storage.integration.test.ts` (NEW) — gated `TEST_DATABASE_URL` (skip sinon) : round-trip put→get (bytes byte-equality + contentType), upsert idempotent (put A puis put B sur la même clé → get renvoie B, une seule row en DB via un count direct), get clé inconnue → null, deleteObject → get null, delete clé inconnue → résout. Pool pg fermé en afterAll (idiome house).
- `tests/storage-route.test.ts` (NEW) — déterministe, DB-free : 403 tampered (sig modifié), 403 expired (`exp` passé), 404 signed-unknown key, 200 avec headers exacts (Content-Type minté, Cache-Control `private, max-age=150` verbatim, Content-Disposition avec `fn`), MINT STABILITY (deux mints même ttl → byte-identiques, fetchés tous les deux → 200). Réutilise les helpers d'URL de storage-presign.test.ts.
- `docs/adr/0001-storage-backend-selection.md` (NEW) — ADR léger (format MADR-ish) : Status Accepted, Context (backend dev bucket-less, port hexagonal AD-9), Decision (Neon Postgres = dev — `PostgresStorage` sur `storage_objects` ; Scaleway = prod inchangé ; AWS rejeté ce sprint — décision PO 2026-10-05), Consequences (key-compatible : même convention de clés à travers le port, swap = la ligne de sélection dans `register.ts`, migration future = copie verbatim des rows ; les bytes sont proxifiés par l'app — pas d'URL directe). Lie aussi le NFR-3 (mint stable + short TTL) déchargé par les tests route + ce document.
- `src/adapters/README.md` — une ligne pointant vers l'ADR (le README documente déjà le maintenance script 8.1).
- Verification: `npm run typecheck`, `npm run lint`, `npx vitest run` (suite complète — les nouveaux tests route passent, l'integration skip sans env), `TEST_DATABASE_URL=postgres://postgres:dev@127.0.0.1:5433/nova npx vitest run tests/postgres-storage.integration.test.ts` (contre la vraie DB de test, schéma appliqué via `npm run db:push`).

### Notes d'implémentation (2026-10-10)

- Livré tel que spécifié : `tests/postgres-storage.integration.test.ts` (4 tests gated `TEST_DATABASE_URL` : round-trip, upsert idempotent avec count SQL direct, get unknown → null, delete effectif + delete idempotent), `tests/storage-route.test.ts` (5 tests déterministes DB-free via port stub enregistré au registry core, register mocké), `docs/adr/0001-storage-backend-selection.md` (ADR MADR-ish : Status/Context/Decision/Key compatibility/Consequences), `src/adapters/README.md` (ligne pointant vers l'ADR).
- Décision 403-expired : l'expiration est testée avec une URL RÉELLEMENT expirée (mint ttl=1 → bucket 1 s, attente ~2,1 s, signature toujours valide, `exp` passé → 403) — plus fort que le tamper-exp du pin presign existant.
- Décision 200-content-type : le stub seede une métadonnée stockée DIFFÉRENTE du ct minté (`application/x-stale`) — le pin assert que le `Content-Type` servi est le ct MINTÉ (le enregistré), jamais la métadonnée stockée.
- Diagnostics session (informatifs, acceptés) : `async` sur `signedGetUrl` du stub requis par le contrat `StoragePort` (`Promise<string>`) ; « Objet introuvable » = message d'erreur français voulu (langue UI maison).

## Review Triage Log

### 2026-10-10 — Review pass (blind-hunter, contexte frais)

- verdicts : 15 findings — high 0, medium 0, low 7 (4 patchés en 4 groupes), false 2, rejected-low 5, maybe-false 0.
- patched (4 groupes / 7 findings) :
  - **A (route 403 renforcé)** — paramètre signé manquant (`key/exp/ct/sig`) jamais exercé au niveau handler + body 403 non épinglé (le 404 pin son body, pas le 403) → le test 403 boucle sur les 4 paramètres supprimés et assert `« URL de stockage invalide ou expirée. Rechargez la page. »` verbatim (NFR-4).
  - **B (hygiène intégration)** — le test delete n'avait pas de try/finally (row seedée qui fuit si l'expect échoue, contrairement à la promesse du header) → try/finally ajouté ; le pool singleton drizzle (`getPool()`, exporté par db.ts) n'était jamais fermé → `getPool().end()` en afterAll.
  - **C (constante importée)** — `TTL_SECONDS = 300` hardcodé avec un commentaire de ligne rotte → import de `SIGNED_URL_TTL_SECONDS` (exporté src/core/jobs/generation.ts).
  - **D (complétude docs)** — l'ADR omettait les chiffres NFR-3 (TTL 300 s, `max-age=150`, bucket half-TTL) et n'avait pas de section References (path register.ts absolu absent) → Consequences chiffrées + section References ajoutées ; ancre « repo-root relative » sur le path ADR dans le README adapters.
- rejected low (5) : branche malformed-URL → 403 inatteignable via un vrai `Request` (défensive, hors AC) ; `signedGetUrl` adapter-level jamais testé (hors périmètre AC1 — délégation single-sourced, épinglée core + route) ; edge 0-byte spéculatif (outputs jamais vides) ; duplication des helpers storage-presign (idiome maison — aucun module test-utils partagé dans le repo) ; sleep 2,1 s pour la vraie expiration (honnête, négligeable vs suite 35 s).
- false (2) : `sprint-status.yaml` modifié — par l'orchestrator (sync-sprint-status, target in-progress), chemin sanctionné ; le Never de la spec lie l'implémentation, pas le workflow. `.mcp.json` — config d'environnement de session (serveur MCP `rea`), sans rapport avec la story, exclue du commit.
- followup_review_recommended : `false` — aucun high/medium, 4 groupes low patchés et re-vérifiés au vert (typecheck, lint, 999 passés / 15 skipped, intégration 4/4 contre la vraie DB).