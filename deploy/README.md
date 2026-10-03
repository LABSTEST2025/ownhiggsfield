# Deploy — Nova Studio sur VPS UE (AD-7)

Enveloppe de déploiement **versionnée mais jamais exécutée** depuis la Story 1.1 :
ces artefacts décrivent l'enveloppe ; le provisionnement réel est une opération
manuelle documentée ici, pas un script exécuté contre un VPS.

## Posture UE

- **Base de données** : Neon Postgres, région UE (`eu-central-1`), connexion avec
  `sslmode=require` — fournie via `DATABASE_URL` uniquement (jamais en dur).
- **Stockage** : Scaleway Object Storage, région UE (`fr-par`), bucket privé —
  endpoint/clé d'accès via variables d'environnement uniquement.
- **Secrets** : jamais de secret dans le dépôt, les logs, ou les images. Les
  gabarits `.env.template` contiennent des placeholders vides.

## Processus

Deux services systemd **sous deux utilisateurs distincts**, depuis
`/srv/nova/app` (sortie standalone de Next.js : `server.js`) :

| Service | Utilisateur | Entrée | Environnement |
|---|---|---|---|
| `nova-web.service` | `nova-web` | `node /srv/nova/app/server.js` | `/etc/nova/nova-web.env` |
| `nova-worker.service` | `nova-worker` | `node /srv/nova/app/dist-worker/worker/index.js` | `/etc/nova/nova-worker.env` |

`nova-worker.env` porte la clé maîtresse du coffre (Story 1.3, AD-3) —
**lisible par le worker uniquement** : elle n'apparaît jamais dans
`nova-web.env` ni dans l'environnement du processus web (le web ne chiffre ni
ne déchiffre jamais). Génération : `openssl rand -base64 32`. Sauvegarde
chiffrée hors-hôte obligatoire.

### Authentification (Story 1.2)

Le processus web porte les variables better-auth 1.6 (AD-8), documentées dans
`nova-web.env.template` et `.env.example` : `BETTER_AUTH_SECRET`,
`BETTER_AUTH_URL` (URL publique derrière le reverse proxy TLS),
`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` (OAuth Google, URI de redirection
`<BETTER_AUTH_URL>/api/auth/callback/google` à enregistrer dans la console
Google), et `NOVA_OPERATOR_EMAIL` (optionnel — durcit le compte unique en
épinglant l'identité opérateur). Les quatre premières sont lues via
`requireEnv` : un processus web démarré sans elles échoue bruyamment ;
`NOVA_OPERATOR_EMAIL` est lue via `optionalEnv` (sa valeur vide ou absente
laisse le bootstrap premier-arrivé-premier-servi). Le worker n'a besoin
d'aucune variable d'authentification dans cette story.

Le limiter intégré de better-auth est activé (fenêtre 60 s, 20 tentatives)
pour la surface publique (sign-up + sign-in mot de passe).

### Règle EnvironmentFile

`/etc/nova/nova-worker.env` est **root:root, mode 0600** : systemd (PID 1) le
lit en tant que root **avant** le drop de privilèges — le processus worker
reçoit les variables sans que l'utilisateur `nova-worker` puisse lire le
fichier. Vérification : `stat -c '%U:%G %a' /etc/nova/nova-worker.env` →
`root:root 600`.

### Hardening présent dans les deux unités

`LimitCORE=0` (pas de core dump — un core pourrait contenir du matériel de clé),
`PrivateTmp=yes`, `NoNewPrivileges=yes`, `ProtectHome=yes`, `ProtectSystem=full`.

## Étapes d'installation

0. **Prérequis** : Node.js **22** installé sur l'hôte (les unités exécutent
   `/usr/bin/node`) — vérifier : `/usr/bin/node --version` → v22.x. Installer
   via NodeSource, nvm (avec symlink vers `/usr/bin/node`), ou le paquet distro.
1. **Construire** (localement ou en CI, jamais sur le VPS) :
   `npm ci && npm run build` → livrer `.next/standalone/*`, `dist-worker/` et
   `node_modules` de la sortie standalone vers `/srv/nova/app` (rsync).
2. **Utilisateurs** :
   `useradd --system --home /srv/nova --shell /usr/sbin/nologin nova-web`
   `useradd --system --home /srv/nova --shell /usr/sbin/nologin nova-worker`
3. **Environnement** :
   `install -o root -g root -m 0600 nova-web.env.template /etc/nova/nova-web.env`
   (idem pour `nova-worker.env`), puis remplir les valeurs réelles sur l'hôte.
4. **Unités** :
   `install -o root -g root -m 0644 systemd/nova-*.service /etc/systemd/system/`
   puis `systemctl daemon-reload && systemctl enable --now nova-web nova-worker`.
5. **Smoke check** (avant tout exposé) :
   `systemctl status nova-web nova-worker` → both `active (running)` ;
   `journalctl -u nova-worker -n 20` → la ligne de démarrage du worker ;
   `curl -fsS http://127.0.0.1:3000/ | grep -o 'Nova Studio'` → la page de
   statut répond sous la Top bar.
6. **Reverse proxy TLS** devant `127.0.0.1:3000` (hors périmètre de cette story).

## Développement local

Postgres jetable (Neon branch ou docker), jamais le VPS ni la prod :

```sh
docker run --rm -d --name nova-dev-pg -p 5432:5432 \
  -e POSTGRES_PASSWORD=dev postgres:16
cp .env.example .env.local   # DATABASE_URL=postgres://postgres:dev@localhost:5432/postgres
npm run dev
```

Clés fournisseur de développement : comptes **sandbox** uniquement.
