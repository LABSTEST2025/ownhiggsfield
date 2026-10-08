/**
 * Generation grid (Story 2.6, UX-DR7 / DESIGN.md §Generation card): the
 * designed five-state card on Créer — state icon + French label (never color
 * or shimmer only), shimmer block on the queued/running media area
 * (`aria-hidden`, dead under prefers-reduced-motion), primary label = prompt
 * excerpt + model + format, native-ratio media capped height and centered,
 * meta row = model + `paramsSummary` + mono cost + decorative ★ (favorites
 * are Story 3.5). Done cards WITH outputs expose the scrim action row —
 * Télécharger · Variation · Utiliser comme référence · Voir — as real
 * buttons in permanent tab order, visible on hover AND focus-within.
 * Story 3.2 wires « Voir » LIVE on the gallery host (the fullscreen dossier
 * viewer); Télécharger · Variation · Utiliser comme référence stay
 * `aria-disabled` (owned by Stories 3.3/3.4 — a `disabled` attribute would
 * drop them from the tab order), and the strip keeps every chip
 * `aria-disabled`. The scrim is
 * `pointer-events-none` until revealed (an opacity-0 overlay would still
 * hit-test and block the video controls under it) and renders ONLY on cards
 * that have outputs. `key_invalid` failures carry the key-icon treatment —
 * visually distinct from job failures. The card article is a FOCUSABLE
 * article (`tabIndex={0}`, §4.3) so tap/focus reveals the actions.
 *
 * Money rendering flows through the view's `moneyLabel` (core-mapped) — the
 * grid never re-derives a cost, never formats micros itself. Story 2.7 adds
 * the billed truth as mono tertiary (pending copy while the determination is
 * open, « non débité » / « Remboursé » once resolved unbilled — a billed-true
 * card shows the figure and no flag) and the accent Relancer button on failed
 * AND cancelled cards. Static surface:
 * no aria-live here; the completion/failure toast is the announcement point.
 *
 * Story 3.1 adds the gallery variant for Bibliothèque (UX-DR3): the same
 * five-state anatomy laid out as a 3-column gallery grid (14 px gutters,
 * media capped 360 px with the native ratio preserved) — the default
 * "strip" variant keeps the Créer rendering byte-identical (Story 2.6 pins).
 *
 * Story 3.2 adds the optional gallery-only `onOpenViewer` wiring: when the
 * client host provides it, a completed card's « Voir » chip becomes a REAL
 * button that opens the fullscreen dossier viewer (UX-DR10) — without the
 * handler (Créer strip) every chip stays the Story 3.1 `aria-disabled`
 * deferred control, byte-identical.
 *
 * Story 3.3 adds the optional gallery-only `onDownload` wiring the same way:
 * when the client host provides it, a completed card's « Télécharger » chip
 * becomes a REAL button that downloads EVERY output through the
 * server-minted download route (FR-13/AD-9) — without the handler (Créer
 * strip) it stays the `aria-disabled` deferred control, byte-identical
 * (Story 2.6 pins).
 *
 * Story 3.4 wires the remaining two deferred chips live, gallery-only:
 * « Variation » is real when the host provides `onVary` (one server-action
 * enqueue of a NEW row with a fresh core seed), and « Utiliser comme
 * référence » is real when the host provides `onUseAsReference` AND the
 * card's FIRST output is an image (`image/*` — UX-DR8 slots accept images
 * only; a video-only card keeps the chip `aria-disabled`). Without the
 * handlers (Créer strip) every chip stays the `aria-disabled` deferred
 * control, byte-identical (Story 2.6 pins).
 *
 * Story 3.5 makes the meta row's decorative ★ a REAL gallery-only favorite
 * toggle when the host provides `onToggleFavorite`: `aria-pressed` + the
 * ★/☆ glyph (state conveyed by shape AND pressed state, never color-only),
 * an sr-only French label, `disabled` while that card's toggle is pending
 * (the per-card pending state lives in the gallery host — the grid owns no
 * state). Without the handler (Créer strip) the span stays byte-identical
 * (Story 2.6 pins) — the strip never receives the handler.
 *
 * Story 3.6 adds the gallery-only project assignment (the deferred-control
 * pattern again): when the host provides `onAssignProject` AND `projects`,
 * the meta row renders a compact native `<select aria-label="Projet">`
 * (option « Sans projet » = detach + one option per project, `disabled`
 * while that card's assignment is pending). Without them NOTHING renders —
 * the strip stays byte-identical (Story 2.6 pins).
 *
 * Story 7.1 (UX-DR21) makes the GALLERY card's meta row wrap (`flex-wrap`)
 * instead of clipping: at the 3-column grid's narrowest card the non-shrinking
 * cost and the gallery-only controls flow onto a following line, so the cost
 * stays readable and the actions reachable. The Créer strip keeps the
 * single-line meta row byte-identical (Story 2.6 pins — NFR-4).
 *
 * Story 3.7 adds the gallery-only deletion chip (the deferred-control
 * pattern once more): when the host provides `onDelete` AND the card is
 * TERMINAL (completed/failed/cancelled — the core owns the gate), the meta
 * row renders a compact real-button chip « Supprimer » beside the ★/project
 * controls, in the permanent tab order (UX-DR17 — no hover-only control).
 * Queued/running cards render NO chip (the job lifecycle's own « Annuler »
 * stays unambiguous). Without the handler NOTHING renders — the Créer
 * strip stays byte-identical (Story 2.6 pins).
 */
import type { GenerationView } from "@/core/jobs/generation";
import {
  generationBilledFlagLabel,
  generationCardAnchorId,
  generationStateIcon,
  generationStateLabel,
  isTerminalStatus,
  kindLabel,
} from "@/core/jobs/generation";

import { GenerationCancelButton } from "@/components/generation-cancel-button";
import { GenerationRelaunchButton } from "@/components/generation-relaunch-button";

/** One project option of the operator's one-level projects (core listProjects). */
export interface GenerationProjectOption {
  id: string;
  name: string;
}

const CARD_CLASS =
  "group relative flex flex-col gap-1.5 rounded-panel border border-border bg-surface px-4 py-3";
const STATE_CLASS = "flex items-center gap-1.5 text-xs text-text-secondary";
const EXCERPT_CLASS = "text-sm text-text";
const MODEL_CLASS = "text-xs text-text-secondary";
const META_CLASS = "flex min-w-0 items-center gap-2 text-xs text-text-tertiary";
/** Story 7.1 (UX-DR21): the gallery card's meta row WRAPS instead of clipping —
 *  at the 3-column grid's narrowest card (~380 px) the non-shrinking cost and
 *  the controls flow onto a following line instead of overflowing, while
 *  paramsSummary keeps its ellipsis truncation (exact line count depends on
 *  content length). The Créer strip keeps META_CLASS untouched so its
 *  rendering stays byte-identical (NFR-4). */
const GALLERY_META_CLASS = `${META_CLASS} flex-wrap`;
const MONEY_CLASS = "ml-auto shrink-0 font-mono text-xs text-text";
const MEDIA_AREA_CLASS = "relative flex justify-center rounded-control bg-raised p-2";
/** Shared media shape — only the height cap differs per variant (Story 3.1):
 *  strip (Créer) keeps max-h-64; gallery (Bibliothèque, UX-DR3) caps the
 *  media at 360 px with the native ratio preserved and centered in its cell. */
const MEDIA_BASE_CLASS = "w-auto rounded-control";
const STRIP_MEDIA_CLASS = `max-h-64 ${MEDIA_BASE_CLASS}`;
const GALLERY_MEDIA_CLASS = `max-h-[360px] ${MEDIA_BASE_CLASS}`;
const SCRIM_CLASS =
  "pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap justify-center gap-2 bg-app/80 p-2 opacity-0 transition-opacity duration-150 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100";
const CHIP_CLASS =
  "rounded-control border border-border-interactive bg-raised px-2 py-1 text-xs text-text";
const ERROR_CLASS = "flex items-center gap-1.5 text-xs text-status-warning";
const KEY_ERROR_CLASS = "flex items-center gap-1.5 text-xs text-status-error";
/** The billed truth in mono tertiary (Story 2.7): pending copy or not-billed flag. */
const BILLED_FLAG_CLASS = "font-mono text-xs text-text-tertiary";

/** The favorite toggle button (Story 3.5): shape + pressed state + sr-only label. */
const FAVORITE_BUTTON_CLASS = "shrink-0 text-text";

/** Story 3.7: the gallery-only « Supprimer » chip — a compact real button
 *  beside the ★/project controls. Deliberately NOT the done-card CHIP_CLASS:
 *  it sits in the meta row beside the labeled select, so it keeps the meta
 *  row's neutral border token (border-border) instead of the action row's
 *  border-border-interactive. */
const DELETE_CHIP_CLASS =
  "shrink-0 rounded-control border border-border bg-raised px-2 py-1 text-xs text-text";

/** Done-card actions (UX-DR7) — pending Stories 3.2/3.3/3.4, aria-disabled. */
const DONE_ACTION_LABELS = ["Télécharger", "Variation", "Utiliser comme référence", "Voir"] as const;

/** The two surface layouts of the SAME five-state card (Story 3.1). */
export type GenerationGridVariant = "strip" | "gallery";

/** THE gallery grid geometry (UX-DR3: 3 columns at desktop, 14 px gutters) —
 *  one shared constant so the Bibliothèque loading skeleton cannot silently
 *  drift from the real grid. */
export const GALLERY_GRID_CLASS =
  "grid list-none grid-cols-1 gap-3.5 p-0 sm:grid-cols-2 lg:grid-cols-3";

const mediaClassFor = (variant: GenerationGridVariant): string =>
  variant === "gallery" ? GALLERY_MEDIA_CLASS : STRIP_MEDIA_CLASS;

function KeyIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <circle cx="8" cy="15" r="4" />
      <path d="M10.8 12.2 20 3m-3 3 3 3m-6 0 2 2" />
    </svg>
  );
}

/** Queued/running media area: aria-hidden shimmer placeholder (§DR7). */
function ShimmerArea() {
  return (
    <div aria-hidden="true" className={`${MEDIA_AREA_CLASS} h-40`}>
      <span className="h-24 w-40 animate-pulse rounded-control bg-border motion-reduce:animate-none" />
    </div>
  );
}

function GenerationMedia({
  view,
  variant,
  onOpenViewer,
  onDownload,
  onVary,
  onUseAsReference,
}: {
  view: GenerationView;
  variant: GenerationGridVariant;
  /** Story 3.2 (gallery host only): « Voir » becomes a real button opening
   *  the fullscreen dossier viewer. Undefined on the strip — the chips stay
   *  `aria-disabled` there (behaviors owned by Stories 3.3/3.4). */
  onOpenViewer?: (view: GenerationView) => void;
  /** Story 3.3 (gallery host only): « Télécharger » becomes a real button
   *  downloading EVERY output through the server-minted download route.
   *  Undefined on the strip — the chip stays `aria-disabled` there. */
  onDownload?: (view: GenerationView) => void;
  /** Story 3.4 (gallery host only): « Variation » becomes a real button
   *  enqueuing a NEW row with identical params + a fresh core seed.
   *  Undefined on the strip — the chip stays `aria-disabled` there. */
  onVary?: (view: GenerationView) => void;
  /** Story 3.4 (gallery host only): « Utiliser comme référence » becomes a
   *  real button ONLY when the card's FIRST output is an image — a
   *  video-only card keeps the chip `aria-disabled` (UX-DR8 slots accept
   *  images only). Undefined on the strip. */
  onUseAsReference?: (view: GenerationView) => void;
}) {
  // The « Utiliser comme référence » gate: an image/* output must exist — the
  // FIRST image is the one the core reference-prefill read targets (a
  // video-only or imageless card keeps the chip `aria-disabled`).
  const hasImageOutput = view.outputs.some((output) => output.contentType.startsWith("image/"));
  const mediaClass = mediaClassFor(variant);
  return (
    <div className={MEDIA_AREA_CLASS}>
      {view.outputs.map((output, index) =>
        view.kind === "video" || output.contentType.startsWith("video/") ? (
          <video key={output.url || index} controls src={output.url} className={mediaClass} />
        ) : (
          /* Local signed URLs: next/image optimization does not apply to
             presigned GETs (nothing to optimize server-side). */
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={output.url || index}
            src={output.url}
            alt={`Résultat — ${view.modelLabel}`}
            className={mediaClass}
          />
        ),
      )}
      {/* The scrim lives at the media's bottom edge, only where outputs exist
          (a card whose signed URLs all failed keeps a plain card). Hidden it
          never hit-tests: pointer-events-none until revealed. */}
      <div className={SCRIM_CLASS}>
        {DONE_ACTION_LABELS.map((label) => {
          /* Story 3.2: with the gallery handler the « Voir » chip is a real
             button (the card IS completed with outputs here — GenerationMedia
             renders only in that case); Stories 3.3/3.4 wire « Télécharger »,
             « Variation » and « Utiliser comme référence » (the latter gated
             on the first image output) the same way. Every other chip (and
             these without their handlers) stays the aria-disabled deferred
             control. */
          const isReal =
            (label === "Voir" && onOpenViewer !== undefined) ||
            (label === "Télécharger" && onDownload !== undefined) ||
            (label === "Variation" && onVary !== undefined) ||
            (label === "Utiliser comme référence" && onUseAsReference !== undefined && hasImageOutput);
          if (!isReal) {
            return (
              <button key={label} type="button" aria-disabled="true" className={CHIP_CLASS}>
                {label}
              </button>
            );
          }
          return (
            <button
              key={label}
              type="button"
              className={CHIP_CLASS}
              onClick={() => {
                if (label === "Voir") onOpenViewer!(view);
                else if (label === "Télécharger") onDownload!(view);
                else if (label === "Variation") onVary!(view);
                else onUseAsReference!(view);
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function GenerationCard({
  view,
  variant = "strip",
  onOpenViewer,
  onDownload,
  onVary,
  onUseAsReference,
  onToggleFavorite,
  favoritePendingIds,
  projects,
  onAssignProject,
  assignmentPendingIds,
  onDelete,
}: {
  view: GenerationView;
  /** Story 3.1: "gallery" = Bibliothèque 3-column layout; the default
   *  "strip" is the Créer rendering, unchanged (Story 2.6 pins). */
  variant?: GenerationGridVariant;
  /** Story 3.2: gallery-only viewer opener (see GenerationMedia). */
  onOpenViewer?: (view: GenerationView) => void;
  /** Story 3.3: gallery-only download trigger (see GenerationMedia). */
  onDownload?: (view: GenerationView) => void;
  /** Story 3.4: gallery-only variation trigger (see GenerationMedia). */
  onVary?: (view: GenerationView) => void;
  /** Story 3.4: gallery-only use-as-reference trigger (see GenerationMedia). */
  onUseAsReference?: (view: GenerationView) => void;
  /** Story 3.5 (gallery host only): the meta row's ★ becomes a real
   *  favorite toggle. Undefined on the strip — the decorative span stays
   *  byte-identical there (Story 2.6 pins); the strip never receives it. */
  onToggleFavorite?: (view: GenerationView) => void;
  /** Story 3.5 (gallery host only): the ids whose favorite toggle is
   *  in-flight (the per-card pending state lives in the gallery host) —
   *  those cards' toggle buttons render `disabled`. */
  favoritePendingIds?: ReadonlySet<string>;
  /** Story 3.6 (gallery host only): the operator's projects — the select's
   *  options. Undefined on the strip: NOTHING assignment-related renders
   *  there (byte-identical, Story 2.6 pins). */
  projects?: readonly GenerationProjectOption[];
  /** Story 3.6 (gallery host only): the assignment trigger — the meta row's
   *  compact select becomes real. Undefined on the strip. */
  onAssignProject?: (view: GenerationView, projectId: string | null) => void;
  /** Story 3.6 (gallery host only): the ids whose assignment is in-flight
   *  (the per-card pending state lives in the gallery host) — those cards'
   *  select renders `disabled`. */
  assignmentPendingIds?: ReadonlySet<string>;
  /** Story 3.7 (gallery host only): the deletion trigger — terminal cards
   *  render the compact « Supprimer » chip. Undefined on the strip: NOTHING
   *  deletion-related renders there (byte-identical, Story 2.6 pins). */
  onDelete?: (view: GenerationView) => void;
}) {
  const keyInvalid = view.status === "failed" && view.errorCode === "key_invalid";
  // THE billed truth (Story 2.7): the row's `billed` flag is the only displayed
  // truth — pending copy while the determination is open, « non débité » /
  // « Remboursé » once resolved unbilled; billed true shows the figure (in the
  // money line) and NO flag. The core mapping owns every label.
  const billedFlag = generationBilledFlagLabel(view.status, view.billed);
  return (
    <article
      id={generationCardAnchorId(view.id)}
      /* Focusable article (§4.3): tap/focus reveals the done-card actions. */
      tabIndex={0}
      className={CARD_CLASS}
    >
      <p className={STATE_CLASS}>
        <span aria-hidden="true">{generationStateIcon(view.status)}</span>
        <span>{generationStateLabel(view.status)}</span>
        {view.stale && <span className="text-xs text-text-tertiary">(interrompue)</span>}
      </p>
      <p className={EXCERPT_CLASS}>{view.promptExcerpt}</p>
      {/* Primary model line = model + FORMAT (the kind, core `kindLabel`) —
          the parameter summary lives ONCE, in the meta row below. */}
      <p className={MODEL_CLASS}>
        {view.modelLabel} · {kindLabel(view.kind)}
      </p>
      {(view.status === "queued" || view.status === "running") && <ShimmerArea />}
      {view.status === "completed" && view.outputs.length > 0 && (
        <GenerationMedia
          view={view}
          variant={variant}
          onOpenViewer={onOpenViewer}
          onDownload={onDownload}
          onVary={onVary}
          onUseAsReference={onUseAsReference}
        />
      )}
      {/* Story 7.1 (UX-DR21): gallery cards wrap the meta row at narrow
          widths (never clip the cost); the strip keeps the single-line row. */}
      <div className={variant === "gallery" ? GALLERY_META_CLASS : META_CLASS}>
        <span className="shrink-0">{view.modelLabel}</span>
        {view.paramsSummary !== "" && <span className="min-w-0 truncate">{view.paramsSummary}</span>}
        {/* ONE money mapping — the view's label, verbatim. */}
        <span className={MONEY_CLASS}>
          {view.moneyLabel}
          {view.moneyEstimated ? " · estimé" : ""}
        </span>
        {/* Story 3.5: with the gallery handler the decorative ★ becomes a
            REAL toggle — aria-pressed + ★/☆ glyph (never color-only) + the
            sr-only French label, disabled while that card's toggle is
            pending. Without the handler (Créer strip) the span stays
            byte-identical (Story 2.6 pins). */}
        {onToggleFavorite !== undefined ? (
          <button
            type="button"
            aria-pressed={view.favorite}
            disabled={favoritePendingIds?.has(view.id) ?? false}
            className={FAVORITE_BUTTON_CLASS}
            onClick={() => onToggleFavorite(view)}
          >
            <span aria-hidden="true">{view.favorite ? "★" : "☆"}</span>
            <span className="sr-only">
              {view.favorite ? "Retirer des favoris" : "Ajouter aux favoris"}
            </span>
          </button>
        ) : (
          <span aria-hidden="true" className="shrink-0">
            ★
          </span>
        )}
        {/* Story 3.6: the gallery-only project assignment select — rendered
            ONLY when the host provides the handler AND the projects (the
            deferred-control pattern; the strip never receives them, so the
            Créer rendering stays byte-identical). A generation belongs to at
            most one project: the select's value IS the row's projectId, and
            choosing another project MOVES the row (null detaches). The key
            re-mounts the select when the row's project changes — the refresh
            keeps the displayed value in sync (no client-owned state). */}
        {onAssignProject !== undefined && projects !== undefined && projects.length > 0 && (
          <select
            key={view.projectId ?? ""}
            aria-label="Projet"
            defaultValue={view.projectId ?? ""}
            disabled={assignmentPendingIds?.has(view.id) ?? false}
            className="min-w-0 max-w-36 shrink-0 rounded-control border border-border bg-raised px-1 py-0.5 text-xs text-text"
            onChange={(event) => {
              const value = event.target.value;
              onAssignProject(view, value === "" ? null : value);
            }}
          >
            <option value="">Sans projet</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        )}
        {/* Story 3.7: the gallery-only « Supprimer » chip — rendered ONLY
            when the host provides the handler AND the card is TERMINAL (the
            core owns the terminal gate; queued/running cards keep the job
            lifecycle's own « Annuler » unambiguous). Without the handler the
            chip never renders (the strip stays byte-identical). */}
        {onDelete !== undefined && isTerminalStatus(view.status) && (
          <button
            type="button"
            className={DELETE_CHIP_CLASS}
            onClick={() => onDelete(view)}
          >
            Supprimer
          </button>
        )}
      </div>
      {view.status === "failed" && view.errorMessage !== null && (
        <p className={keyInvalid ? KEY_ERROR_CLASS : ERROR_CLASS}>
          {keyInvalid ? (
            <>
              <KeyIcon className="size-3.5 shrink-0" />
              {/* The « Clé » label word — distinct from job failures. */}
              <span className="sr-only">Clé : </span>
            </>
          ) : (
            <span aria-hidden="true">⚠</span>
          )}
          <span>{view.errorMessage}</span>
        </p>
      )}
      {/* THE billed truth (Story 2.7). Suppressed when the money line already
          carries the same label (pending copy; cancelled « Remboursé ») — the
          text must appear ONCE on the card. */}
      {billedFlag !== null && billedFlag !== view.moneyLabel && (
        <p className={BILLED_FLAG_CLASS}>
          <span>{billedFlag}</span>
        </p>
      )}
      {/* Failed AND cancelled cards persist in place with the accent Relancer
          action (Story 2.7) — a real button in the permanent tab order. */}
      {(view.status === "failed" || view.status === "cancelled") && (
        <GenerationRelaunchButton generationId={view.id} />
      )}
      {view.canCancel && <GenerationCancelButton generationId={view.id} />}
    </article>
  );
}

export function GenerationGrid({
  views,
  variant = "strip",
  onOpenViewer,
  onDownload,
  onVary,
  onUseAsReference,
  onToggleFavorite,
  favoritePendingIds,
  projects,
  onAssignProject,
  assignmentPendingIds,
  onDelete,
}: {
  views: readonly GenerationView[];
  /** Story 3.1: "gallery" = the Bibliothèque 3-column grid (14 px gutters,
   *  UX-DR3); the default "strip" keeps the Créer list, byte-identical. */
  variant?: GenerationGridVariant;
  /** Story 3.2: forwarded to the cards in the GALLERY branch only — the
   *  strip (Créer) never receives it, keeping Story 2.6's pins intact. */
  onOpenViewer?: (view: GenerationView) => void;
  /** Story 3.3: forwarded to the cards in the GALLERY branch only — the
   *  strip (Créer) never receives it, keeping Story 2.6's pins intact. */
  onDownload?: (view: GenerationView) => void;
  /** Story 3.4: forwarded to the cards in the GALLERY branch only — the
   *  strip (Créer) never receives it, keeping Story 2.6's pins intact. */
  onVary?: (view: GenerationView) => void;
  /** Story 3.4: forwarded to the cards in the GALLERY branch only — the
   *  strip (Créer) never receives it, keeping Story 2.6's pins intact. */
  onUseAsReference?: (view: GenerationView) => void;
  /** Story 3.5: forwarded to the cards in the GALLERY branch only — the
   *  strip (Créer) never receives it, keeping Story 2.6's pins intact. */
  onToggleFavorite?: (view: GenerationView) => void;
  /** Story 3.5: forwarded to the cards in the GALLERY branch only. */
  favoritePendingIds?: ReadonlySet<string>;
  /** Story 3.6: forwarded to the cards in the GALLERY branch only — the
   *  strip (Créer) never receives them, keeping Story 2.6's pins intact. */
  projects?: readonly GenerationProjectOption[];
  onAssignProject?: (view: GenerationView, projectId: string | null) => void;
  assignmentPendingIds?: ReadonlySet<string>;
  /** Story 3.7: forwarded to the cards in the GALLERY branch only — the
   *  strip (Créer) never receives it, keeping Story 2.6's pins intact. */
  onDelete?: (view: GenerationView) => void;
}) {
  // Nothing to restore → nothing rendered (no empty-state noise; the Story
  // 1.5 empty state owns the "no key" case upstream).
  if (views.length === 0) return null;
  return (
    <section aria-label="Vos générations" className="flex flex-col gap-2">
      {variant === "gallery" ? (
        // Gallery geometry (UX-DR3): 3 columns at desktop, collapsing on
        // narrow viewports, 14 px gutters (gap-3.5).
        <ul className={GALLERY_GRID_CLASS}>
          {views.map((view) => (
            <li key={view.id} className="min-w-0">
              <GenerationCard
                view={view}
                variant="gallery"
                onOpenViewer={onOpenViewer}
                onDownload={onDownload}
                onVary={onVary}
                onUseAsReference={onUseAsReference}
                onToggleFavorite={onToggleFavorite}
                favoritePendingIds={favoritePendingIds}
                projects={projects}
                onAssignProject={onAssignProject}
                assignmentPendingIds={assignmentPendingIds}
                onDelete={onDelete}
              />
            </li>
          ))}
        </ul>
      ) : (
        <ul className="flex list-none flex-col gap-2 p-0">
          {views.map((view) => (
            <li key={view.id}>
              <GenerationCard view={view} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
