"use client";

/**
 * Story 3.2 — the fullscreen dossier viewer (UX-DR10/UX-DR11) and the
 * Bibliothèque client host. `GenerationGallery` owns the client boundary
 * (the « Voir » action lives inside GenerationCard, so the client must own
 * the grid on Bibliothèque — Créer keeps its server-rendered strip,
 * byte-identical) and opens the overlay when a completed card's real
 * « Voir » button fires.
 *
 * The overlay fetches the dossier ONCE on open (GET /api/generations/[id] —
 * the dossier's per-request signed URLs are minted by that request, AD-9:
 * never embedded in the page payload) and renders: media ~⅔ left (video
 * keeps native controls, nothing autoplays), a fixed 380 px record panel in
 * the order media → actions → parameters — full prompt, model, mono seed
 * (only when the row carries one), schema-labeled parameters, slot-labeled
 * reference thumbnails, the cost block through the core money mapping and
 * the core duration label. The four outline actions are Tab-reachable
 * `aria-disabled` (behaviors owned by Stories 3.3/3.4) and the
 * « Échap pour fermer » hint is visible. Focus management (UX-DR11): opening
 * moves focus into the overlay, focus is trapped while open, Escape closes
 * and returns focus to the originating card anchor. Copy is hardcoded
 * French; numbers render mono; `prefers-reduced-motion` is honored.
 *
 * Story 3.3 wires the « Télécharger » action: the gallery host owns the
 * download handler (one hidden-iframe navigation to the server-minted
 * download route per output, FR-13/AD-9) and the ONE « Téléchargement lancé »
 * toast (UX-DR12, role="status"); the overlay's outline action becomes a real
 * button working from the card's own outputs — before/without the detail
 * fetch. The Créer strip is untouched (no host there).
 *
 * Story 3.4 makes the viewer the reproduction cockpit: the host owns the
 * « Variation » handler (one varyGenerationAction call, a distinct
 * « Variation lancé » role="status" toast and a server refresh) plus the two
 * navigations — Réutiliser → `/creer?reuse=<id>`, Utiliser comme référence →
 * `/creer?reference=<id>`. The overlay's three deferred outline actions
 * become real buttons (« Utiliser comme référence » only when the card's
 * FIRST output is an image); a failed variation surfaces the action's French
 * message via a role="alert" toast.
 *
 * Story 3.5 wires the meta row's ★ toggle: the host owns `toggleFavoriteView`
 * (ONE toggleGenerationFavoriteAction call with the flipped value — free and
 * reversible, NO in-flight re-entrancy guard unlike Variation's billing —
 * then `router.refresh()`, the house idiom: no client-owned favorite state,
 * no optimistic write) plus the per-card pending ids forwarded to the grid
 * (that card's button renders `disabled` while its toggle is in flight). A
 * failure surfaces the action's French message via the role="alert" toast;
 * success is toast-free (the refreshed ★/☆ IS the confirmation). The viewer
 * overlay is untouched — favorites render on the gallery cards only.
 *
 * Story 3.6 wires the project assignment from BOTH surfaces: the host owns
 * `assignProjectView` (ONE assignGenerationProjectAction call, per-view
 * pending ids forwarded to the grid and the overlay, `router.refresh()` —
 * the toggleFavoriteView idiom: no optimistic write, no client-owned
 * membership state, NO toast on success, the refreshed select IS the
 * confirmation) and the gallery cards' meta row gains the compact select
 * (the grid's deferred-control pattern). The overlay's record panel gains
 * the same labeled select fed by `detail.projectId`. A failure surfaces the
 * action's French message via the role="alert" toast.
 *
 * Story 3.7 wires the cancelable deletion (FR-13/UX-DR12/UX-DR20): the host
 * owns the CLIENT grace-window state machine — « Supprimer » (card chip on
 * terminal cards, viewer action) hides the card IMMEDIATELY and pushes a
 * persisted `deletion` toast carrying the « Annuler » accent text-button;
 * during DELETE_GRACE_MS NOTHING is purged (no server call — « Annuler » is
 * a pure client restore, and a navigation mid-window aborts the deletion,
 * the fail-safe outcome). On expiry ONE deleteGenerationAction finalizes
 * (row first, then best-effort output-object deletes server-side) and the
 * host refreshes; a failure restores the card + a French role="alert" toast
 * — the record is never silently lost. When the last visible card hides,
 * the « Bibliothèque vide » empty state renders client-side with the SAME
 * copy/CTA as the page's pinned server state (UX-DR13).
 *
 * Story 7.2 clamps the record panel's fixed width with `max-w-full`: below
 * the ~412 px viewport threshold (380 px panel + 2×16 px `p-4`) the panel
 * overflowed the vertically-scrolling `p-4 sm:p-6` container's content box
 * and the right edge — the action bar's rightmost actions — was clipped
 * (UX-DR22). CSS `max-width` beats `width`, so every width that affords
 * 380 px renders identically (no existing pin needs re-pinning, NFR-4);
 * `shrink-0` stays because in the `lg:` flex-row the media pane's
 * `min-w-0 flex-1` already absorbs pressure. The action bar itself is
 * untouched — it already wraps (`flex flex-wrap justify-center gap-2`), and
 * its widest action fits even the ~256 px content width it gets at a 320 px
 * viewport (288 px clamped panel minus the panel's own 2×16 px `p-4`).
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";

import type { GenerationDetailView, GenerationView } from "@/core/jobs/generation";
import { generationCardAnchorId } from "@/core/jobs/generation";

import {
  assignGenerationProjectAction,
  deleteGenerationAction,
  toggleGenerationFavoriteAction,
  varyGenerationAction,
} from "@/app/actions/generations";
import type { GenerationProjectOption } from "@/components/generation-grid";
import { GenerationGrid } from "@/components/generation-grid";
import { EmptyState } from "@/components/empty-state";
import {
  LIBRARY_EMPTY_CTA,
  LIBRARY_EMPTY_LINE,
  LIBRARY_EMPTY_TITLE,
} from "@/components/library-empty-state";
import { ToastViewport, useToasts } from "@/components/toast";

/** The viewer's deferred outline actions — visible, Tab-reachable, inert
 *  until their story wires them (aria-disabled deferred pattern). Story 3.7
 *  appends « Supprimer », real ONLY when the host provides `onDelete`. */
const VIEWER_ACTION_LABELS = [
  "Réutiliser les paramètres",
  "Variation",
  "Télécharger",
  "Utiliser comme référence",
  "Supprimer",
] as const;

const DETAIL_FETCH_ERROR_MESSAGE =
  "Le dossier de la génération n'a pas pu être chargé. Fermez puis rouvrez la visionneuse.";

const DOWNLOAD_TOAST_TITLE = "Téléchargement lancé";
/** Story 3.4: the variation confirmation (distinct « Variation » toast kind). */
const VARIATION_TOAST_TITLE = "Variation lancée";
/** Story 3.4: the variation failure toast (the action's French copy, or this). */
const VARIATION_FAILURE_FALLBACK = "La variation a échoué. Réessayez dans un instant.";
/** Story 3.5: the favorite failure toast (the action's French copy, or this). */
const FAVORITE_FAILURE_FALLBACK = "Le favori n'a pas pu être enregistré. Réessayez dans un instant.";
/** Story 3.6: the assignment failure toast (the action's French copy, or this). */
const ASSIGNMENT_FAILURE_FALLBACK =
  "L'affectation au projet a échoué. Réessayez dans un instant.";
/** Story 3.6: the record panel's project select (the card's labeled select twin). */
const PROJECT_SELECT_CLASS =
  "rounded-control border border-border bg-raised px-2 py-1 text-xs text-text";
/** Story 3.7: the persisted deletion toast's title (host-dismissed). */
const DELETION_TOAST_TITLE = "Suppression de la génération";
/** Story 3.7: the deletion failure toast (the action's French copy, or this). */
const DELETION_FAILURE_FALLBACK = "La suppression a échoué. Réessayez dans un instant.";
/** Story 3.7: the client grace window (ms) — the card is hidden and the
 *  « Annuler » affordance lives exactly this long; NOTHING is purged during
 *  the window (no server call at all). Client state deliberately: a closed
 *  tab or a navigation mid-window aborts the deletion (fail-safe). */
export const DELETE_GRACE_MS = 7_000;
/** Reaping delay of a download iframe: long enough for the signed-URL
 *  download to have started, short enough not to leak frames. */
const DOWNLOAD_IFRAME_TTL_MS = 60_000;
/** Stagger between consecutive automatic-download navigations: browsers'
 *  multiple-automatic-download policies (Chrome's permission prompt, Safari's
 *  silent drops) lose outputs 2..N when N iframes navigate simultaneously. */
export const DOWNLOAD_STAGGER_MS = 300;

/**
 * THE one download trigger (Story 3.3, UX-DR12): a HIDDEN-IFRAME navigation
 * to the download route for one output — never `window.location` (a 404 JSON
 * must never replace the page) and never a cross-origin `fetch` of the
 * presigned URL (the private bucket has no CORS). The route 302s to a fresh
 * per-request signed URL whose disposition names the downloaded file.
 */
export function triggerGenerationDownload(generationId: string, outputIndex: number): void {
  const frame = document.createElement("iframe");
  frame.style.display = "none";
  frame.setAttribute("aria-hidden", "true");
  frame.src = `/api/generations/${generationId}/download?output=${outputIndex}`;
  document.body.appendChild(frame);
  // The navigation starts immediately; the frame is reaped after its TTL.
  setTimeout(() => frame.remove(), DOWNLOAD_IFRAME_TTL_MS);
}

const ACTION_CLASS =
  "rounded-control border border-border-interactive bg-raised px-2 py-1 text-xs text-text";
const SECTION_LABEL_CLASS = "text-xs text-text-tertiary";
const MEDIA_CLASS = "max-h-[70vh] w-auto rounded-control";

function ViewerOverlay({
  view,
  onClose,
  onDownload,
  onVary,
  onReuse,
  onUseAsReference,
  projects,
  onAssignProject,
  assignmentPending,
  detailRefreshNonce,
  onDelete,
}: {
  view: GenerationView;
  onClose: () => void;
  /** Story 3.3: the gallery host's download handler — the « Télécharger »
   *  outline action works from the card's own outputs, before/without the
   *  detail fetch. */
  onDownload: (view: GenerationView) => void;
  /** Story 3.4: the gallery host's variation handler — « Variation » is a
   *  real button (the card IS completed here). */
  onVary: (view: GenerationView) => void;
  /** Story 3.4: the gallery host's Réutiliser navigation — always real. */
  onReuse: (view: GenerationView) => void;
  /** Story 3.4: the gallery host's use-as-reference navigation — real ONLY
   *  when the card's FIRST output is an image (a video-only card keeps the
   *  chip aria-disabled; UX-DR8 slots accept images only). */
  onUseAsReference: (view: GenerationView) => void;
  /** Story 3.6 (gallery host only): the operator's projects — the record
   *  panel's labeled select options; the value is fed by detail.projectId. */
  projects?: readonly GenerationProjectOption[];
  /** Story 3.6 (gallery host only): the assignment trigger — the select is
   *  real when the host provides it. */
  onAssignProject?: (view: GenerationView, projectId: string | null) => void;
  /** Story 3.6 (gallery host only): whether THIS view's assignment is
   *  in-flight — the select renders `disabled` meanwhile. */
  assignmentPending?: boolean;
  /** Story 3.6 (review patch): bumped by the host after EVERY successful
   *  assignment — included in the detail fetch effect's deps so the record
   *  panel re-reads the dossier (and its `detail.projectId`) instead of
   *  showing the stale pre-assignment membership. */
  detailRefreshNonce?: number;
  /** Story 3.7 (gallery host only): the deletion trigger — « Supprimer »
   *  becomes a REAL button that closes the overlay and hands the view to
   *  the host's grace-window machine. Undefined: the action stays the
   *  aria-disabled deferred control (the deferred-control pattern). */
  onDelete?: (view: GenerationView) => void;
}) {
  const [detail, setDetail] = useState<GenerationDetailView | null>(null);
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Fetch-on-open: exactly ONE request per open (the gallery page payload
  // never embeds dossiers — the signed URLs of THIS dossier are minted by
  // this request, AD-9). The overlay mounts fresh per open (the host
  // unmounts it on close), so the null initial state is the reset. A failure
  // leaves the media visible (rendered from the card's already-signed URLs)
  // and the viewer closable.
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/generations/${view.id}`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`detail ${response.status}`);
        return (await response.json()) as GenerationDetailView;
      })
      .then((loaded) => {
        if (!cancelled) setDetail(loaded);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [view.id, detailRefreshNonce]);

  // UX-DR11: opening moves focus into the overlay (the media/actions container).
  useEffect(() => {
    containerRef.current?.focus();
  }, []);

  // UX-DR11: Escape closes from anywhere (focus is trapped inside).
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // The dimmed grid must not scroll under the fullscreen overlay: body scroll
  // is locked while mounted, restored to its previous value on unmount.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  // Focus trap (UX-DR11): Tab cycles within the overlay only.
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const container = containerRef.current;
    if (container === null) return;
    // `video[controls]` is focusable too — it joins the cycle so a Tab from
    // the media stays inside the overlay in BOTH directions.
    const elements = Array.from(
      container.querySelectorAll<HTMLElement>(
        "a[href], button:not([disabled]), video[controls], [tabindex]:not([tabindex='-1'])",
      ),
    );
    if (elements.length === 0) return;
    const first = elements[0]!;
    const last = elements[elements.length - 1]!;
    const active = document.activeElement;
    const inside = active instanceof HTMLElement && container.contains(active);
    // The initially focused dialog container is inside but NOT in the list
    // (tabindex=-1): Shift+Tab from it must wrap to the last element, never
    // escape to the page behind.
    const listed = elements.includes(active as HTMLElement);
    if (event.shiftKey) {
      if (!inside || active === first || !listed) {
        event.preventDefault();
        last.focus();
      }
      return;
    }
    if (!inside || active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  // The card's already-signed URLs render the media instantly while the
  // panel loads; a loaded dossier serves its FRESHLY minted URLs instead
  // (the card's short-TTL URLs may have aged during a late open) — unless
  // the dossier's own mints ALL failed (storage outage between open and
  // fetch): the card's working URLs stay, the media area never goes blank.
  const outputs = detail && detail.outputs.length > 0 ? detail.outputs : view.outputs;
  const isVideo = (contentType: string) =>
    view.kind === "video" || contentType.startsWith("video/");

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Dossier — ${view.modelLabel}`}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-50 flex flex-col gap-3 overflow-y-auto bg-app/90 p-4 motion-reduce:transition-none sm:p-6 lg:flex-row lg:items-start"
    >
      {/* Media ~⅔ left (the record panel is fixed 380 px right). */}
      <div className="flex min-w-0 flex-1 items-center justify-center rounded-panel p-2">
        {outputs.map((output, index) =>
          isVideo(output.contentType) ? (
            <video key={output.url || index} controls src={output.url} className={MEDIA_CLASS} />
          ) : (
            /* Local signed URLs: next/image optimization does not apply to
               presigned GETs (nothing to optimize server-side). */
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={output.url || index}
              src={output.url}
              alt={
                outputs.length > 1
                  ? `Résultat ${index + 1} — ${view.modelLabel}`
                  : `Résultat — ${view.modelLabel}`
              }
              className={MEDIA_CLASS}
            />
          ),
        )}
      </div>
      <aside className="flex w-[380px] max-w-full shrink-0 flex-col gap-3 rounded-panel border border-border bg-surface p-4">
        {/* The pointer close affordance (review pass): Escape alone leaves a
            mouse-only operator trapped in the fullscreen overlay. */}
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className={ACTION_CLASS}>
            Fermer
          </button>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          {VIEWER_ACTION_LABELS.map((label) => {
            /* Stories 3.3/3.4: « Télécharger », « Réutiliser les paramètres »
               and « Variation » are real buttons (the card IS completed with
               outputs here — ViewerOverlay opens only on completed cards);
               « Utiliser comme référence » is real ONLY when the card
               carries an image/* output (the FIRST image — a video-only or
               imageless card keeps it deferred). Story 3.7: « Supprimer »
               is real when the host provides `onDelete` (the viewer opens
               only on terminal cards). The rest stay the aria-disabled
               deferred controls. */
            const isReal =
              label === "Télécharger" ||
              label === "Réutiliser les paramètres" ||
              label === "Variation" ||
              (label === "Utiliser comme référence" &&
                view.outputs.some((output) => output.contentType.startsWith("image/"))) ||
              (label === "Supprimer" && onDelete !== undefined);
            if (!isReal) {
              return (
                <button key={label} type="button" aria-disabled="true" className={ACTION_CLASS}>
                  {label}
                </button>
              );
            }
            return (
              <button
                key={label}
                type="button"
                className={ACTION_CLASS}
                onClick={() => {
                  if (label === "Télécharger") onDownload(view);
                  else if (label === "Réutiliser les paramètres") onReuse(view);
                  else if (label === "Variation") onVary(view);
                  else if (label === "Supprimer") onDelete!(view);
                  else onUseAsReference(view);
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
        {/* Story 3.6: the record panel's project select — the card's meta-row
            select twin, rendered once the dossier is loaded (its value is
            fed by detail.projectId). Choosing another project MOVES the row;
            « Sans projet » detaches it. */}
        {detail !== null && onAssignProject !== undefined && projects !== undefined && projects.length > 0 && (
          <section className="flex flex-col gap-1">
            <h2 className={SECTION_LABEL_CLASS}>Projet</h2>
            <select
              key={detail.projectId ?? ""}
              aria-label="Projet"
              defaultValue={detail.projectId ?? ""}
              disabled={assignmentPending ?? false}
              className={PROJECT_SELECT_CLASS}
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
          </section>
        )}
        {failed ? (
          <p role="alert" className="flex items-center gap-1.5 text-xs text-status-warning">
            <span aria-hidden="true">⚠</span>
            <span>{DETAIL_FETCH_ERROR_MESSAGE}</span>
          </p>
        ) : detail === null ? (
          /* Static skeleton while the dossier loads (no shimmer — the pulse
             is exclusive to running jobs). */
          <div aria-hidden="true" className="flex flex-col gap-2">
            <div className="h-4 w-3/4 rounded-control bg-raised" />
            <div className="h-4 w-1/2 rounded-control bg-raised" />
            <div className="h-20 w-full rounded-control bg-raised" />
          </div>
        ) : (
          <>
            <section className="flex flex-col gap-1">
              <h2 className={SECTION_LABEL_CLASS}>Prompt</h2>
              <p className="whitespace-pre-wrap text-sm text-text">{detail.prompt}</p>
            </section>
            <section className="flex flex-col gap-1">
              <h2 className={SECTION_LABEL_CLASS}>Modèle</h2>
              <p className="text-sm text-text">{detail.modelLabel}</p>
            </section>
            {detail.seed !== null && (
              <section className="flex flex-col gap-1">
                <h2 className={SECTION_LABEL_CLASS}>Seed</h2>
                <p className="font-mono text-sm text-text">{detail.seed}</p>
              </section>
            )}
            <section className="flex flex-col gap-1">
              <h2 className={SECTION_LABEL_CLASS}>Paramètres</h2>
              {detail.parameters.length > 0 ? (
                <ul className="flex list-none flex-col gap-1 p-0">
                  {detail.parameters.map((parameter) => (
                    <li
                      key={parameter.label}
                      className="flex items-baseline justify-between gap-2 text-sm"
                    >
                      <span className="text-text-secondary">{parameter.label}</span>
                      <span className="font-mono text-text">{parameter.value}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-text-tertiary">Aucun paramètre.</p>
              )}
            </section>
            <section className="flex flex-col gap-1">
              <h2 className={SECTION_LABEL_CLASS}>Références</h2>
              {detail.references.length > 0 ? (
                <ul className="flex list-none flex-wrap gap-2 p-0">
                  {detail.references.map((reference) => (
                    <li key={reference.url} className="flex flex-col items-center gap-1">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={reference.url}
                        alt={reference.slotLabel}
                        className="size-16 rounded-control object-cover"
                      />
                      <span className="text-xs text-text-tertiary">{reference.slotLabel}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-text-tertiary">Aucune référence.</p>
              )}
            </section>
            <section className="flex flex-col gap-1">
              {detail.realCost !== null || detail.moneyEstimated ? (
                <>
                  <h2 className={SECTION_LABEL_CLASS}>
                    {detail.moneyEstimated ? "Coût estimé" : "Coût réel"}
                  </h2>
                  <p className="flex items-baseline gap-2">
                    <span className="font-mono text-sm text-text">{detail.moneyLabel}</span>
                    {detail.moneyEstimated && (
                      <span className="rounded-control border border-border px-1.5 py-0.5 text-xs text-text-tertiary">
                        estimé
                      </span>
                    )}
                  </p>
                </>
              ) : (
                /* No figure to display (determination pending, « Remboursé »)
                   — the core mapping's copy, verbatim. */
                <p className="font-mono text-sm text-text">{detail.moneyLabel}</p>
              )}
            </section>
            {detail.durationLabel !== null && (
              <section className="flex flex-col gap-1">
                <h2 className={SECTION_LABEL_CLASS}>Durée</h2>
                <p className="font-mono text-sm text-text">{detail.durationLabel}</p>
              </section>
            )}
          </>
        )}
        <p className="mt-auto text-xs text-text-tertiary">Échap pour fermer</p>
      </aside>
    </div>
  );
}

/**
 * The Bibliothèque client host: the serializable views render through the
 * SAME GenerationGrid (gallery variant) and a completed card's « Voir »
 * button opens the dossier overlay. Escape returns focus to the originating
 * card via its `generationCardAnchorId` anchor (UX-DR11). Story 3.3: the host
 * also owns the download handler — one hidden-iframe navigation per output
 * (each re-mints a fresh per-request signed URL server-side, AD-9) and ONE
 * « Téléchargement lancé » toast per click (UX-DR12, role="status" via the
 * aria-live viewport — the ToastViewport idiom of generation-live).
 */
export function GenerationGallery({
  views,
  projects,
}: {
  views: readonly GenerationView[];
  /** Story 3.6: the operator's one-level projects — forwarded to the grid
   *  (the cards' meta-row select) and the overlay (the record panel's
   *  select); undefined on surfaces without assignment (none today). */
  projects?: readonly GenerationProjectOption[];
}) {
  const { toasts, push, dismiss } = useToasts();
  const router = useRouter();
  const [openView, setOpenView] = useState<GenerationView | null>(null);
  const closeViewer = () => {
    const anchorId = openView !== null ? generationCardAnchorId(openView.id) : null;
    setOpenView(null);
    if (anchorId !== null) document.getElementById(anchorId)?.focus();
  };
  const downloadView = (view: GenerationView) => {
    // One navigation per output, DOWNLOAD_STAGGER_MS apart — browsers'
    // multiple-automatic-download policies silently drop simultaneous
    // navigations. ONE toast per click, whatever the output count.
    view.outputs.forEach((_, index) => {
      setTimeout(() => triggerGenerationDownload(view.id, index), index * DOWNLOAD_STAGGER_MS);
    });
    push("download", DOWNLOAD_TOAST_TITLE);
  };
  // Story 3.4: ONE server-action call enqueues the varied row; success
  // announces via the distinct « Variation » toast and refreshes the server
  // grid; a failure surfaces the action's French message (role="alert").
  // The in-flight ref ignores re-entrant clicks (double-click on the card
  // chip or the overlay action must never enqueue TWO billed rows — the
  // relaunch button's `disabled={pending}` idiom, ref-shaped for a shared
  // handler). The catch branch is the network-crash path (review pin).
  const varyInFlightRef = useRef(false);
  const varyView = (view: GenerationView) => {
    if (varyInFlightRef.current) return;
    varyInFlightRef.current = true;
    varyGenerationAction(view.id)
      .then((result) => {
        if (result.ok) {
          push("variation", VARIATION_TOAST_TITLE);
          router.refresh();
        } else {
          push("job-error", result.error ?? VARIATION_FAILURE_FALLBACK);
        }
      })
      .catch(() => push("job-error", VARIATION_FAILURE_FALLBACK))
      .finally(() => {
        varyInFlightRef.current = false;
      });
  };
  // Story 3.4: the two navigations ride the Créer page's searchParams seam
  // (the server page prefills through the core reads — no client fetch).
  const reuseView = (view: GenerationView) => {
    router.push(`/creer?reuse=${view.id}`);
  };
  const useAsReferenceView = (view: GenerationView) => {
    router.push(`/creer?reference=${view.id}`);
  };
  // Story 3.5: ONE server-action call persists the flipped favorite, then
  // `router.refresh()` re-derives the grid from a fresh server read (the URL
  // filter state rides along — AD-5). No optimistic write, no client-owned
  // favorite state; no in-flight guard (the toggle is free and reversible —
  // a double-click converges), only the per-card pending ids that disable
  // THAT card's button while its toggle is in flight. A failure surfaces the
  // action's French message (role="alert"); success is toast-free.
  const [favoritePendingIds, setFavoritePendingIds] = useState<ReadonlySet<string>>(new Set());
  const toggleFavoriteView = (view: GenerationView) => {
    setFavoritePendingIds((previous) => new Set(previous).add(view.id));
    toggleGenerationFavoriteAction(view.id, !view.favorite)
      .then((result) => {
        if (result.ok) {
          router.refresh();
        } else {
          push("job-error", result.error ?? FAVORITE_FAILURE_FALLBACK);
        }
      })
      .catch(() => push("job-error", FAVORITE_FAILURE_FALLBACK))
      .finally(() => {
        setFavoritePendingIds((previous) => {
          const next = new Set(previous);
          next.delete(view.id);
          return next;
        });
      });
  };
  // Story 3.6: ONE server-action call persists the assignment (a non-null id
  // MOVES the row, null detaches it), then `router.refresh()` re-derives the
  // grid from a fresh server read. No optimistic write, no client-owned
  // membership state; only the per-view pending ids that disable THAT view's
  // select while its assignment is in flight. Success is toast-free (the
  // refreshed select IS the confirmation); a failure surfaces the action's
  // French message (role="alert").
  // Review patch: the SUCCESS branch also bumps `detailRefreshNonce` — the
  // overlay's dossier read (deps `[view.id]` alone) would otherwise keep the
  // record panel's select on the stale pre-assignment membership. The
  // FAILURE branch refreshes too: the uncontrolled selects (`defaultValue`)
  // re-mount from the persisted row instead of displaying a value that was
  // never written.
  const [assignmentPendingIds, setAssignmentPendingIds] = useState<ReadonlySet<string>>(new Set());
  const [detailRefreshNonce, setDetailRefreshNonce] = useState(0);
  const assignProjectView = (view: GenerationView, projectId: string | null) => {
    setAssignmentPendingIds((previous) => new Set(previous).add(view.id));
    assignGenerationProjectAction(view.id, projectId)
      .then((result) => {
        if (result.ok) {
          setDetailRefreshNonce((nonce) => nonce + 1);
          router.refresh();
        } else {
          router.refresh();
          push("job-error", result.error ?? ASSIGNMENT_FAILURE_FALLBACK);
        }
      })
      .catch(() => {
        router.refresh();
        push("job-error", ASSIGNMENT_FAILURE_FALLBACK);
      })
      .finally(() => {
        setAssignmentPendingIds((previous) => {
          const next = new Set(previous);
          next.delete(view.id);
          return next;
        });
      });
  };
  // Story 3.7 — the CLIENT grace-window deletion machine: hiding a card
  //  purges NOTHING (no server call during the window — « Annuler » is a
  //  pure client restore). One grace timer + one persisted toast per hidden
  //  id; expiry finalizes through ONE deleteGenerationAction, a failure
  //  restores the card with a French role="alert" toast. Unmount (tab
  //  close, navigation) clears every timer — an interrupted grace NEVER
  //  destroys the artifact (the fail-safe outcome).
  const [hiddenViewIds, setHiddenViewIds] = useState<ReadonlySet<string>>(new Set());
  const graceRef = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; toastId: string }>());
  useEffect(() => {
    const pending = graceRef.current;
    return () => {
      for (const { timer } of pending.values()) clearTimeout(timer);
      pending.clear();
    };
  }, []);
  const restoreHiddenView = (id: string) => {
    setHiddenViewIds((previous) => {
      if (!previous.has(id)) return previous;
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
  };
  const annulDeletion = (id: string) => {
    const pending = graceRef.current.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    graceRef.current.delete(id);
    dismiss(pending.toastId);
    restoreHiddenView(id);
    // NO server call: the record was never touched.
  };
  const finalizeDeletion = (id: string) => {
    const pending = graceRef.current.get(id);
    if (!pending) return;
    graceRef.current.delete(id);
    // The toast dies WITH the grace window (review fix): a « Annuler » click
    // after the timer fired would otherwise hit a dead affordance during the
    // in-flight finalize — silently swallowed while the deletion proceeds.
    // The failure branches below restore the card + surface the French alert.
    dismiss(pending.toastId);
    deleteGenerationAction(id)
      .then((result) => {
        if (result.ok) {
          // Spend totals re-derive from the remaining rows (AD-5).
          router.refresh();
        } else {
          // The record is never silently lost: the card returns + French alert.
          restoreHiddenView(id);
          push("job-error", result.error ?? DELETION_FAILURE_FALLBACK);
        }
      })
      .catch(() => {
        restoreHiddenView(id);
        push("job-error", DELETION_FAILURE_FALLBACK);
      });
  };
  const deleteView = (view: GenerationView) => {
    // One grace window per card: a second « Supprimer » on an already
    // hidden card is a no-op (the chip is gone from the grid anyway).
    if (graceRef.current.has(view.id)) return;
    // Deleting from the viewer closes the overlay AND hides the card.
    if (openView?.id === view.id) closeViewer();
    setHiddenViewIds((previous) => new Set(previous).add(view.id));
    const toastId = push(
      "deletion",
      DELETION_TOAST_TITLE,
      // Two simultaneous deletions must stay attributable: the card's prompt
      // excerpt is the per-card context (review fix).
      view.promptExcerpt,
      {
        // The 6 s auto-dismiss would kill the « Annuler » affordance
        // mid-window — the toast persists until the host dismisses it
        // (cancel, finalize, or failure).
        persist: true,
        action: { label: "Annuler", onAction: () => annulDeletion(view.id) },
      },
    );
    const timer = setTimeout(() => {
      void finalizeDeletion(view.id);
    }, DELETE_GRACE_MS);
    graceRef.current.set(view.id, { timer, toastId });
  };
  // Hidden cards leave the grid — and when EVERY visible card hides, the
  // « Bibliothèque vide » empty state renders client-side with the SAME
  // copy/CTA as the page's pinned server state (UX-DR13).
  const visibleViews = views.filter((view) => !hiddenViewIds.has(view.id));
  return (
    <>
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
      {views.length > 0 && visibleViews.length === 0 ? (
        <EmptyState
          title={LIBRARY_EMPTY_TITLE}
          line={LIBRARY_EMPTY_LINE}
          cta={LIBRARY_EMPTY_CTA}
        />
      ) : (
        <GenerationGrid
          views={visibleViews}
          variant="gallery"
          onOpenViewer={setOpenView}
          onDownload={downloadView}
          onVary={varyView}
          onUseAsReference={useAsReferenceView}
          onToggleFavorite={toggleFavoriteView}
          favoritePendingIds={favoritePendingIds}
          projects={projects}
          onAssignProject={assignProjectView}
          assignmentPendingIds={assignmentPendingIds}
          onDelete={deleteView}
        />
      )}
      {openView !== null && (
        <ViewerOverlay
          view={openView}
          onClose={closeViewer}
          onDownload={downloadView}
          onVary={varyView}
          onReuse={reuseView}
          onUseAsReference={useAsReferenceView}
          projects={projects}
          onAssignProject={assignProjectView}
          assignmentPending={assignmentPendingIds.has(openView.id)}
          detailRefreshNonce={detailRefreshNonce}
          onDelete={deleteView}
        />
      )}
    </>
  );
}
