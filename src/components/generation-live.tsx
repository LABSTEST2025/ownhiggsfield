"use client";

/**
 * GenerationLive (Story 2.6): the client owner of liveness on Créer. Takes the
 * server-rendered `views` as its initial state (page-load restore is static
 * and silent), syncs when the props change (a `router.refresh()` from the
 * launch/cancel actions lands here), polls /api/generations — the generations
 * ROWS through core `listGenerationViews`, never a provider API (AD-4) — every
 * `UI_POLL_INTERVAL_MS`, and diffs statuses: a terminal transition while the
 * tab is open pushes exactly one toast (role="status" completion — distinct
 * for video — or role="alert" failure; key_invalid uses the key-error
 * treatment). The poll baseline starts AT the server render, so states
 * already visible at mount announce never; a poll/401/network error degrades
 * to a silent retry next tick. An IN-FLIGHT GUARD skips a tick while a fetch
 * is unresolved, and a poll started before a props adoption is DISCARDED —
 * a slow/overlapping response can never revert adopted state.
 *
 * Composition = the tab-order floor (UX-DR18): ToastViewport + JobStrip render
 * ABOVE the composer (this component's `children` — chips → slots → prompt →
 * Generate), the grid renders BELOW. The strip is NEVER after the composer.
 * Neither the strip nor the grid is a live region.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import {
  UI_POLL_INTERVAL_MS,
  isTerminalStatus,
  type GenerationView,
} from "@/core/jobs/generation";

import { GenerationGrid } from "@/components/generation-grid";
import { JobStrip } from "@/components/job-strip";
import { ToastViewport, useToasts } from "@/components/toast";

/** A toast to push (id assigned by the hook at push time). */
interface ToastDraft {
  kind: "job-success" | "key-error" | "job-error";
  title: string;
  message?: string;
}

/**
 * THE one toast mapping for a terminal transition (pure, unit-pinned):
 * completion → job-success (« Vidéo terminée » for the long job), failure →
 * job-error, key_invalid → the distinct key-error treatment. A cancelled row
 * (operator-initiated, visible on its card) announces nothing.
 */
export function toastForTransition(view: GenerationView): ToastDraft | null {
  if (view.status === "completed") {
    return view.kind === "video"
      ? { kind: "job-success", title: "Vidéo terminée", message: view.promptExcerpt }
      : { kind: "job-success", title: "Génération terminée", message: view.promptExcerpt };
  }
  if (view.status === "failed") {
    return view.errorCode === "key_invalid"
      ? { kind: "key-error", title: "Clé invalide", message: view.errorMessage ?? undefined }
      : { kind: "job-error", title: "Génération échouée", message: view.errorMessage ?? undefined };
  }
  return null;
}

export function GenerationLive({
  views,
  children,
}: {
  views: readonly GenerationView[];
  /** The composer (ParameterChips) — rendered BETWEEN the strip and the grid. */
  children?: ReactNode;
}) {
  const { toasts, push, dismiss } = useToasts();
  // The diff baseline STARTS at the server render: a state already visible at
  // mount never toasts (first-snapshot silence — the grid is not a live region).
  const knownStatuses = useRef(new Map(views.map((view) => [view.id, view.status])));
  const [current, setCurrent] = useState(views);
  const [adoptedViews, setAdoptedViews] = useState(views);
  // In-flight guard: at most one unresolved fetch at a time.
  const inFlight = useRef(false);
  // The last adopted server render's identity — polls started before an
  // adoption are stale by definition and are discarded on arrival.
  const adoptedProp = useRef(views);
  // Adopt a fresh server render (router.refresh from the actions) — the
  // documented render-time "adjust state when a prop changes" pattern: the
  // refresh's transitions are already visible, they announce nothing either.
  if (adoptedViews !== views) {
    setAdoptedViews(views);
    setCurrent(views);
    // The refs move WITH the setState calls (idempotent writes, same values
    // the effect below settles): a poll resolving in the window between this
    // adoption render and the effect must not pass the stale-identity guard
    // with stale identity, nor diff against a stale baseline.
    // eslint-disable-next-line react-hooks/refs -- idempotent part of the props-adoption write
    adoptedProp.current = views;
    // eslint-disable-next-line react-hooks/refs -- idempotent part of the props-adoption write
    knownStatuses.current = new Map(views.map((view) => [view.id, view.status]));
  }

  const pollOnce = useCallback(async () => {
    // Guard: skip this tick while a fetch is unresolved — a slow response can
    // never overlap the next poll, and a poll started before a props adoption
    // is dropped (stale-identity check) instead of reverting adopted state.
    if (inFlight.current) return;
    inFlight.current = true;
    const adopted = adoptedProp.current;
    try {
      const response = await fetch("/api/generations", { cache: "no-store" });
      // 401/5xx → silent degradation: the next tick retries.
      if (!response.ok) return;
      const data = (await response.json()) as GenerationView[];
      if (adopted !== adoptedProp.current) return;
      const previous = knownStatuses.current;
      for (const view of data) {
        const before = previous.get(view.id);
        // A status unknown at mount has no previous — no transition, no toast.
        if (before === undefined || before === view.status) continue;
        if (!isTerminalStatus(view.status)) continue;
        const toast = toastForTransition(view);
        if (toast) push(toast.kind, toast.title, toast.message);
      }
      knownStatuses.current = new Map(data.map((view) => [view.id, view.status]));
      setCurrent(data);
    } catch {
      // Network failure → silent degradation, retry next tick.
    } finally {
      inFlight.current = false;
    }
  }, [push]);

  // The baseline AND the adopted-identity marker move with a props sync —
  // ref writes in an effect (never during render), settled before the next
  // poll tick.
  useEffect(() => {
    adoptedProp.current = views;
    knownStatuses.current = new Map(views.map((view) => [view.id, view.status]));
  }, [views]);

  useEffect(() => {
    const interval = setInterval(() => {
      void pollOnce();
    }, UI_POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [pollOnce]);

  return (
    <>
      {/* The single announcement point (§5.2): terminal toasts via the
          aria-live viewport — the strip and the grid carry none. */}
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
      <JobStrip views={current} />
      {/* The composer (chips → slots → prompt → Generate) sits between the
          strip and the grid — the UX-DR18 tab-order floor. */}
      {children}
      <GenerationGrid views={current} />
    </>
  );
}
