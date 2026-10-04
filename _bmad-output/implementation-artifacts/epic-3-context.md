# Epic 3 Context: Bibliothèque — chaque artefact avec son dossier complet

<!-- Generated from planning artifacts. Regenerate with compile-epic-context if planning docs change. -->

## Goal

Build the Bibliothèque as the durable, complete record of everything the operator generates. Every generation that reaches a terminal state — completed, failed, or cancelled — collects automatically in the gallery with its full dossier (real billed cost, duration, parameters, seed), so no artifact and no money figure ever disappears. From the gallery the operator downloads with meaningful filenames, re-runs with exact or varied parameters, reuses artifacts as references, organizes work into one-level projects and favorites, filters and searches by prompt, and deletes with a cancelable grace window. The fullscreen viewer is the companion surface for reading the full record and reproducing any result. This is the "climax" surface of the product: the money truth lives here.

## Stories

- Story 3.1: Collecte automatique & grille Bibliothèque
- Story 3.2: Visionneuse plein écran — le dossier complet
- Story 3.3: Téléchargement avec noms de fichiers exploitables
- Story 3.4: Reproductibilité — Réutiliser, Variation, Relancer depuis la galerie
- Story 3.5: Filtres, recherche par prompt & favoris
- Story 3.6: Projets — dossiers à un niveau
- Story 3.7: Suppression annulable

## Requirements & Constraints

- Every terminal generation (completed, failed, cancelled) appears in the gallery with its complete record: prompt, model, seed, parameters, duration, and real cost (provider-reported) or estimated cost with an explicit « estimé » flag. Failed/cancelled cards persist in place with a plain-French cause, a Relancer button, and the billed flag (« non débité » / « remboursé ») — silence about money is a bug.
- Download must produce a meaningful filename (prompt slug + model + date + seed), never an opaque object key; the file carries the correct content type recorded at output time.
- Reproducibility is a product decision: every result conserves prompt, model, seed, parameters, and references; re-running must reproduce or deliberately vary them. « Réutiliser les paramètres » restores everything exactly and the live cost estimate recalculates before launch; « Variation » enqueues identical parameters with a new seed; Relancer on failed/cancelled re-enqueues in one click with a clean cost lifecycle.
- Projects are one level deep, named folders only — no hierarchy, no sharing, no permissions in v1. A generation belongs to at most one project; deleting a project detaches its generations and never deletes the generations themselves.
- Deletion is cancelable within a grace window; finalization removes the generation row and its stored output objects (storage delete included), and spend totals update accordingly because spend is derived from generation rows.
- Performance: the gallery surface must respond in < 200 ms (p95) outside generation; loading uses static skeleton blocks, not shimmer (shimmer is exclusive to running jobs).
- Product UI copy is French; numbers (cost, seed, duration) always render in mono with exact figures.

## Technical Decisions

- All state is server-owned. Generation rows (with their terminal status, `billed` flag, cost fields, outputs) are the single source of truth; the gallery and every filter query read these rows directly — spend is derived, never a ledger, and there is no derived copy of cost anywhere.
- Output files live in private object storage addressed by durable object keys (`generations.outputs` JSON array of `{ key, contentType, bytes }`). Signed URLs are GET-only, short TTL, minted server-side per request, never persisted, never logged; the bucket has no public ACLs. Each download re-mints a fresh signed URL.
- Deletion must remove both the generation row and the referenced storage objects; spend dashboard consistency (Epic 4) follows automatically from derived totals.
- Favorite, project assignment, and deletion mutations are server actions or route handlers behind single-user auth; every table carries `user_id`.
- Filter/search queries and the gallery read the same rows, so results are always consistent with the stored record.

## UX & Interaction Patterns

- Grid: semantic list (`role="list"`) of focusable card articles reusing the standard generation card component, 3 columns, media capped at 360 px height, native aspect ratio preserved and centered in its cell — never cropped to a uniform cell. Hover/focus-within reveals the action row (dark scrim strip with raised chips); actions are real buttons in permanent tab order, never hover-only.
- Fullscreen viewer: scrim over the dimmed grid; media ~⅔ left with native-style video controls (play/pause, mute, mono duration — nothing autoplays); record panel fixed 380 px right showing full prompt, model, seed (mono), parameters, reference thumbnails labeled by slot type (Départ · Fin · Personnage · Style), and the cost block (« Coût réel » / « Coût estimé » + « estimé » chip). Outline actions in order: Réutiliser les paramètres · Variation · Télécharger · Utiliser comme référence. Focus moves to the media/actions container on open, is trapped while open, Escape closes and returns focus to the originating card (« Échap pour fermer » hint); keyboard minimum is Escape + Tab-reachable actions.
- Filters/search: image/vidéo, model, favorites (★ toggle on the card meta row persists), prompt text search, and project filter; all standard labeled inputs. No-match shows « Aucun résultat » with active filters restated and a « Réinitialiser » action — never a bare empty grid.
- Deletion and download confirmations use toasts (bottom-right, raised surface, 1 px border); destructive confirmation carries an « Annuler » accent text-button within the grace window; toast container is `aria-live="polite"` with `role="status"` for confirmations.
- Empty states: « Bibliothèque vide » (or gallery emptied by deletion) renders centered with a CTA to Créer.
- Accessibility floor applies: visible focus ring on every interactive element, status never color-only, `prefers-reduced-motion` honored, card alt = prompt excerpt + model + format with a visually-hidden « image/vidéo générée par IA » disclosure, viewer alt = full prompt.

## Cross-Story Dependencies

- Depends on Epic 2: generations, terminal states, cost reconciliation, plain-French failure causes, and the Relancer behavior (Story 2.7) must exist — Story 3.1 only collects what Epic 2's job lifecycle produces, and Story 3.4's Relancer reuses Epic 2's re-enqueue behavior.
- Depends on Epic 1: auth, Top bar shell (Bibliothèque is one of the three destinations), design tokens, and the deployment/storage envelope (private object bucket).
- Story 3.2 (viewer) underpins 3.3 and 3.4 (viewer hosts download and reproduce actions); Story 3.5/3.6 filter controls sit on the grid from 3.1; Story 3.7's finalization must keep Epic 4's spend dashboard correct (derived totals over remaining rows).
- The empty-state and toast patterns are shared with other surfaces; card component and action chips are shared with Créer (Epic 2).
- Deferred in v1 (do not build here): CSV export and per-project spend view (P1, opening prep), viewer keyboard navigation between results (arrow keys), video hover preview/poster.
