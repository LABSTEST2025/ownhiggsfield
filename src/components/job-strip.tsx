"use client";

/**
 * Job strip (Story 2.6, UX-DR6 / DESIGN.md §Job strip / EXPERIENCE §4.9): the
 * surface band at the top of Créer's content area — one compact row per
 * queued/running generation (10 px spinner ring / two 3×10 px tertiary bars +
 * « En cours · N s » / « File d'attente » + spaced « type · model » secondary
 * + mono cost right-aligned + tertiary « Annuler »), the overflow as a
 * counter row, and a row click scrolling to (and briefly highlighting) the
 * matching card.
 *
 * The strip is a STATUS ECHO only — it is NOT a live region (no aria-live);
 * the completion/failure toast is the single announcement point. Every value
 * comes from the generations-row views (core `listGenerationViews` — never a
 * provider API read); the elapsed label, the caps and the card anchor id are
 * core helpers/constants. « Annuler » reuses GenerationCancelButton as a
 * STRUCTURAL SIBLING of the row button (no stopPropagation wrapper — clicks
 * on it never reach goToCard); a failed cancel surfaces its inline French
 * role=alert inside the band (accepted residual, Design Notes). The overflow
 * counter is STATE-AWARE: running rows sort first, but a cap can still hide
 * running rows — the counter then says « +N autres tâches » (singular « +1
 * autre tâche »), never a false « en file d'attente » claim about a running
 * job. The highlight uses ONE timer (the prior is cleared before
 * rescheduling) and tracks the prior highlighted card: navigating to a
 * DIFFERENT card within the window removes the prior card's ring immediately
 * instead of leaving it stuck until reload.
 */
import { useEffect, useRef } from "react";

import {
  CARD_HIGHLIGHT_MS,
  JOB_STRIP_MAX_ROWS,
  generationCardAnchorId,
  generationStateLabel,
  isTerminalStatus,
  kindLabel,
  runningElapsedLabel,
  type GenerationView,
} from "@/core/jobs/generation";

import { GenerationCancelButton } from "@/components/generation-cancel-button";

const SPINNER_CLASS =
  "size-2.5 shrink-0 animate-spin rounded-full border-2 border-status-running border-t-transparent motion-reduce:animate-none";
const QUEUE_BARS_CLASS = "h-2.5 w-[3px] bg-text-tertiary";
const ROW_CLASS = "flex items-center gap-2 border-b border-border px-3 py-2 last:border-b-0";

/**
 * Strip ordering: running rows first (elapsed order — oldest run first),
 * then queued; the JOB_STRIP_MAX_ROWS cap hides only the tail (state-aware
 * counter below — the tail is queued under `localConcurrency: 10`, but a
 * running burst can overflow the cap on its own).
 */
export function stripRows(views: readonly GenerationView[]): GenerationView[] {
  const active = views.filter((view) => !isTerminalStatus(view.status));
  const running = active
    .filter((view) => view.status === "running")
    .sort((a, b) => (a.startedAt ?? a.createdAt).localeCompare(b.startedAt ?? b.createdAt));
  const queued = active.filter((view) => view.status === "queued");
  return [...running, ...queued];
}

/**
 * The state-aware overflow label: never call a hidden RUNNING row queued,
 * and French-correct — « +1 autre tâche » singular, « +N autres tâches »
 * plural for a non-queued tail.
 */
export function overflowLabel(hidden: readonly GenerationView[]): string {
  const allQueued = hidden.every((view) => view.status === "queued");
  const noun = allQueued
    ? "en file d'attente"
    : hidden.length === 1
      ? "autre tâche"
      : "autres tâches";
  return `+${hidden.length} ${noun}`;
}

export function JobStrip({ views }: { views: readonly GenerationView[] }) {
  // ONE highlight timer: a re-click clears the prior removal before
  // rescheduling (stale timers must never strip the ring early).
  const highlightTimer = useRef<number | null>(null);
  // The card currently wearing the ring — navigating to a DIFFERENT card
  // removes its ring at once (its timer is about to be rescheduled for the
  // new card, which would otherwise leave the old ring stuck until reload).
  const highlightedCard = useRef<HTMLElement | null>(null);
  // Unmount clears the pending highlight removal (no stray timer on a dead card).
  useEffect(
    () => () => {
      if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current);
    },
    [],
  );

  const rows = stripRows(views);
  // No active job → no band (no empty-state noise on a quiet Créer).
  if (rows.length === 0) return null;
  const visible = rows.slice(0, JOB_STRIP_MAX_ROWS);
  const hidden = rows.slice(JOB_STRIP_MAX_ROWS);

  /** Navigate-to-card: smooth scroll (auto under reduced motion) + a brief
      accent ring removed after CARD_HIGHLIGHT_MS. */
  const goToCard = (id: string) => {
    const card = document.getElementById(generationCardAnchorId(id));
    if (card === null) return;
    if (highlightedCard.current !== null && highlightedCard.current !== card) {
      highlightedCard.current.classList.remove("generation-card-highlight");
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    card.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
    card.classList.add("generation-card-highlight");
    highlightedCard.current = card;
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current);
    highlightTimer.current = window.setTimeout(() => {
      card.classList.remove("generation-card-highlight");
      highlightedCard.current = null;
      highlightTimer.current = null;
    }, CARD_HIGHLIGHT_MS);
  };

  return (
    <section aria-label="Suivi des générations en cours" className="border-b border-border">
      <ul className="m-0 flex list-none flex-col p-0">
        {visible.map((view) => (
          <li key={view.id} className={ROW_CLASS}>
            <button
              type="button"
              onClick={() => goToCard(view.id)}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left text-xs"
            >
              {view.status === "running" ? (
                <span aria-hidden="true" className={SPINNER_CLASS} />
              ) : (
                <span aria-hidden="true" className="flex shrink-0 gap-[2px]">
                  <span className={QUEUE_BARS_CLASS} />
                  <span className={QUEUE_BARS_CLASS} />
                </span>
              )}
              {/* Server and client clocks differ by < 1 s at hydration — the
                  seconds drift is not announced or stateful, suppress it. */}
              <span suppressHydrationWarning className="shrink-0 text-text">
                {view.status === "running"
                  ? // The per-render clock read feeds a display-only elapsed
                    // label (the strip re-renders on every poll adoption) —
                    // no state, no scheduling, nothing reactive depends on it.
                    // eslint-disable-next-line react-hooks/purity
                    runningElapsedLabel(view.startedAt, Date.now())
                  : generationStateLabel(view.status)}
              </span>
              {/* Spaced « type · model » — a structured accessible name. */}
              <span className="min-w-0 truncate text-text-tertiary">
                {kindLabel(view.kind)} · {view.modelLabel}
              </span>
              <span className="ml-auto shrink-0 font-mono text-xs text-text">
                {view.moneyLabel}
              </span>
            </button>
            {/* The row's tertiary « Annuler » (same action as the card's) —
                a structural sibling: its clicks never reach goToCard. */}
            <GenerationCancelButton generationId={view.id} />
          </li>
        ))}
        {hidden.length > 0 && (
          <li className="px-3 py-2 text-xs text-text-tertiary">{overflowLabel(hidden)}</li>
        )}
      </ul>
    </section>
  );
}
