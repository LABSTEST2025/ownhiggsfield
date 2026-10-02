# Nova Studio — ownhiggsfield-pi

Studio de génération IA : monolithe hexagonal (Next.js 16 + worker pg-boss)
sur un noyau TypeScript unique. UI, route handlers et worker appellent les
fonctions du core — jamais les adapters, la base ou les SDK fournisseurs
directement (lint + test d'architecture).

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

## Développement local

Postgres **jetable** (docker ou branche Neon) — voir `deploy/README.md` :

```sh
docker run --rm -d --name nova-dev-pg -p 5432:5432 -e POSTGRES_PASSWORD=dev postgres:16
cp .env.example .env.local   # adapter DATABASE_URL
npm run dev
```

Clés fournisseur de dev : comptes **sandbox** uniquement. Ne jamais committer
de vraies valeurs (le CI grep les chaînes en forme de clé, `fixtures/` inclus).

## Déploiement

Enveloppe UE versionnée dans `deploy/` : unités systemd (`nova-web` +
`nova-worker`, utilisateurs distincts, `LimitCORE=0`, `PrivateTmp=yes`,
EnvironmentFile root:root 0600), Neon Postgres UE (`sslmode=require`),
Scaleway Object Storage UE (bucket privé). Procédure : `deploy/README.md`.
