---
stepsCompleted:
  - step-01-validate-prerequisites
  - step-02-design-epics
  - step-03-create-stories
  - step-04-final-validation
inputDocuments:
  - _bmad-output/planning-artifacts/prds/prd-ownhiggsfield-pi-2026-10-01/prd.md
  - _bmad-output/planning-artifacts/architecture/architecture-ownhiggsfield-pi-2026-10-01/ARCHITECTURE-SPINE.md
  - _bmad-output/planning-artifacts/ux-designs/ux-ownhiggsfield-pi-2026-10-01/DESIGN.md
  - _bmad-output/planning-artifacts/ux-designs/ux-ownhiggsfield-pi-2026-10-01/EXPERIENCE.md
  - _bmad-output/planning-artifacts/docs/sprint2-debug-learnings.md
sprintContext: Sprint 2 — premier cycle de tests (décomposition partielle : ce fichier ne couvre que le travail nouveau, la breakdown v1 reste dans epics.md)
---

# Nova Studio - Epic Breakdown (Sprint 2)

## Overview

Ce document couvre UNIQUEMENT le travail nouveau issu des premiers tests de Nova Studio. Il complète (et ne remplace pas) `epics.md` qui détient la breakdown v1 complète. Source principale : les enseignements du premier cycle de tests (`docs/sprint2-debug-learnings.md`) et les arbitrages du PO du 2026-10-05.

Décisions PO prises en entrée :
- Pas d'AWS S3 ce sprint (Scaleway reste le backend bucket ; Neon Postgres est le backend dev de fait).
- Les compteurs d'usage (`usage_daily/weekly/monthly`) sont inclus dans la story solde.
- La vidéo OpenRouter est intégrée ce sprint (l'endpoint `/videos/models` existe — contre-info du 2026-10-03).

## Requirements Inventory

### Functional Requirements

Amendements aux FR v1 :

- **FR-3a (P0, amendement FR-3)** : le solde de clé OpenRouter lit directement `data.limit_remaining` de `GET /api/v1/key` (null = clé illimitée → affichage « illimité », jamais un solde vide) ; compteurs d'usage (`usage` all-time, `usage_daily/weekly/monthly`) affichés avec le solde.
- **FR-6a (P0, amendement FR-6)** : les formulaires de paramètres sont générés depuis la **surface par modèle** fournie par le provider (`GET /api/v1/images/models` → `supported_parameters` : enums exacts, ranges ; `GET /api/v1/videos/models` → `supported_aspect_ratios/supported_durations/supported_resolutions`) — stockée en jsonb par `provider_models` au sync, lue depuis le catalog store (fallback : schéma conservateur statique quand la surface est absente).
- **FR-7a (P0, amendement FR-7)** : la vidéo OpenRouter est servie via le catalogue `/videos/models` (le modèle Veo 3.1 et suivants deviennent proposables dans l'UI), le submit vidéo composant `model` + `prompt` au niveau transport (contrat /images appliqué à /videos).

Nouvelles exigences du cycle de tests :

- **S2FR-1 (P0)** : les paramètres envoyés au transport respectent le contrat vérifié par fixture de chaque endpoint — aucun champ du schéma UI ne part vers le transport sous un nom non accepté par le provider.
- **S2FR-2 (P0)** : tout submit synchrone (> 10 s mesuré) dispose d'un timeout réseau dédié largement supérieur à la latence mesurée, sans dépasser l'expiry du job pg-boss.
- **S2FR-3 (P1)** : le pricing vidéo (`pricing_skus.generate`) alimente l'estimateur pré-lancement pour les modèles vidéo OpenRouter.
- **S2FR-4 (P1)** : les références image en entrée (`input_references`, 0–14 selon le modèle) et les frame images vidéo (`first_frame`/`last_frame`) sont modélisées au niveau schéma quand la surface les expose.

### NonFunctional Requirements

- **NFR-1** : le sync reste « échec → garder l'ancien catalogue » sur CHAQUE endpoint (images, vidéos) — un endpoint en erreur ne désactive jamais les rows de l'autre.
- **NFR-2** : un endpoint de découverte public (images) ne doit pas exposer de clé : le fetch keyless est préféré quand le provider l'accepte.
- **NFR-3** : les URLs de lecture des objets restent courtes-TTL et jamais persistées ni loggées (AD-9), avec la propriété de MINT STABLE (deux mints dans la même fenêtre → URL identique) — le polling UI ne doit jamais provoquer de re-téléchargement visible.
- **NFR-4** : le comportement byte-identique des rendus épinglés (Story 2.6 v1) est assujetti aux changements assumés : tout changement de rendu de chips/action bar est couvert par une mise à jour des tests d'épinglage, jamais par leur suppression.

### Additional Requirements

- Le filtre modality du sync doit accepter la vidéo OpenRouter (la conclusion « aucun modèle vidéo » du 2026-10-03 est obsolète).
- Le contract de SUBMIT `POST /api/v1/videos` doit être **vérifié live AVANT l'implémentation** (30 min de curl) — analogie `/images` non prouvée.
- Les latences de submit vidéo (synchrone vs asynchrone) déterminent si le fix timeout image (120 s) s'applique aussi à la vidéo.
- Le format des outputs vidéo dans le poll (URL directe vs base64) détermine le chemin de stockage (déjà générique par `kind` côté worker).
- Le backend Postgres (dev) n'a pas de politique de purge : les rows supprimées laissent des orphans `storage_objects` (même résidu documenté que le bucket) — à traiter dans la formalisation.
- L'instance PgBoss n'a pas de handler `error` global (crash `ERR_UNHANDLED_ERROR` observé sur timeout de connexion) — story de résilience candidat, hors périmètre si la charge le demande.

### UX Design Requirements

- **UX-DR21** : la ligne meta des cartes (modèle · params · montant · ★ · projet · Supprimer) ne doit jamais déborder : wrap ou structure en deux lignes, troncature ellipsis sur le paramsSummary, le montant restant toujours lisible ; rendu vérifié à la largeur de carte minimale.
- **UX-DR22** : la barre d'actions de l'overlay (« voir ») applique le même traitement (Supprimer / télécharger / varier / utiliser comme référence) — aucune action coupée à la largeur minimale.
- **UX-DR23** : le solde de clé illimitée s'affiche « illimité » (jamais vide, jamais « 0 ») ; les compteurs d'usage apparaissent dans le panneau clé sans encombrer la carte.

### FR Coverage Map

FR-3a: Epic 6 — solde/usage de clé (limit_remaining + illimité)
FR-6a: Epic 5 — surfaces de paramètres par modèle (jsonb + lecture store)
FR-7a: Epic 5 — vidéo OpenRouter (sync, submit composé, activation UI)
S2FR-1: Epic 5 — contrats transport par fixture
S2FR-2: Epic 5 — timeouts dédiés (submit synchrone)
S2FR-3: Epic 5 — pricing vidéo (estimateur)
S2FR-4: Epic 5 — input_references / frame_images au schéma
NFR-1: Epic 5 — sync par endpoint, échec → garde l'ancien
NFR-2: Epic 5 — fetch keyless préféré
NFR-3: Epic 8 — mint stable et TTL court (vérification + doc)
NFR-4: Epic 7 — épinglages byte-identiques mis à jour, jamais supprimés
UX-DR21: Epic 7 — ligne meta sans débordement
UX-DR22: Epic 7 — barre d'actions overlay sans débordement
UX-DR23: Epic 6 — affichage « illimité » + compteurs

## Epic List

### Epic 5: Catalogue vivant — les vrais paramètres de chaque modèle
[L'opérateur voit et choisit les paramètres exacts de chaque modèle (ratios, resolution, n, durée, résolution vidéo) sur les 57+ modèles image et les modèles vidéo OpenRouter ; la vidéo OpenRouter devient générable de bout en bout]
**FRs covered:** FR-6a, FR-7a, S2FR-1, S2FR-2, S2FR-3, S2FR-4, NFR-1, NFR-2

### Epic 6: Clarté des coûts — solde et usage de clé
[L'opérateur voit toujours le crédit restant de sa clé (ou « illimité ») et ses usages — plus jamais un panneau clé muet]
**FRs covered:** FR-3a, UX-DR23

### Epic 7: Interface sans débordements
[Les cartes et l'overlay restent lisibles à toutes les largeurs — aucune action coupée, le montant toujours visible]
**FRs covered:** UX-DR21, UX-DR22, NFR-4

### Epic 8: Stockage dev Neon — consolidation et fiabilité
[La suppression libère réellement l'espace (purge des orphans), les tests d'intégration cadrent l'adapter/route, et l'ADR consigne le choix backend]
**FRs covered:** NFR-3 (+ exigences additionnelles : purge orphans, doc/ADR)

## Epic 5: Catalogue vivant — les vrais paramètres de chaque modèle

L'opérateur voit et choisit les paramètres exacts de chaque modèle (ratios, resolution, n, durée, résolution vidéo) sur les 57+ modèles image et les modèles vidéo OpenRouter ; la vidéo OpenRouter devient générable de bout en bout.

### Story 5.1: Sync du catalogue étendu — surfaces de paramètres par modèle

As an opérateur de Nova Studio,
I want le catalogue se sync via les endpoints de découverte `/images/models` et `/videos/models` et stocke la surface de paramètres exacte de chaque modèle,
So that les formulaires et le submit reflètent ce que chaque modèle accepte vraiment (et pas un compromis conservateur).

**Acceptance Criteria:**

**Given** le sync OpenRouter planifié ou déclenché au boot
**When** les endpoints `/images/models` et `/videos/models` répondent 200
**Then** chaque modèle est upserté dans `provider_models` avec `parameter_surface` (jsonb) contenant les enums/ranges du provider, et la modality vidéo est retenue pour les modèles vidéo

**Given** l'endpoint images répond 200 mais l'endpoint vidéos échoue
**When** le sync se termine
**Then** les rows images sont mises à jour et les rows vidéos conservent leur état précédent (NFR-1 : l'échec est isolé par endpoint, aucun endpoint en erreur ne désactive l'autre)

**Given** les endpoints sont publics
**When** le sync fetch
**Then** `/images/models` est fetch keyless (NFR-2), `/videos/models` avec Bearer si requis — et aucun échec de sync ne vide le catalogue (le contrat « échec → garder l'ancien » est épinglé par test)

### Story 5.2: Formulaires de paramètres exacts depuis le store

As an opérateur,
I want que les chips de paramètres de la page Créer reflètent la surface du modèle choisi (18 ratios pour seedream, `resolution` 1K/2K, `n` jusqu'à sa vraie borne, `duration` 5/8 pour Veo),
So that je peux exprimer ce que le modèle sait faire — et que le provider ne rejette jamais un paramètre que l'UI m'a proposé.

**Acceptance Criteria:**

**Given** un modèle avec `parameter_surface` en base
**When** le launch valide les params et la page Créer rend les chips
**Then** le schéma est construit depuis la surface stockée (enum → select, range → number) lue via le catalog store — plus le schéma statique

**Given** un modèle SANS surface (row absente du sync)
**When** le launch valide
**Then** le fallback reste le schéma conservateur statique actuel (aucune régression)

**Given** les options de chips changent avec la surface réelle
**When** les tests épinglés (byte-identiques, Story 2.6 v1) tournent
**Then** ils sont mis à jour pour épingler les nouveaux rendus — jamais supprimés (NFR-4)

### Story 5.3: Fix du submit vidéo — contrat transport `/videos`

As an opérateur,
I want que le submit vidéo envoie un body conforme au contrat `/videos` (model + prompt composés au niveau transport),
So that une génération vidéo ne meurt pas en Zod `model undefined` comme les images l'ont fait.

**Acceptance Criteria:**

**Given** le contrat réel de `POST /api/v1/videos` (champs requis, réponse 202, latence)
**When** la vérification live est faite (curl avec la clé du PO, 30 min max, AVANT implémentation)
**Then** les champs requis sont consignés dans `sprint2-debug-learnings.md` et la fixture de submit est mise à jour

**Given** un launch vidéo
**When** le worker submit
**Then** le body est composé `{...params, model: providerModelId, prompt}` (pattern submitImage) — plus aucun champ de schéma UI ne part vers le transport sous un nom non accepté (S2FR-1)

**Given** le submit vidéo est synchrone ou lent
**When** la latence mesurée dépasse 10 s
**Then** le timeout dédié du submit (pattern `IMAGE_SUBMIT_TIMEOUT_MS`) est appliqué, sans dépasser l'expiry pg-boss (S2FR-2)

### Story 5.4: Vidéo OpenRouter de bout en bout dans l'UI

As an opérateur,
I want générer une vidéo via un modèle OpenRouter (ex. Veo 3.1) depuis la page Créer,
So that je n'ai plus à changer de provider pour la vidéo.

**Acceptance Criteria:**

**Given** des modèles vidéo sync dans le catalogue
**When** la page Créer liste les modèles
**Then** les modèles vidéo OpenRouter sont proposables (chips duration/ratios/résolution depuis la surface), l'estimateur utilise `pricing_skus.generate` (S2FR-3), et le worker route le poll vidéo sur le vocabulaire de statuts existant

**Given** une génération vidéo complétée
**When** le poll renvoie les outputs
**Then** les sorties sont stockées puis servies (chemin générique par `kind` déjà en place), visibles dans le grid/overlay avec le player vidéo existant

### Story 5.5: Références image et frame images au schéma

As an opérateur,
I want que les modèles acceptant `input_references` (0–14) et les frame images vidéo (`first_frame`/`last_frame`) exposent ces entrées dans les slots,
So that l'image-to-image et l'animation à frame de départ deviennent possibles sur les modèles qui le supportent.

**Acceptance Criteria:**

**Given** un modèle dont la surface expose `input_references` (max > 0)
**When** la page Créer rend les slots
**Then** les slots références apparaissent bornés par la surface (le max exact du modèle), et les références partent en `input_references` au transport au format `{type: image_url, image_url: {url}}`

**Given** un modèle vidéo avec `supported_frame_images`
**When** les slots se rendent
**Then** le slot first_frame/last_frame proposé correspond exactement aux valeurs de la surface

**Given** un modèle sans références dans sa surface
**When** les slots se rendent
**Then** aucun slot référence n'apparaît (comportement actuel conservé)

## Epic 6: Clarté des coûts — solde et usage de clé

L'opérateur voit toujours le crédit restant de sa clé (ou « illimité ») et ses usages — plus jamais un panneau clé muet.

### Story 6.1: Solde de clé exact — `limit_remaining` + « illimité » + compteurs

As an opérateur,
I want voir le crédit restant de ma clé OpenRouter (ou « illimité ») et mes usages,
So that je sais toujours combien il me reste avant de lancer une génération coûteuse.

**Acceptance Criteria:**

**Given** une clé OpenRouter sans plafond (`limit === null`)
**When** le worker lit `GET /api/v1/key`
**Then** le solde affiché est **« illimité »** (UX-DR23 — jamais vide, jamais « 0 »)

**Given** une clé plafonnée
**When** la lecture de balance revient
**Then** le solde affiché est `data.limit_remaining` **tel quel** (plus le calcul `limit − usage`), et la carte/clé reste cohérente avec un solde à zéro (alerte plutôt qu'absence)

**Given** le panneau clé
**When** il se rend
**Then** les compteurs `usage` (all-time), `usage_daily/weekly/monthly` apparaissent sans encombrer les cartes de génération (UX-DR23)

**Given** la lecture de balance échoue (réseau, clé révoquée)
**When** l'UI se rend
**Then** le dernier solde connu reste affiché avec son horodatage — pas d'affichage vide

## Epic 7: Interface sans débordements

Les cartes et l'overlay restent lisibles à toutes les largeurs — aucune action coupée, le montant toujours visible.

### Story 7.1: Ligne meta des cartes sans débordement

As an opérateur,
I want que la ligne meta des cartes (modèle · params · montant · ★ · projet · Supprimer) reste lisible à toutes les largeurs,
So that je peux toujours lire le coût et agir sur la carte.

**Acceptance Criteria:**

**Given** une carte de génération à la largeur minimale de la grille
**When** le rendu se fait
**Then** aucun élément ne déborde : wrap ou deux lignes, `paramsSummary` tronqué ellipsis, le **montant toujours visible** (UX-DR21)

**Given** le strip Créer (sans chip Supprimer ni select projet)
**When** le rendu se fait
**Then** le strip reste intact — la modification ne change pas le rendu strip sauf épinglage assumé (NFR-4)

### Story 7.2: Barre d'actions de l'overlay sans débordement

As an opérateur,
I want que la barre d'actions de l'overlay « voir » (Supprimer / télécharger / varier / référence) reste entièrement cliquable,
So that aucune action ne soit coupée ou inatteignable à la largeur minimale.

**Acceptance Criteria:**

**Given** l'overlay ouvert à la largeur minimale
**When** la barre d'actions se rend
**Then** toutes les actions sont accessibles (wrap ou menu de débordement), aucune coupure (UX-DR22)

**Given** le fix en place
**When** les tests d'épinglage tournent
**Then** les rendus modifiés sont ré-épinglés (NFR-4)

## Epic 8: Stockage dev Neon — consolidation et fiabilité

La suppression libère réellement l'espace (purge des orphans), les tests d'intégration cadrent l'adapter/route, et l'ADR consigne le choix backend.

### Story 8.1: Purge des orphans à la suppression

As an opérateur,
I want que la suppression d'une génération supprime aussi ses objets stockés dans Neon (`storage_objects`),
So that les données mortes n'occupent pas indéfiniment la base.

**Acceptance Criteria:**

**Given** une génération terminée supprimée par l'opérateur (flux Story 3.7 v1)
**When** la finalisation tourne
**Then** chaque `output.key` enregistré est passé à `deleteObject` (déjà le cas) **et** l'absence d'orphans est vérifiable par une requête de maintenance simple

**Given** des orphans préexistants (créés pendant le debug)
**When** la procédure de purge documentée tourne
**Then** les objects sans row de génération vivante correspondante (clé `generations/{userId}/{id}/…`) sont supprimés — les `references/*` restent réutilisables et ne sont jamais purgés automatiquement (le résidu documenté v1)

### Story 8.2: Tests d'intégration et ADR du backend stockage

As a développeur,
I want des tests d'intégration sur l'adapter Postgres + la route `/api/storage` et un ADR consignant le choix backend,
So that le backend dev est cadré et le retour au bucket (ou vers AWS plus tard) reste un changement d'une ligne.

**Acceptance Criteria:**

**Given** l'adapter `PostgresStorage`
**When** les tests d'intégration tournent (put/get/delete/round-trip contre une vraie base de test)
**Then** upsert idempotent, lecture null sur clé inconnue, delete effectif

**Given** la route `/api/storage`
**When** les tests tournent (mint → serve)
**Then** 403 sur signature modifiée/expirée, 404 sur clé inconnue signée, 200 avec le content type enregistré et `Cache-Control: private, max-age=150` — la propriété de MINT STABLE est épinglée (NFR-3)

**Given** la sélection backend
**When** l'ADR est écrit
**Then** il consigne : Neon = dev (fait), Scaleway = prod (inchangé), AWS = rejeté ce sprint (décision PO 2026-10-05), compatibilité des clés entre backends
