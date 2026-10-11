# Nova Studio — ownhiggsfield-pi

**Nova Studio** est un studio de génération IA (images et vidéos) : un seul
endroit pour connecter ses clés providers, lancer des générations, suivre les
couts au modèle près et gérer sa bibliothèque — construit **de bout en bout
avec un agent de codage IA** (aucune ligne écrite à la main).

## Construit avec un agent IA — la preuve par le dépôt

Ce dépôt n'est pas seulement un produit : c'est la trace complète d'un sprint
développé par un agent IA selon la méthode **BMAD** (spec → epics/stories →
build → review indépendante → rétrospective) :

- **8 epics, 28 stories** livrées et validées, de l'échafaudage hexagonal à la
  génération vidéo de bout en bout — chaque story portée par un spec avec
  critères d'acceptation Given/When/Then, boundaries « Always/Never » et un
  log de triage de review (`_bmad-output/`)
- **~1 000 tests** (999 passés), dont des tests d'intégration contre une vraie
  Postgres, un test de pureté du core (`npm run test:arch`) et des épingles
  de contrat fournisseurs sur fixtures enregistrées
- **Chaque story a été relue** par des reviewers IA indépendants en contexte
  frais (triage des findings : patch / reject sourcé / deferred), puis committée
  avec sa spec versionnée
- **Les décisions d'architecture sont consignées** : spine d'architecture
  (AD-1…AD-10) et ADR (`docs/adr/`), p.ex. le choix backend stockage
  (Neon dev / Scaleway prod, swap en une ligne)

Le résultat : une architecture hexagonale disciplinée — le core ne connaît
aucun framework — et un historique git lisible où chaque commit raconte une
story.

## Le produit

Studio de génération IA : monolithe hexagonal (Next.js 16 + worker pg-boss)
sur un noyau TypeScript unique. UI, route handlers et worker appellent les
fonctions du core — jamais les adapters, la base ou les SDK fournisseurs
directement (lint + test d'architecture).

**Fonctionnalités :** génération d'images et de vidéos multi-fournisseurs
(OpenRouter, WaveSpeed) avec formulaires de paramètres dérivés du catalogue
synced ; suivi live des jobs (5 états, notifications) ; bibliothèque avec
visionneuse plein écran, téléchargements renommés, favoris, filtres et projets ;
suivi de dépenses par jour/fournisseur/modèle ; vault chiffré (XChaCha20-Poly1305)
pour les clés API — seul le worker déchiffre ; stockage privé des outputs
(presign HMAC, URLs court-TTL jamais persistées ni logguées).

## Layout (Structural Seed — ne pas dévier)

| Dossier | Rôle |
|---|---|
| `src/core/` | Logique métier pure, conventions partagées (`shared/micro-usd.ts`), logger unique (`observability/logger.ts`) |
| `src/ports/` | Interfaces dont le core a besoin (définies ici, implémentées dans `src/adapters/`) |
| `src/adapters/` | Implémentations concrètes (drizzle, Neon, Scaleway, SDK fournisseurs) |
| `src/app/` | Next.js App Router (sortie standalone) |
| `src/worker/` | Entrée du worker pg-boss — seul processus qui déchiffrera les clés |
| `drizzle/` | Migrations Drizzle |
| `fixtures/` | Réponses fournisseur enregistrées — jamais de vraies clés |

Conventions verrouillées : `MicroUsdInt` (marqué, entier micro-USD, formatage
USD français uniquement en bord d'UI) ; UUID v7 stockés en `text` ; tables
`snake_case` pluriel, champs TS `camelCase` ; `timestamptz` UTC / ISO 8601 en
bord d'API ; un seul logger (lint interdit `console.*` sous `src/`) ;
configuration 100 % par variables d'environnement (`.env.example`).

## Commandes

```sh
npm ci
npm run dev        # http://localhost:3000
npm run build      # build Next.js standalone + compilation du worker
npm run lint       # frontière hexagonale + no-console + règles Next
npm run typecheck
npm test           # vitest (tests unitaires + test:arch)
npm run test:arch  # test de la pureté de src/core
npm run db:generate # génère une migration drizzle-kit (schéma dans src/adapters/persistence/)
npm run db:push     # pousse le schéma vers DATABASE_URL (dev jetable uniquement)
```

Note dépendances : `.npmrc` fixe `legacy-peer-deps=true` — les plages
peer optionnelles de better-auth 1.6 (`vitest ^2‖^3‖^4`) entrent en conflit
avec la pile verrouillée (vitest 5) ; la décision validée garde vitest 5, donc
`npm ci` doit reproduire ce drapeau (rôle du `.npmrc` committé). Conséquence :
`vite` (pair de vitest 5, non installé par le mode legacy) et `pg` (driver
requis par `drizzle-orm/node-postgres`) sont des dépendances explicites.
`drizzle-orm` est sur `^0.45.2` — voir Spec Change Log de la story 1.2 (le
pairage 0.31.4/0.31.11 était déjà cassé, `db:generate` inutilisable).

## Développement local

Postgres **jetable** (docker ou branche Neon) — voir `deploy/README.md` :

```sh
docker run --rm -d --name nova-dev-pg -p 5432:5432 -e POSTGRES_PASSWORD=dev postgres:16
cp .env.example .env.local   # adapter DATABASE_URL
npm run dev
./start-worker.sh            # terminal 2 — worker pg-boss (génération, sync catalogue)
```

⚠️ Après un `git pull` qui touche `src/worker/`, **rebuilt le worker**
(`npm run build:worker`) avant de le relancer — un `dist-worker` périmé
tourne avec du vieux code (catalogue incomplet, syncs manquées).

Clés fournisseur de dev : comptes **sandbox** uniquement. Ne jamais committer
de vraies valeurs (le CI grep les chaînes en forme de clé, `fixtures/` inclus).

## Déploiement

Enveloppe UE versionnée dans `deploy/` : unités systemd (`nova-web` +
`nova-worker`, utilisateurs distincts, `LimitCORE=0`, `PrivateTmp=yes`,
EnvironmentFile root:root 0600), Neon Postgres UE (`sslmode=require`),
Scaleway Object Storage UE (bucket privé). Procédure : `deploy/README.md`.
