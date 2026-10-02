---
stepsCompleted:
  - step-01-validate-prerequisites
  - step-02-design-epics
  - step-03-create-stories
  - step-04-final-validation
inputDocuments:
  - _bmad-output/planning-artifacts/prds/prd-ownhiggsfield-pi-2026-10-01/prd.md
  - _bmad-output/planning-artifacts/prds/prd-ownhiggsfield-pi-2026-10-01/addendum.md
  - _bmad-output/planning-artifacts/architecture/architecture-ownhiggsfield-pi-2026-10-01/ARCHITECTURE-SPINE.md
  - _bmad-output/planning-artifacts/ux-designs/ux-ownhiggsfield-pi-2026-10-01/DESIGN.md
  - _bmad-output/planning-artifacts/ux-designs/ux-ownhiggsfield-pi-2026-10-01/EXPERIENCE.md
---

# Nova Studio - Epic Breakdown

## Overview

This document provides the complete epic and story breakdown for Nova Studio, decomposing the requirements from the PRD (with addendum), the UX design contract (DESIGN.md + EXPERIENCE.md), and the Architecture requirements into implementable stories. v1 scope is solo-first: one operator, P0 features, WaveSpeedAI + OpenRouter connectors, cost-before/cost-after on every generation.

## Requirements Inventory

### Functional Requirements

- FR-1 (P0): Add, test, rename, and delete API keys; multiple keys per provider.
- FR-2 (P0): Keys are encrypted at rest and never re-displayed in clear (last 4 characters only).
- FR-3 (P0): Show key balance and spend limit when the provider exposes it.
- FR-4 (P0): WaveSpeedAI connector — image generation (video re-homed to OpenRouter per AD-2; audio was already P1 via FR-15).
- FR-5 (P0): OpenRouter connector (image models; LLM prompt improvement).
- FR-6 (P0): Model catalog synced from each provider's API; parameter forms generated from the provider's schema.
- FR-7 (P0): Image generation (text→image, image→image) and video (text→video, image→video); video served by the OpenRouter connector (AD-2).
- FR-8 (P0): Pre-launch cost estimate, recalculated on every parameter change.
- FR-9 (P0): Real cost fetched after generation and stored with the result; marked "estimated" when the provider doesn't return it.
- FR-10 (P0): Spend dashboard by day, model, and provider.
- FR-11 (P1): Daily/monthly spend caps with pre-overspend alerts.
- FR-12 (P1): Same prompt across 2–4 models, results and costs side by side.
- FR-13 (P0): Gallery — filters, download, re-run with same parameters, projects (a project is a named folder grouping generations; one-level, no hierarchy, no sharing in v1).
- FR-13a (P0): Failure surfacing — provider errors translated into plain language (insufficient balance, revoked key, content refused) and a billed-or-not flag on every failed job.
- FR-13b (P1): Completion/failure notification when a job finishes (in-app; push or email at opening).
- FR-13c (P1): CSV export and per-project spend view (opening-prep candidates).
- FR-14 (P0): Single-user account (email or Google sign-in); no billing. Multi-account support arrives with the public opening.
- FR-15 (P1): Audio, upscale, lip-sync, and variant batches — on demand (video-first workflow).

Explicitly cut from v1: preset library, Stripe subscription billing, team spaces and per-member caps (F18), back-office admin (reduced to logs/metrics), fal.ai and Replicate connectors (opening phase), credits resale, mobile native apps.

### NonFunctional Requirements

- NFR-key-security (P0): A user's API key is money — protected like a card number. Envelope encryption; decryption only inside the worker, at call time; the key never appears in logs, browser, or errors; deleted immediately on request; every access logged; the interface recommends a dedicated capped key when the provider allows it.
- NFR-cost-accuracy (P0): Real cost read from the provider's API when exposed; otherwise catalog price × parameters, marked "estimated". Prices and catalog synced daily.
- NFR-moderation (P0, lightened): Provider-side moderation plus a refusal-translation layer; block illegal content (CSAM, non-consensual deepfakes). Full public-launch compliance machinery deferred to the opening phase.
- NFR-data (P0): EU hosting kept as a free rider of EU provider defaults (Scaleway/OVH storage); AI Act "AI-generated" labeling deferred to the public opening.
- NFR-performance (P0): Interface < 200 ms (p95) outside generation; cost estimate < 500 ms; 10 concurrent jobs for solo use.

### Additional Requirements

Architecture spine decisions (ARCHITECTURE-SPINE.md) that shape epics and stories:

- AD-1 — Hexagonal monolith: one Next.js app + one worker process over a single TypeScript `src/core`; UI, route handlers, and worker call core functions only — never adapters, the database, or provider SDKs directly. No starter template; the spine's Structural Seed defines the project layout (`core/`, `ports/`, `adapters/`, `app/`, `worker/`, `drizzle/`, `fixtures/`).
- AD-2 — One ProviderPort contract (v1) with pinned DTOs (`GenerationRequest`, closed `ProviderStatus` vocabulary, `ProviderOutputs`, `BalanceReport`, `BillingRecord`); methods `submit/poll/cancel/getBalance/getBillingRecords`; estimation is NOT on the port. Type-level contract tests assert every adapter `satisfies ProviderPort`; fixtures synthetic/sanitized, never recorded from a live account. Adapters convert provider floats to branded `MicroUsdInt` exactly once (round half-even, raw retained).
- AD-3 — Key vault: AEAD envelope encryption (XChaCha20-Poly1305, `@noble/ciphers`), per-key data key wrapped by an env master key (KMS deferred to opening); plaintext exists only in the worker at provider-call time; everything needing plaintext goes through a pg-boss job carrying `keyId` (including connect-time key test and balance fetch); web process never decrypts; every decrypt logged (no key material); key deletes cancel in-flight jobs then remove row + wrapped key; API returns only `last4`; one logger wrapper (lint forbids raw `console.*` in `src/`), redaction before persistence; adapters never propagate raw provider response bodies.
- AD-4 — Server owns every generation: pg-boss job + `generations` row inserted in the same Postgres transaction (native Drizzle adapter, exactly-once); worker polls provider, streams status into the row, uploads outputs before marking `completed`; UI reads status from the row (poll endpoint), never from provider APIs; closed status machine `queued → running → completed | failed | cancelled` with `billed` flag on every terminal state; crash recovery sweeps stuck-`running` rows to `failed` with `cost_source: estimated` and a `stale` flag.
- AD-5 — Cost lives on the generation row; spend is derived, never a ledger: one estimator `core/cost.estimate()` over the synced catalog is the sole writer of `estimated_cost`, recalculated on every parameter change and frozen at enqueue; terminal rows carry `real_cost` + `cost_source ∈ {provider, estimated}`; spend dashboard/CSV/per-project views are queries over these rows.
- AD-6 — Real-cost reconciliation per provider capability: OpenRouter `usage.cost` stored as `provider` (verify BYOK semantics with a fixture; capture `is_byok`), reconcile via billing records if needed; WaveSpeedAI reconciles against `POST /api/v3/billings/search` on both terminal states; `billed` flag set only by (i) response usage or (ii) reconciliation, never by adapter classification; balance display via `getBalance()` (WaveSpeedAI `/api/v3/balance` verified).
- AD-7 — Deployment envelope: one EU VPS running Next.js (standalone) + pg-boss worker under systemd, always on; web and worker as separate systemd users; master-key EnvironmentFile root-owned mode 0600 readable only by the worker user; `LimitCORE=0`, `PrivateTmp=yes`; one encrypted off-host master-key backup; Neon Postgres EU (`sslmode=require`) + Scaleway Object Storage EU; local dev uses a disposable Postgres with sandbox provider keys; Neon point-in-time restore + object versioning.
- AD-8 — Single-user auth via better-auth 1.6; every key/job/spend mutation is a server action or route handler; no secret, vault key, or decrypted key ever reaches client code; `/keys` API returns only id/label/provider/last4/balance; all tables carry `user_id` from day one.
- AD-9 — Durable output keys; signed URLs are ephemeral: `generations.outputs jsonb [{ key, contentType, bytes }]` (Scaleway object keys only); worker records keys before marking `completed`; signed GET-only URLs, short TTL, minted per-request server-side, never persisted, never logged; private bucket, no public ACLs.
- AD-10 — One authority per derived value: balance never persisted (one read path via worker); parameter validation authority = the adapter's exported parameter schema (form builder and pre-enqueue validation consume it); day bucketing uses one named timezone constant in `core/spend` (default UTC).
- Conventions — DB tables `snake_case` plural; TS `camelCase`; UUID v7 as `text`; branded `MicroUsdInt` at every money boundary (format to USD at UI edges only); `timestamptz` UTC / ISO 8601 at API edges; one normalized `ProviderError { code, providerMessage, plainMessage, providerClaimsBilled, retryable }`; contract-test fixtures sanitized; CI greps the repo for key-shaped strings.
- Daily catalog sync (FR-6) via pg-boss cron writing `providers` + `provider_models`.
- Assumptions to verify with fixtures before/during build: OpenRouter BYOK `usage.cost` semantics; WaveSpeedAI `/result` schema (no cost field); VPS EU region confirmation.
- Deferred (no architectural impact in v1): KMS master key (re-wrap script at opening), fal.ai/Replicate connectors, spend caps, multi-model compare, notifications push/email, CSV export, Stripe, multi-account, moderation machinery, AI Act labeling, per-provider error metrics.

### UX Design Requirements

From the locked DESIGN.md (visual identity) and EXPERIENCE.md (behavior) spines:

- UX-DR1: Design token foundation — implement the locked color palette as design tokens: app `#0B0B0D`, surface `#131316`, raised `#1B1B20`, border `#26262C` (the only separator — no drop shadows, no gradients, no tinted backgrounds), border-interactive `#6B6B74` (hover `#A0A0A8`), text primary/secondary/tertiary, single accent `#D1FE17` (text on accent always `#0B0B0D`), status colors running `#58C4DD` / success `#3DDC97` / warning `#F5B54A` / error `#F16A6A` always paired with icon + label.
- UX-DR2: Typography — Geist or Inter weights 400/500/600 only; mono (Geist Mono or JetBrains Mono) for every number (balance, cost, seed, duration, resolution, limits); type scale 12/13/14/16/20/28, body 13–14.
- UX-DR3: Layout and spacing — 4 px base with steps 8/12/16/24/32/48; content column max-width 1200 px centered, 24 px side padding; every surface a full-height page under the Top bar; native-ratio media capped (440 px in Créer's 2-column grid, 360 px in Bibliothèque's 3-column grid, 14 px gutters) and centered in its cell — never cropped to a uniform cell; radii 8 px controls/media, 12 px cards/panels; flat elevation (surface level + 1 px borders only).
- UX-DR4: Top bar — app-background bar, 1 px bottom border; brand "NO**VA**" 14/600 with "VA" in accent; 13 px nav with active destination as surface-raised pill (radius 8); three destinations: Créer · Bibliothèque · Dépenses (Track is NOT a destination).
- UX-DR5: Balance pill — always visible in the Top bar on every surface; live provider balance in mono 12 px on surface with 1 px border and 7 px success dot; opens the Key panel; shows « — » with tooltip « Solde non exposé par ce fournisseur » when the provider exposes no balance; low balance signaled with status-warning + icon/label; balance read live via worker path, never persisted.
- UX-DR6: Job strip — horizontal strip at the top of Créer's content area; one compact row per queued/running job (10 px spinner ring + « En cours · 42 s » / « File d'attente » label + type·model secondary + mono cost right-aligned + tertiary « Annuler »); overflow counter row « +N en file d'attente »; clicking a row scrolls to and briefly highlights the card; the strip is a status echo only (all actions live on cards) and is NOT a live region.
- UX-DR7: Generation card — five states (file d'attente · en cours · terminé · échoué · annulé) each rendered as icon + French label, never color or shimmer only (shimmer area aria-hidden); primary label = prompt excerpt (~80 first chars) + model + format; native ratio preserved; meta row with model, ratio/duration, cost in mono primary, favorite ★; hover/focus-within action row (dark scrim strip with raised chips: Télécharger · Variation · Utiliser comme référence · Voir) — real buttons in permanent tab order, visible on focus-within (never hover-only); failed/cancelled card persists in place with readable plain-French cause, accent Relancer button (same parameters, one click), and billed flag (« non débité » / « remboursé ») in mono tertiary.
- UX-DR8: Prompt bar — anchored as Créer's last element (inner column 1200 px), multi-line prompt with accent text cursor; four typed reference slots **Départ · Fin · Personnage · Style** accepting drag-drop AND paste AND an « Ajouter » file-picker button (keyboard path); per-model reference limit counter in mono tertiary (« 1 / 4 références »); a model change making a reference incompatible grays the slot with an explanation — never silently removed; Generate button part of the bar.
- UX-DR9: Parameter chips — one row of chips (Model · ratio · duration · output count) above/attached to the Prompt bar; forms generated from the provider parameter schema (adapter schema is the single validation authority — AD-10); every chip change recalculates the live cost estimate (< 500 ms); invalid chips flagged before launch, never at the provider's expense.
- UX-DR10: Fullscreen viewer — scrim over the dimmed grid; media ~⅔ left (video with native-style controls: play/pause, mute, mono duration, progress — nothing autoplays in v1); record panel fixed 380 px: full prompt, model, seed (mono), parameters, reference thumbnails labeled by slot type, cost block (« Coût estimé » / « Coût réel » + « estimé » chip when no returned figure); outline actions Réutiliser les paramètres · Variation · Télécharger · Utiliser comme référence; every result conserves prompt, model, seed, parameters and references (reproducibility is a decision).
- UX-DR11: Fullscreen viewer focus management — opening moves focus to the media/actions container; focus trapped while open; Escape closes and returns focus to the originating card (with « Échap pour fermer » tertiary hint); panel order media → actions → parameters; v1 keyboard minimum: Escape + Tab-reachable actions.
- UX-DR12: Toasts — bottom-right, raised surface, 1 px border, radius 12, 13 px; destructive confirmations carry an Annuler accent text-button (cancelable delete within a grace window); used for job completion/failure, deletion, key test results, copy/save confirmations; container `aria-live="polite"` with `role="status"` for completions/confirmations and `role="alert"` for failures; entrance animation disabled under reduced motion.
- UX-DR13: Empty states — first launch = Empty state with a sample prompt (operator can launch a real generation immediately) with the Connect / Clés step proposed first (no key → no generation); « Bibliothèque vide » + CTA to Créer; « Aucune génération pour l'instant » + CTA on Dépenses; centered, 16 px secondary title + 13 px tertiary line + outline CTA using the Generate-button shape minus the fill.
- UX-DR14: Key panel (Connect / Clés) — guided link opens the provider's key-creation page; operator pastes the key into a paste field; immediate test with a test-in-progress state, result lands as a toast (key errors visually distinct from job failures); key list rows show provider, user label, last-4 characters only (never re-displayed), live balance where exposed or « — » + tooltip; inline rename; delete with confirmation; low-balance warning treatment (status-warning + icon/label); the interface recommends a dedicated capped key when the provider allows it.
- UX-DR15: Generate button economics — live cost estimate lives inside the button, updated on every chip change (e.g. « Générer · 0,019 $ » in mono); insufficient balance → button disabled showing the shortfall (« il manque 4 $ »); currency normalized to $, French formatting (comma decimal, non-breaking space before $, e.g. « 0,057 $ »), never "≈", never a credits unit; low-balance warning near the button (icon + label, status-warning) without blocking launch while balance covers the job.
- UX-DR16: Voice and tone — plain, direct, zero-marketing French microcopy; numbers exact and always real in mono with exact figures; failure causes translated to plain French, never raw provider JSON (register examples: « Le prompt a été refusé par le fournisseur (politique de contenu). », « Solde de la clé insuffisant chez le fournisseur. », « La clé a été révoquée. », « Le fournisseur n'a pas répondu à temps (timeout). », « Paramètre invalide : le ratio 21:9 n'est pas accepté par ce modèle. »); billed state explicit on every failed or cancelled job — silence about money is a bug.
- UX-DR17: Accessibility floor — (1) keyboard reachability of every action (no action hover-only); (2) visible focus: 2 px accent ring with 2 px offset on every interactive element, inset variant where the outer ring would be clipped by rounded media corners, native outlines never removed without substitution; (3) contrast ≥ 4.5:1 body text, ≥ 3:1 large text and UI state boundaries; (4) status never color-only (icon + label always); (5) `prefers-reduced-motion` honored everywhere — disables shimmer, hover/video previews, toast entrance; keeps state flips, focus rings, disabled-state changes; (6) `aria-live` on job-completion toasts; card alt = prompt excerpt + model + format with a visually-hidden « image générée par IA » / « vidéo générée par IA » disclosure; viewer alt = full prompt; reference-slot thumbnails labeled by slot type; decorative states excluded from the accessibility tree.
- UX-DR18: Tab order in Créer — nav → Balance pill → Job strip (reading order) → parameter chips (model → ratio → duration → output count) → reference slots (Départ → Fin → Personnage → Style) → prompt textarea → Generate; live job-status changes never move focus.
- UX-DR19: Jobs survive tab close — state lives server-side (AD-4); reopening the tab restores the exact grid, running jobs included; on page-load restore, running states render statically without announcement; video completion triggers a specific in-app notification (FR-13b in-app portion); cancel on queued/running jobs with a clear refund rule (« remboursé » if not billed; the row's `billed` flag is the sole truth).
- UX-DR20: Bibliothèque semantics and organization — grid is a semantic list (`role="list"`) of focusable card articles; filters image/vidéo/modèle, prompt search, favorites, one-level projects (named folders); delete is cancelable (toast with Annuler within a grace window); downloaded filenames are meaningful, not opaque hashes; filter/search no-match shows « Aucun résultat » + restated active filters + « Réinitialiser » action.
- UX-DR21: Dépenses dashboard — table-first: day-bucket rows (date, generation count, image/vidéo split, cost in mono) with per-provider and per-model breakdowns as neutral 6 px bars (surface-raised fill on app track — accent never decorates data, it marks selection only via a 2 px accent left bar); totals match gallery records exactly (AD-5); day buckets labeled from the single TZ constant (AD-10); spend-to-date shown, never a derived "remaining".
- UX-DR22: Loading / offline — every surface renders static skeleton blocks (surface-colored, no shimmer — shimmer stays exclusive to running jobs) while loading; offline: stale data stays browsable with a plain-French banner « Connexion interrompue — affichage hors ligne », launch/mutation actions disabled with explanation, silent reconnect.
- UX-DR23: Platform behavior — desktop web only (no mobile fallback specified in v1); native dark only (no light/dark switch); `html lang="fr"` with French-locale number rendering left to the document language (numbers never duplicated/reformatted in aria-labels), inline `lang="en"` on English technical terms where mispronunciation would occur; transitions 150–200 ms; product UI copy in French.

Open items carried (not requirements, flagged for stories/spec refinement): model-change keep/reset behavior (OPEN QUESTION — incompatible references must be grayed with explanation meanwhile); deferred NOTE FOR UX items: video hover preview + poster, side-by-side comparison, keyboard shortcuts (Cmd+Entrée, arrows), full key/quota error visual treatment, first-launch sample-prompt content.

### FR Coverage Map

| FR | Epic | Description |
| --- | --- | --- |
| FR-1, FR-2, FR-3 | Epic 1 | Clés : ajout/test/chiffrement/last4, solde + limite |
| FR-14 | Epic 1 | Compte unique (email/Google), pas de facturation |
| FR-4, FR-5 | Epic 2 | Connecteurs WaveSpeedAI (image) + OpenRouter (image, vidéo, prompt LLM) |
| FR-6 | Epic 2 | Catalogue synchronisé + formulaires générés du schéma |
| FR-7 | Epic 2 | Génération image (t2i, i2i) + vidéo (t2v, i2v) |
| FR-8, FR-9 | Epic 2 | Estimation live + coût réel réconcilié, flag « estimé » |
| FR-13a | Epic 2 | Échecs en langage clair + flag débité/non débité |
| FR-13b (portion in-app) | Epic 2 | Notification de complétion/échec in-app |
| FR-13 | Epic 3 | Galerie : filtres, téléchargement, re-run, projets |
| FR-10 | Epic 4 | Dashboard dépenses jour/modèle/fournisseur |
| FR-11, FR-12, FR-13b (push/email), FR-13c, FR-15 | Reporté (opening prep) | Plafonds, multi-modèles, notifications push, CSV + dépense par projet, audio/upscale/lip-sync/batches |

## Epic List

### Epic 1: Onboarding & Connexion sécurisée des clés
L'opérateur se connecte à Nova Studio déployé (compte unique email/Google), ajoute et teste immédiatement ses clés WaveSpeedAI/OpenRouter (chiffrées, jamais ré-affichées — last4 uniquement), et voit le solde live dans la balance pill toujours visible. Inclut la fondation : scaffold du Structural Seed hexagonal (core/ports/adapters — pas de starter template), tokens de design verrouillés, Top bar, enveloppe de déploiement VPS EU + systemd + Neon/Scaleway.
**FRs covered:** FR-14, FR-1, FR-2, FR-3 · **NFR:** key-security, data (EU) · **UX-DR:** 1–5, 13, 14, 23

### Epic 2: Créer & Lancer avec coût live
L'opérateur crée des générations image et vidéo depuis la surface Créer — prompt, 4 slots de références typés, paramètres générés du schéma fournisseur, estimation de coût live dans le bouton Générer (< 500 ms) — lance des jobs possédés par le serveur qui survivent à la fermeture d'onglet (10 simultanés), les suit en live (job strip), et lit les échecs en français clair avec le flag débité/non débité + Relancer.
**FRs covered:** FR-4, FR-5, FR-6, FR-7, FR-8, FR-9, FR-13a, FR-13b (portion in-app) · **NFR:** cost-accuracy, performance, modération allégée · **UX-DR:** 6–9, 11, 15–19

### Epic 3: Bibliothèque — chaque artefact avec son dossier complet
Chaque génération (terminée, échouée, annulée) collecte dans la Bibliothèque avec son dossier complet (coût réel facturé, durée, paramètres, seed). L'opérateur télécharge (noms de fichiers exploitables), relance avec les mêmes paramètres, réutilise comme référence, organise en projets (un niveau) et favoris, filtre et cherche par prompt, supprime de façon annulable — avec la visionneuse plein écran pour le dossier complet et la reproductibilité.
**FRs covered:** FR-13 · **UX-DR:** 7 (contexte galerie), 10–12, 20

### Epic 4: Tableau de bord Dépenses
L'opérateur passe en revue sa dépense par jour, modèle et fournisseur sur un tableau-first dont les totaux correspondent exactement aux records de la galerie — il sait précisément ce qu'a coûté un clip TikTok.
**FRs covered:** FR-10 · **UX-DR:** 21 (complété par 17/22 transverses)

## Epic 1: Onboarding & Connexion sécurisée des clés

L'opérateur se connecte à Nova Studio déployé (compte unique email/Google), ajoute et teste immédiatement ses clés WaveSpeedAI/OpenRouter (chiffrées, jamais ré-affichées — last4 uniquement), et voit le solde live dans la balance pill toujours visible. Inclut la fondation : scaffold du Structural Seed hexagonal, tokens de design verrouillés, Top bar, enveloppe de déploiement VPS EU + systemd + Neon/Scaleway.

**FRs covered:** FR-14, FR-1, FR-2, FR-3 · **NFR:** key-security, data (EU) · **UX-DR:** 1–5, 13, 14, 23 · **Architecture:** AD-1, AD-3, AD-7, AD-8

### Story 1.1: Scaffold hexagonal & déploiement EU

As an operator,
I want Nova Studio deployed and reachable on my EU VPS with the design system in place,
So that I can use it daily from any browser as the foundation for every feature.

**Acceptance Criteria:**

**Given** the repository is initialized
**When** the project is scaffolded
**Then** the layout matches the Architecture Structural Seed exactly (`src/core/`, `src/ports/`, `src/adapters/`, `src/app/`, `src/worker/`, `drizzle/`, `fixtures/`) on the adopted stack (TypeScript 5.x, Node 22, Next.js 16 standalone, React 19, Tailwind 4, shadcn/ui, Drizzle 0.31, Zod)
**And** core code imports adapters, the database, or provider SDKs only through ports (hexagonal boundary enforced by lint/architecture test)
**And** all logging goes through one logger wrapper; lint forbids raw `console.*` in `src/`
**And** shared conventions are in place: branded `MicroUsdInt` type, UUID v7 as `text`, snake_case plural tables, `timestamptz` UTC, CI greps the repo for key-shaped strings

**Given** the deployment envelope (AD-7)
**When** the app is deployed
**Then** Next.js and the pg-boss worker run as two processes under systemd with separate users
**And** the master-key EnvironmentFile is root-owned mode 0600 readable only by the worker user, `LimitCORE=0`, `PrivateTmp=yes`
**And** the database is Neon Postgres EU (`sslmode=require`) and storage is Scaleway Object Storage EU (private bucket)
**And** local dev runs against a disposable Postgres (docker or Neon branch) with sandbox provider keys

**Given** the locked design tokens (UX-DR1–3, 23)
**When** any page renders
**Then** the app is native dark (#0B0B0D base) with the locked palette, Geist/Inter + mono for every number, 1200 px content column, 8/12 px radii, no shadows or gradients, 150–200 ms transitions, `html lang="fr"`, `prefers-reduced-motion` honored

**Given** the VPS is reachable
**When** the operator opens the URL
**Then** a landing/status page renders under the Top bar shell (UX-DR4: brand, nav Créer · Bibliothèque · Dépenses) in under 200 ms p95 outside generation

### Story 1.2: Connexion opérateur (compte unique)

As an operator,
I want to sign in with my email or Google account,
So that my keys, jobs, and money are behind authentication.

**Acceptance Criteria:**

**Given** better-auth 1.6 is configured (AD-8)
**When** the operator signs in with email or Google
**Then** a session is established and the operator lands on the app shell
**And** exactly one operator account exists in v1 (single-user account, FR-14; no billing, no registration of other users)
**And** every table carries `user_id` from day one (schema-compatible multi-account extension)

**Given** an unauthenticated request
**When** any key/job/spend mutation or sensitive page is accessed
**Then** access is denied and redirected to sign-in
**And** every key/job/spend mutation is a server action or route handler — no provider secret, vault key, or decrypted key reaches client code

**Given** a first sign-in with no key connected
**When** the operator lands
**Then** the Connect / Clés surface is proposed first (see Story 1.5)

### Story 1.3: Ajout et test immédiat d'une clé API

As an operator,
I want to add an API key guided to the provider's key-creation page and have it tested immediately,
So that I know the key works before generating anything (FR-1, journey step 1 in under 2 minutes).

**Acceptance Criteria:**

**Given** the Key panel (UX-DR14)
**When** the operator adds a key for a provider
**Then** a guided link opens that provider's key-creation page, the key is pasted into a paste field, and a test-in-progress state runs on add
**And** the test result lands as a toast — success or failure — with key errors visually distinct from job failures
**And** the interface recommends a dedicated capped key when the provider allows it
**And** multiple keys per provider are supported, each with a user label (rename inline) and delete with confirmation

**Given** a submitted key (AD-3)
**When** it is stored
**Then** it is stored as AEAD ciphertext (XChaCha20-Poly1305 via `@noble/ciphers`) with a per-key data key wrapped by the master key
**And** plaintext exists only in the worker at provider-call time — the connect-time test runs as a pg-boss job carrying `keyId`, never key material; the web process never decrypts
**And** every decrypt is logged (who/what/when, no key material); job payloads never contain key material

**Given** a stored key
**When** the key list renders or the API is queried
**Then** only provider, user label, and last-4 characters are shown — the key is never re-displayed in clear and `/keys` API responses never include wrapped-key ciphertext (FR-2)

**Given** a key deletion
**When** confirmed by the operator
**Then** in-flight jobs using the key are cancelled, then the row and wrapped key are removed immediately

**Given** a provider response during the key test
**When** the provider returns an error
**Then** adapters classify it and never propagate raw provider response bodies into user-visible messages

### Story 1.4: Solde live dans la balance pill

As an operator,
I want to see my live provider balance in the top bar,
So that I always know how much I can spend before launching (FR-3).

**Acceptance Criteria:**

**Given** a connected key whose provider exposes a balance (WaveSpeedAI `/api/v3/balance` verified; OpenRouter key endpoint)
**When** the balance pill renders in the Top bar
**Then** it shows the live provider balance in mono 12 px on surface with 1 px border and 7 px success dot, French-formatted dollars (e.g. « 12,40 $ »)
**And** balance is fetched via `getBalance()` executed by the worker (AD-3) and never persisted (AD-10 — one read path)

**Given** a provider that exposes no balance
**When** the pill renders
**Then** it shows « — » with tooltip « Solde non exposé par ce fournisseur »

**Given** a balance below the low-balance threshold
**When** the pill renders
**Then** it signals the warning with status-warning color + icon + label (never color-only)

**Given** any surface (Créer, Bibliothèque, Dépenses, Clés)
**When** the operator navigates
**Then** the Balance pill stays visible in the Top bar and opens the Key panel on click

### Story 1.5: Empty state de premier lancement

As a first-time operator,
I want a guided first launch that proposes connecting a key first,
So that I can start generating without friction or dead ends (UX-DR13).

**Acceptance Criteria:**

**Given** no key is connected
**When** the operator opens Créer
**Then** an empty state is shown proposing the Connect / Clés step first (no key → no generation, journey step 1 prerequisite)

**Given** the empty state
**When** it renders
**Then** it is centered in the content column: 16 px secondary title, 13 px tertiary line, outline CTA using the Generate-button shape minus the fill (1 px border-interactive)

**Given** the empty state is defined for other surfaces
**When** Bibliothèque or Dépenses has no content
**Then** « Bibliothèque vide » + CTA to Créer, and « Aucune génération pour l'instant » + CTA to Créer, render respectively

## Epic 2: Créer & Lancer avec coût live

L'opérateur crée des générations image et vidéo depuis la surface Créer — prompt, 4 slots de références typés, paramètres générés du schéma fournisseur, estimation de coût live dans le bouton Générer (< 500 ms) — lance des jobs possédés par le serveur qui survivent à la fermeture d'onglet (10 simultanés), les suit en live (job strip), et lit les échecs en français clair avec le flag débité/non débité + Relancer.

**FRs covered:** FR-4, FR-5, FR-6, FR-7, FR-8, FR-9, FR-13a, FR-13b (portion in-app) · **NFR:** cost-accuracy, performance, modération allégée · **UX-DR:** 6–9, 11, 15–19 · **Architecture:** AD-2, AD-4, AD-5, AD-6, AD-9, AD-10

### Story 2.1: Connecteurs & contrat ProviderPort

As an operator,
I want WaveSpeedAI and OpenRouter connected behind one versioned contract,
So that generations, balances, and billing work identically across providers (FR-4, FR-5).

**Acceptance Criteria:**

**Given** the ProviderPort v1 contract (AD-2)
**When** the connectors are implemented
**Then** `ports/provider.port.ts` pins the DTOs: `GenerationRequest` (neutral param container + `providerModelId`), closed `ProviderStatus` vocabulary, `ProviderOutputs`, `BalanceReport`, `BillingRecord`
**And** the port exposes `submit(GenerationRequest) → providerTaskId`, `poll(taskId) → ProviderStatus + ProviderOutputs`, `cancel(taskId)`, `getBalance() → MicroUsdInt | null`, `getBillingRecords(range) → BillingRecord[]` — estimation is NOT on the port
**And** a type-level contract test asserts every adapter `satisfies ProviderPort` with identical DTO instantiations

**Given** the WaveSpeedAI adapter
**When** it converts provider data
**Then** it serves image generation at P0 (video re-homed to OpenRouter per AD-2) and converts provider floats to branded `MicroUsdInt` exactly once (round half-even, raw provider value retained alongside)

**Given** the OpenRouter adapter
**When** it converts provider data
**Then** it serves image models and video (video-generation API) plus the LLM prompt-improvement path (`core/llm` via `LlmPort`, chat completions server-side)
**And** `usage.cost` capture records `is_byok` on the row and verifies BYOK semantics with a fixture before relying on it (AD-6 assumption)

**Given** contract-test fixtures
**When** tests run
**Then** fixtures are synthetic or sanitized — never recorded from a live account — and CI greps the repo (including `fixtures/`) for key-shaped strings

### Story 2.2: Catalogue synchronisé & formulaires de paramètres

As an operator,
I want the model catalog synced from each provider and parameter forms generated from the provider schema,
So that I configure models through real controls, never parameter JSON (FR-6).

**Acceptance Criteria:**

**Given** the daily catalog sync
**When** the pg-boss cron job runs
**Then** `providers` and `provider_models` are written from each provider's API, including prices consumed by the estimator (NFR-cost-accuracy: prices and catalog synced daily)

**Given** a selected model
**When** the parameter chips render (UX-DR9)
**Then** one row of chips shows Model · ratio · duration · output count, generated from the provider parameter schema
**And** the adapter's exported parameter schema is the single validation authority (AD-10), consumed by both the form builder and pre-enqueue validation; catalog rows carry display metadata only

**Given** an invalid parameter combination
**When** the operator tries to launch
**Then** the invalid chip is flagged before launch — validation fails locally, never at the provider's expense

**Given** a model change
**When** parameters or references become incompatible
**Then** incompatible references are grayed with an explanation, never silently removed (OPEN QUESTION on full keep/reset behavior is preserved for spec refinement)

### Story 2.3: Estimation de coût live dans le bouton Générer

As an operator,
I want the cost estimate recalculated live on every parameter change,
So that I know the exact price before launching (FR-8, < 500 ms target).

**Acceptance Criteria:**

**Given** the single estimator (AD-5)
**When** any parameter changes (model, ratio, duration, output count)
**Then** `core/cost.estimate()` over the synced catalog is the sole writer of `estimated_cost`, recalculated on every chip change and returned in under 500 ms (NFR-performance)

**Given** the Generate button (UX-DR15)
**When** an estimate updates
**Then** the live cost lives inside the button in mono — « Générer · 0,019 $ » — currency normalized to $, French formatting (comma decimal, non-breaking space before $), never « ≈ », never a credits unit

**Given** insufficient balance
**When** the estimate exceeds the live balance
**Then** the button is disabled and shows the shortfall (« il manque 4 $ »)

**Given** a balance below the warning threshold but covering the job
**When** the button renders
**Then** a low-balance warning shows near the button with status-warning + icon + label, without blocking launch

**Given** a launched generation
**When** the job is enqueued
**Then** the estimate is frozen at enqueue (`estimated_cost` immutable post-launch, `priced_at` column — AD-5)

### Story 2.4: Prompt bar avec références typées

As an operator,
I want four typed reference slots with drag-drop, paste, and file picker,
So that I compose image inputs quickly with the keyboard or the pointer (UX-DR8).

**Acceptance Criteria:**

**Given** the Prompt bar anchored as Créer's last element (inner column 1200 px)
**When** it renders
**Then** the prompt textarea is multi-line (13 px primary, 2-line min-height, accent text cursor)

**Given** the four typed slots — Départ · Fin · Personnage · Style
**When** the operator adds references
**Then** each slot accepts drag-drop AND paste AND an « Ajouter » file-picker button (keyboard path); drop targets are visible per slot
**And** filled slots show raised fill, solid 1 px border-interactive, thumbnail + slot label + filename; empty slots show dashed border + slot label + « + Ajouter »
**And** reference thumbnails are labeled by slot type for assistive tech

**Given** per-model reference limits
**When** references are added
**Then** the limit counter renders in mono tertiary (« 1 / 4 références »)
**And** a wrong type/count into a slot shows a rejection explanation, keyboard-readable (the slot is a focus target)

**Given** the tab order in Créer (UX-DR18)
**When** the operator tabs through
**Then** order is nav → Balance pill → Job strip → parameter chips (model → ratio → duration → output count) → reference slots (Départ → Fin → Personnage → Style) → prompt textarea → Generate, and live job-status changes never move focus

### Story 2.5: Lancement serveur & cycle de vie des jobs

As an operator,
I want server-owned generation jobs that survive tab close,
So that my generations and my money are never lost with my browser (FR-7, journey step 3).

**Acceptance Criteria:**

**Given** a launch (AD-4)
**When** the operator fires a generation
**Then** a pg-boss job is enqueued and a `generations` row (status `queued`) is inserted in the same Postgres transaction (native Drizzle adapter, exactly-once)
**And** calls always originate from the server with the decrypted key fetched by the worker — never from the browser
**And** up to 10 jobs run concurrently (solo spec, NFR-performance)

**Given** a running job
**When** the worker polls the provider
**Then** status updates stream into the row (closed machine: `queued → running → completed | failed | cancelled` with `billed` flag on every terminal state, cancelled included)
**And** outputs are uploaded to Scaleway object storage and durable keys recorded (`outputs jsonb [{ key, contentType, bytes }]`) BEFORE marking `completed` (AD-9); the bucket is private, no public ACLs

**Given** a tab closed mid-job
**When** the operator reopens the app
**Then** the exact grid restores from server state, running jobs included, rendered statically without announcement (UX-DR19)

**Given** a stuck-`running` job (crash recovery)
**When** the pg-boss `expire` sweep runs
**Then** the row moves to `failed` with `cost_source: estimated` and a `stale` flag — money possibly spent is never silently unrecorded

**Given** a cancel on a queued/running job
**When** the operator cancels (from card or job strip)
**Then** the clear refund rule applies: « remboursé » if not billed; the row's `billed` flag is the sole displayed truth (mid-run cancels may still incur charges)

**Given** UI status reads
**When** any surface polls job status
**Then** status is read from the `generations` row (poll endpoint), never from provider APIs (AD-4)

### Story 2.6: Suivi live — job strip, cartes 5 états & notification

As an operator,
I want live job status in Créer and an in-app notification when a job finishes,
So that I can keep working without watching (FR-13b in-app portion, UX-DR6, UX-DR7).

**Acceptance Criteria:**

**Given** queued/running jobs exist
**When** Créer renders
**Then** a job strip at the top of the content area shows one compact row per job: 10 px spinner ring + « En cours · 42 s » or « File d'attente » + type·model secondary + mono cost right-aligned + tertiary « Annuler »
**And** overflow renders as a counter row (« +3 en file d'attente »)
**And** clicking a row scrolls to and briefly highlights the card; the strip is a status echo only (all actions live on cards) and is NOT a live region

**Given** a generation card in any of the five states (file d'attente · en cours · terminé · échoué · annulé)
**When** it renders
**Then** state is icon + French label as text (never color or shimmer only; shimmer area aria-hidden), with the primary label = prompt excerpt (~80 chars) + model + format
**And** media keeps native ratio, capped height, centered in its cell; meta row shows model, ratio/duration, cost in mono primary, favorite ★
**And** done cards show hover/focus-within actions (Télécharger · Variation · Utiliser comme référence · Voir) as real buttons in permanent tab order — never hover-only

**Given** a job reaches a terminal state
**When** the completion/failure lands
**Then** a toast announces it via aria-live (role="status" for completion, role="alert" for failure)
**And** video completions get a specific in-app notification (long jobs); push/email stays out of v1 scope

**Given** an API key error (revoked key, quota/provider-account error)
**When** it surfaces
**Then** it is visually distinct from job failures — it concerns the key/connect surface (§5.3)

### Story 2.7: Échecs en français clair & réconciliation des coûts

As an operator,
I want provider failures translated to plain French with a billed-or-not flag and one-click retry,
So that no money question is ever left open (FR-13a, FR-9).

**Acceptance Criteria:**

**Given** a provider error (AD-6 conventions)
**When** the adapter classifies it
**Then** a normalized `ProviderError { code, providerMessage, plainMessage, providerClaimsBilled, retryable }` is produced; adapters never propagate raw provider response bodies into user-visible messages
**And** core (`core/errors`) translates causes to plain French: « Solde de la clé insuffisant chez le fournisseur. », « La clé a été révoquée. », « Le prompt a été refusé par le fournisseur (politique de contenu). », « Le fournisseur n'a pas répondu à temps (timeout). » (FR-13a + lightened moderation: provider-side moderation + refusal translation)

**Given** a failed or cancelled card
**When** it renders
**Then** the card persists in place with the readable cause, an accent Relancer button (same parameters, one click), and the billed flag in mono tertiary: « non débité » or « remboursé » — silence about money is a bug
**And** while reconciliation is pending: « détermination du débit en cours » (the row's `billed` flag is the only displayed truth; `providerClaimsBilled` is a hint, never displayed truth)

**Given** real-cost reconciliation (AD-6)
**When** a job reaches a terminal state
**Then** OpenRouter `usage.cost` is stored as `cost_source: provider` (BYOK semantics verified via fixture per Story 2.1; billing records reconcile if BYOK cost is not upstream cost)
**And** WaveSpeedAI reconciles against `POST /api/v3/billings/search` on both terminal states (completed AND failed) — `/result` carries no cost field (verified with a fixture)
**And** the `billed` flag is set only by (i) response usage or (ii) reconciliation — never by adapter classification

**Given** no real figure obtainable
**When** neither path yields a real cost
**Then** the row stores `cost_source: estimated` and the « estimé » flag surfaces in UI (card meta and cost displays)

## Epic 3: Bibliothèque — chaque artefact avec son dossier complet

Chaque génération (terminée, échouée, annulée) collecte dans la Bibliothèque avec son dossier complet (coût réel facturé, durée, paramètres, seed). L'opérateur télécharge (noms de fichiers exploitables), relance avec les mêmes paramètres, réutilise comme référence, organise en projets (un niveau) et favoris, filtre et cherche par prompt, supprime de façon annulable — avec la visionneuse plein écran pour le dossier complet et la reproductibilité.

**FRs covered:** FR-13 · **NFR:** performance, data (EU) · **UX-DR:** 7 (contexte galerie), 10–12, 20 · **Architecture:** AD-4, AD-5, AD-9, AD-10

### Story 3.1: Collecte automatique & grille Bibliothèque

As an operator,
I want every finished, failed, or cancelled generation to collect automatically in the Bibliothèque with its complete record,
So that no artifact and no money figure ever disappears (FR-13, AD-4/AD-5).

**Acceptance Criteria:**

**Given** jobs reach any terminal state (completed, failed, cancelled)
**When** the Bibliothèque renders
**Then** every terminal generation appears in the grid with its full record — prompt, model, seed, parameters, duration, real cost (`cost_source: provider`) or estimated cost + « estimé » flag (AD-5: cost lives on the generation row; no derived copy)
**And** the grid is a semantic list (`role="list"`) of focusable card articles reusing the generation card component (UX-DR7) in the 3-column grid, media capped at 360 px, native ratio preserved, centered in its cell (UX-DR3)
**And** failed/cancelled cards persist in place with the readable plain-French cause, accent Relancer button, and billed flag (« non débité » / « remboursé ») — the gallery is the durable home of the money truth

**Given** the page loads
**When** rows are fetched
**Then** static skeleton blocks render while loading (surface-colored, no shimmer — UX-DR22) and the surface responds in < 200 ms p95 outside generation (NFR-performance)

**Given** no generation exists yet
**When** the Bibliothèque opens
**Then** the « Bibliothèque vide » empty state renders centered (16 px secondary title + 13 px tertiary line + outline CTA to Créer, UX-DR13)

### Story 3.2: Visionneuse plein écran — le dossier complet

As an operator,
I want to open any result in a fullscreen viewer with its complete record beside the media,
So that I can read every parameter, cost, and reference without leaving the view (UX-DR10, UX-DR11).

**Acceptance Criteria:**

**Given** a completed generation card
**When** the operator clicks « Voir » (card chip or viewer entry point)
**Then** a fullscreen viewer opens over a scrim with the dimmed grid behind: media ~⅔ left, record panel fixed 380 px right, panel order media → actions → parameters
**And** the record panel shows the full prompt, model, seed (mono), parameters, reference thumbnails labeled by slot type (Départ · Fin · Personnage · Style), and the cost block (« Coût réel » or « Coût estimé » + « estimé » chip when no figure was returned, UX-DR10)

**Given** the result is a video
**When** it renders in the viewer
**Then** native-style video controls show play/pause, mute, and mono duration; nothing autoplays in v1

**Given** the viewer is open
**When** focus management runs (UX-DR11)
**Then** opening moves focus to the media/actions container, focus is trapped while open, Escape closes and returns focus to the originating card with the « Échap pour fermer » tertiary hint
**And** the outline actions Réutiliser les paramètres · Variation · Télécharger · Utiliser comme référence are Tab-reachable in that order

### Story 3.3: Téléchargement avec noms de fichiers exploitables

As an operator,
I want to download any artifact with a meaningful filename,
So that I can publish it without hunting through opaque hashes (FR-13, AD-9).

**Acceptance Criteria:**

**Given** a completed generation
**When** the operator clicks Télécharger (card chip or viewer action)
**Then** the file downloads from a signed GET-only URL minted server-side per request with a short TTL — never persisted, never logged, no public ACLs on the private bucket (AD-9)
**And** the downloaded filename is meaningful — prompt excerpt slug + model + date + seed, e.g. `nuit-tokyo-9x16-wavespeed-2026-10-05-seed4821.mp4` — never an opaque object key
**And** the file arrives with the correct `contentType` recorded in `generations.outputs jsonb [{ key, contentType, bytes }]`

**Given** the operator downloads from the viewer or the card
**When** the download starts
**Then** a toast confirms (« Téléchargement lancé », role="status", UX-DR12) and repeated downloads of the same artifact re-mint a fresh signed URL

### Story 3.4: Reproductibilité — Réutiliser, Variation, Relancer depuis la galerie

As an operator,
I want to re-run any past generation with the exact same parameters or use it as a reference,
So that my best prompts become repeatable recipes (FR-13, CAP-7 — reproducibility is a decision).

**Acceptance Criteria:**

**Given** every result conserves prompt, model, seed, parameters, and references (AD-4 row + AD-9 output keys)
**When** the operator clicks « Réutiliser les paramètres » (card chip or viewer action)
**Then** Créer opens with the prompt, model, ratio/duration, output count, and reference slots repopulated exactly — ready to tweak and regenerate
**And** the live cost estimate recalculates for the restored parameters before launch (FR-8)

**Given** a completed generation
**When** the operator clicks « Variation »
**Then** a new job is enqueued with identical parameters but a new seed, and the new card appears linked to the same flow

**Given** a failed or cancelled card in the gallery
**When** the operator clicks Relancer
**Then** the same parameters are re-enqueued in one click (same behavior as Story 2.7) and the new job's cost lifecycle starts clean

**Given** a completed generation with media
**When** the operator clicks « Utiliser comme référence »
**Then** the artifact lands in a typed reference slot of the Prompt bar (correct slot type per UX-DR8) ready for the next generation

### Story 3.5: Filtres, recherche par prompt & favoris

As an operator,
I want to filter the gallery by type, model, favorites, and search prompts,
So that I find last Tuesday's clip in seconds (FR-13, UX-DR20).

**Acceptance Criteria:**

**Given** the gallery has generations
**When** the operator uses the filter and search controls
**Then** filters narrow by image/vidéo, model, and favorites (★ toggle on the card meta row persists per generation); prompt search matches text across stored prompts
**And** all controls are standard labeled inputs in permanent tab order (UX-DR17/20), never hover-only

**Given** a filter/search combination matches nothing
**When** results render
**Then** « Aucun résultat » shows with the active filters restated and a « Réinitialiser » action (UX-DR20) — never a bare empty grid

**Given** filters are active
**When** the operator navigates away and back within the session
**Then** results stay consistent with the stored record (AD-5: the gallery and every filter query read the same generation rows)

### Story 3.6: Projets — dossiers à un niveau

As an operator,
I want to group generations into named projects,
So that each TikTok series stays organized (FR-13: one level, no hierarchy, no sharing in v1).

**Acceptance Criteria:**

**Given** the operator opens Bibliothèque
**When** they create a project
**Then** a named one-level folder is created — no nesting, no sharing, no permissions (v1 scope)
**And** generations can be assigned to a project and moved between projects from the card or viewer; a generation belongs to at most one project

**Given** projects exist
**When** the gallery renders
**Then** the operator can filter by project and see the project's generations grouped; unassigned generations remain visible in the unfiltered view
**And** renaming a project is inline (same pattern as key labels, UX-DR14); deleting a project detaches its generations — it never deletes the generations themselves

### Story 3.7: Suppression annulable

As an operator,
I want to delete a generation with a cancelable confirmation,
So that an accidental click never destroys an artifact or its money record irreversibly (FR-13, UX-DR12/20).

**Acceptance Criteria:**

**Given** a generation card or viewer record
**When** the operator triggers delete
**Then** the card leaves the grid immediately and a toast confirms with an « Annuler » accent text-button (UX-DR12: destructive confirmations carry Annuler)

**Given** the grace window is still open
**When** the operator clicks Annuler
**Then** the generation and its full record (cost, params, seed) return to the grid unchanged — nothing was purged

**Given** the grace window expires
**When** deletion finalizes
**Then** the generation row and its stored output objects are removed (object storage delete included); the spend dashboard totals update accordingly since spend is derived from generation rows (AD-5)

**Given** the gallery empties through deletion
**When** the last card is removed
**Then** the « Bibliothèque vide » empty state with CTA to Créer renders (UX-DR13)

## Epic 4: Tableau de bord Dépenses

L'opérateur passe en revue sa dépense par jour, modèle et fournisseur sur un dashboard table-first dont les totaux correspondent exactement aux records de la galerie (AD-5 : dérivé, jamais un ledger) — il sait précisément ce qu'a coûté un clip TikTok.

**FRs covered:** FR-10 · **NFR:** cost-accuracy, performance · **UX-DR:** 21 (complété par 17/22 transverses) · **Architecture:** AD-5, AD-10

### Story 4.1: Table des dépenses par jour

As an operator,
I want a table-first dashboard of my spend bucketed by day,
So that I know exactly what my generation habit costs per day (FR-10, UX-DR21).

**Acceptance Criteria:**

**Given** terminal generation rows exist
**When** the Dépenses surface renders
**Then** day-bucket rows show date, generation count, image/vidéo split, and total cost in mono — derived entirely from queries over the generation rows (AD-5: no separate ledger, no manual entries; `real_cost` + `estimated_cost` as stored)
**And** day buckets are labeled from the single named timezone constant in `core/spend` (AD-10, default UTC) — one bucketing authority, never per-surface logic

**Given** the dashboard totals
**When** compared against the gallery records
**Then** totals match the sum of the generation rows exactly (AD-5 invariant) — every row of the gallery is accounted for, including « estimé » flagged rows shown distinctly

**Given** no generation exists yet
**When** Dépenses opens
**Then** the « Aucune génération pour l'instant » empty state with CTA to Créer renders (UX-DR13)

**Given** rows are loading
**When** the surface renders
**Then** static skeleton blocks show while data arrives (UX-DR22) and the surface responds in < 200 ms p95 (NFR-performance)

### Story 4.2: Breakdowns par fournisseur et modèle

As an operator,
I want per-provider and per-model spend breakdowns as neutral bars,
So that I can see where my money goes and which model earns its keep (FR-10, UX-DR21).

**Acceptance Criteria:**

**Given** the day table renders
**When** breakdowns display
**Then** per-provider and per-model breakdowns render as neutral 6 px bars with surface-raised fill on the app track — the accent never decorates data, it marks selection only via a 2 px accent left bar (UX-DR1/21)

**Given** the operator selects a provider or model row
**When** selection applies
**Then** the 2 px accent left bar marks the selection and the breakdown figures isolate that provider/model across the visible day range — selection is visual + numeric, never a separate saved filter in v1

**Given** amounts render anywhere on the surface
**When** they display
**Then** they follow the money microcopy rules (UX-DR15/16): mono numbers, $ normalized, French formatting (« 0,057 $ »), exact real figures, never "≈", never a credits unit; spend-to-date is shown, never a derived "remaining"
