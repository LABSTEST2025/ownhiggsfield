# Sprint 2 — Enseignements du premier cycle de tests (2026-10-04/05)

Consigne les faits vérifiés en live pendant le premier cycle de tests et le debug qui a suivi. Ces enseignements constituent des **contraintes d'implémentation** pour les stories du sprint 2 — ils doivent être cités dans les critères d'acceptation quand ils s'appliquent.

## Contrats API OpenRouter vérifiés en live

### POST /api/v1/images (sync, vérifié 2026-10-04)
- Le body de transport exige **`model` (string) et `prompt` (string) au niveau racine** — un body params-only échoue avec la Zod `path: ["model"], received undefined`.
- La génération est **synchrone** : elle se déroule pendant le POST (mesuré > 10 s avec un modèle image Gemini). Tout timeout réseau court (10 s) classifie un submit sain en `timeout`. Le budget retenu : 120 s (`IMAGE_SUBMIT_TIMEOUT_MS`), très sous l'expiry pg-boss du job de génération (40 min).
- Réponse : `data[].b64_json` (+ `media_type`), `usage.cost` en USD, `GET /api/v1/generation?id=` expose `is_byok`/`total_cost` pour la réconciliation.

### GET /api/v1/images/models (public, vérifié 2026-10-04)
- 57 modèles image ; endpoint **public** (fonctionne sans Authorization).
- `supported_parameters` **par modèle** : enums exacts (`aspect_ratio` jusqu'à 18 valeurs, `resolution` 512→4K selon le modèle), ranges (`n` min 1, max 1→10), `input_references` (0–14), `seed`.
- Distribution `n.max` : 1 (25 modèles), 6 (18), 10 (9), 4 (1) → **un seul schéma statique ne peut pas servir tous les modèles** (un `n>1` sur un modèle single-image → 400).
- Distribution des ratios : `1:1` présent sur 54/57 ; les ratios exotiques (9:19.5…) ne sont que sur quelques modèles.

### GET /api/v1/videos/models (existe — contre-info au 2026-10-03)
- Vérifié par le PO le 2026-10-05 : l'endpoint existe (Veo 3.1 au minimum) et expose par modèle : `supported_aspect_ratios`, `supported_durations` (ex. [5, 8]), `supported_resolutions`, `supported_frame_images` (`first_frame`/`last_frame`), `pricing_skus.generate`, `seed`, `allowed_passthrough_parameters`. ⚠️ Correction story 5.4 (voir la section tarifaire `pricing_skus` ci-dessous) : le SKU nommé `generate` de cette ligne n'existe sur AUCUN des 30 modèles — les SKU réels sont par famille.
- La story 2.1 (2026-10-03) avait conclu « aucun modèle vidéo » — conclusion obsolète.
- Re-vérifié le 2026-10-05 (check live story 5.3) : **30 modèles vidéo** listés ; Veo 3.1 Fast expose `supported_durations: [4, 6, 8]`, `supported_aspect_ratios: ["16:9", "9:16"]`, `supported_resolutions: ["720p", "1080p", "4K"]`, `supported_frame_images: ["first_frame", "last_frame"]`, `generate_audio: true`, `seed: true`.

### GET /api/v1/videos/models — contrat tarifaire `pricing_skus` (vérifié keyless 2026-10-05, story 5.4)
- Le SKU `pricing_skus.generate` cité au planning **n'existe sur AUCUN des 30 modèles vidéo** (relevé live keyless du 2026-10-05) — consommer cette clé garderait chaque modèle vidéo non tarifé pour toujours. Le vocabulaire réel est **par famille**, valeurs en **strings** :
  - `duration_seconds[_with_audio][_<res>]`-style : **USD par seconde** (ex. 0,10 $/s en 720p) — l'ordre live est audio-avant-résolution (`duration_seconds_with_audio_720p`) ;
  - `cents_per_second_output*` / `cents_per_video_output_second*` : **cents par seconde** ;
  - familles hors périmètre, **jamais matchées** : `video_tokens*`, `cents_per_megapixel_second*`, `reference_*`.
- La page de doc d'OpenRouter montre elle-même un autre exemple de vocabulaire (`per-video-second`) — ne pas s'y fier : seul le matcher FERMÉ ci-dessous est la référence implémentée (S2FR-3, `src/core/cost/estimate.ts`).
- Priorité du matcher fermé : `duration_seconds` > `text_to_video_duration_seconds` > `image_to_video_duration_seconds` > `cents_per_second_output` > `cents_per_video_output_second` ; suffixes `_<audio>_<res>` → `_<audio>` → `_<res>` → plain ; résolution matchée **case-insensitive** depuis le param `resolution` ; variante audio choisie via le booléen `generate_audio` de la surface. Base de durée : `params.duration` (garde entier positif, miroir de la coercition transport 5.3) — durée absente/non numérique → `unpriced`, jamais de prix fabriqué. Conversion monétaire : une seule passe par l'edge half-even existant (`microsFromUsd`).

### Téléchargement des sorties vidéo (`unsigned_urls`) — la clé est requise
- Les `unsigned_urls` d'OpenRouter sont des URLs de **content-endpoint** : la doc demande la clé API sur le téléchargement (contrairement aux sorties WaveSpeed, publiques). D'où le flag additif `requiresKeyAuth: true` posé par `pollVideo` seul, et le worker (`src/worker/handlers.ts` `downloadOutput`) qui attache `Authorization: Bearer <key>` UNIQUEMENT aux sorties marquées — les chemins WaveSpeed / `data:` restent byte-identiques (aucune clé vers un hôte étranger).

### POST /api/v1/videos (async, vérifié 2026-10-05)
- Le body de transport exige **`model` (string) et `prompt` (string) au niveau racine**, plus les paramètres de surface (`aspect_ratio` string, `duration` numérique). Body composé `{model, prompt, duration, aspect_ratio}` sur `google/veo-3.1-fast` → **202**. Le bug du code antérieur (body params-only) relevait de la même classe d'échec que `/images` (Zod `model undefined`).
- Réponse 202 : `{id, polling_url, status: "pending"}` — conforme au fixture `videos-submit-202.json` (aucune mise à jour du fixture nécessaire).
- Latence du submit mesurée : **~2,8 s** (POST → 202, Veo 3.1 Fast ; 30 modèles vidéo listés par `/videos/models` au 2026-10-05). Le submit est asynchrone, mais le budget dédié retenu est `VIDEO_SUBMIT_TIMEOUT_MS = 120 s` (marge ×40 pour les modèles vidéo plus lents/files d'attente provider, jamais un submit sain classé `timeout`), **strictement sous** l'expiry pg-boss du job de génération (2400 s).
- Types wire : `supported_durations` **numérique** (Veo 3.1 Fast : `[4, 6, 8]`) alors que le seam schéma stringifie les selects (5.2 `deferred`) → coercition `duration` "5" → 5 au compose transport (map fermée, `src/adapters/openrouter/adapter.ts`). `pricing_skus` est en strings (pré-estimateur : à convertir).
- `DELETE /api/v1/videos/{id}` juste après le check → **404**. ⚠️ Ambigu par contrat : 404 = « déjà parti » OU « annulation non supportée » — impossible de trancher (l'adateur traite les deux comme no-op best-effort). La vérité monétaire (« le check n'a rien laissé tourner de payant ») repose sur le solde de la clé (`limit_remaining`), non relu au moment du check — à confirmer sur la prochaine lecture de solde.

### GET /api/v1/key (vérifié par le PO, 2026-10-05)
- `data.limit_remaining` (number | null) donne le crédit restant **directement** — null = clé illimitée.
- Compteurs disponibles : `usage` (all time), `usage_daily/weekly/monthly`, `byok_usage*`, `is_free_tier`.
- L'implémentation actuelle calcule `limit − usage` et renvoie `null` quand `limit === null` → **une clé non plafonnée n'affiche aucun solde** (le bug constaté en test).

## Correttifs d'infrastructure déjà réalisés pendant le debug (à ne pas refaire)

| Correctif | Emplacement | Note |
|---|---|---|
| Body `/images` composé (model+prompt) | `src/adapters/openrouter/adapter.ts` `submitImage` | Vérifié live |
| `prompt` dans `GenerationRequest` + call site worker | `src/ports/provider.port.ts`, `src/worker/handlers.ts` | |
| Timeout submit image 120 s | `openRouterFetch(url, init, timeoutMs?)` | Défaut 10 s pour les autres appels |
| Paramètres renommés `aspect_ratio`/`n` (contrat OpenRouter) | `src/adapters/openrouter/parameters.ts`, `src/ports/catalog.port.ts` | L'estimateur lit `n` puis `output_count` (fallback WaveSpeed) |
| Stockage Neon Postgres (dev) | `src/adapters/storage/postgres.ts`, table `storage_objects` (migration 0007) | Clés compatibles Scaleway ; sélection backend dans `persistence/register.ts` |
| Presign HMAC core (mint + verify) | `src/core/storage/presign.ts` | URLs `/api/storage` auto-authentifiées, TTL bucketé demi-TTL (mint déterministe — anti-flicker), dérivé de `BETTER_AUTH_SECRET` |
| Route de streaming `/api/storage` | `src/app/api/storage/route.ts` | 403 invalide/expiré, 404 inconnu, `Cache-Control: private, max-age=150` |
| Port `StoragePort.get()` | `src/ports/storage.port.ts` | Les bytes proxifient via l'app (pas d'URL directe possible en backend Postgres) |
| Redirect téléchargement absolutisé | `src/app/api/generations/[id]/download/route.ts` | `new URL(download.url, request.url)` — supporte mint relatif (Postgres) et absolu (bucket) |

## Bugs UX constatés en test (à corriger dans le sprint 2)

1. **Ligne meta des cartes** (`META_CLASS` dans `generation-grid.tsx`) : 6 éléments flex sans wrap, tous `shrink-0` (montant `ml-auto`, select projet `max-w-36`, chip « Supprimer ») → débordement dès que la carte est étroite. Même problème dans la barre d'actions de l'overlay (« voir »).
2. **Solde de clé absent** : cause racine ci-dessus (`/key` → `limit_remaining`).
3. (Résolu en debug, à surveiller) : flicker des images sur le polling 3 s — corrigé par mint déterministe + cache navigateur ; toute nouvelle surface qui re-minte devra respecter la même propriété de stabilité.

## Résilience observée

- Crash worker constaté : `ERR_UNHANDLED_ERROR` pg-boss sur timeout de connexion (Neon) — l'instance PgBoss n'a pas de handler `error` global. Non bloquant ; candidat à une story de résilience ultérieure.

### Références image et frame images — contrat wire (story 5.5, probes live 2026-10-05)
- `POST /api/v1/images` avec une forme interne ERRONÉE (`{type:"image_url", image_url:"data:…"}` en string) → **400 ZodError `path: ["input_references"]`** : la clé est bien dans le vocabulaire de validation de l'endpoint et attend des **objets** `[{type, image_url: {url}}]`.
- La forme interne correcte `[{type:"image_url", image_url:{url:"data:image/png;base64,…"}}]` (payload factice « B ») → **passe la validation OpenRouter**, atteint le provider (`google/gemini-2.5-flash-image`) → erreur provider « Provided image is not valid ». La forme composée est donc **parseable de bout en bout** ; le provider valide les données d'image, pas la forme. Non-billable (réponse d'erreur, aucun cost).
- ⚠️ Conséquence de preuve : un payload d'image factice ne peut pas distinguer « rejet provider-données » de « acceptation de forme » — la preuve repose sur le **ZodError qui nomme la clé** (forme interne erronée → rejet nommé ; forme interne correcte → aucun rejet Zod du tout). Classification reconcile/retry inchangée (erreur provider, message français).
- ⚠️ **Les clés frame `/videos` ne sont PAS validées au submit** : `first_frame: "<string>"` + `last_frame: "<string>"` (type erroné) → **202 pending sans rejet Zod** — les deux générations ont tourné jusqu'à `completed` (prompt seul, clés ignorées) → **0,48 $ chacune, 0,96 $ facturés** sur la clé dev. L'hypothèse « probe non-billable » était FAUSSE pour le côté vidéo.
- Learning : la forme wire des frame keys ne peut pas être prouvée par un rejet de type malformé (l'endpoint est tolérant) ; le contrat repose sur le vocabulaire images ci-dessus + les valeurs documentées `supported_frame_images`. **Toute future probe visant une preuve sans facturation doit d'abord déclencher un rejet submit-time** (ex. une valeur `aspect_ratio` hors surface) avant consommation. Conséquence implémentation : l'adateur ne doit composer que des objets `{type:"image_url", image_url:{url}}` valides depuis des bytes validés — aucune probe ne rattrapera une erreur de forme sur ce chemin.
