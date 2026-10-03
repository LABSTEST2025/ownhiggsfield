"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { balanceSnapshotAction, type ActionResult } from "@/app/actions/keys";
import type { BalanceView } from "@/core/keys";
import { formatUsd } from "@/core/shared/micro-usd";

/**
 * Live balance pill (Story 1.4, UX-DR4/§4.4): always visible in the Top bar
 * on every surface. Mono 12 px on surface with a 1 px border; a 7 px success
 * dot only in the value state; low balance signalled with the warning color +
 * ⚠ icon + label (never color alone). Every state carries a French tooltip,
 * and the whole pill is a Link to `/` — the protected landing where the
 * Connect / Clés panel lives.
 *
 * Read path (the only one): `balanceSnapshotAction` → core `balanceSnapshot`
 * → keyId-only job → the worker's balance handler. The pill refreshes on a
 * fixed interval while the page is visible; a slow/failed refresh keeps the
 * last state and retries — it never blocks navigation. The refresh loop is
 * extracted as an injectable driver (house idiom of the 1.3 poll pipeline) so
 * its behaviors are unit-tested, not attested.
 */
export const PILL_REFRESH_INTERVAL_MS = 60_000;

const NO_KEY_TOOLTIP = "Connectez une clé pour consulter votre solde.";
const NOT_EXPOSED_TOOLTIP = "Solde non exposé par ce fournisseur";
const UNAVAILABLE_TOOLTIP = "Solde temporairement indisponible — réessayez dans un instant";

const PILL_CLASS =
  "flex items-center gap-2 rounded-control border border-border bg-surface px-3 py-1.5 font-mono text-xs transition-colors duration-150";

function viewTooltip(view: BalanceView | null): string {
  if (view?.state === "value") {
    return `Solde · ${view.provider} · ${view.label}`;
  }
  if (view?.state === "not-exposed") return NOT_EXPOSED_TOOLTIP;
  if (view?.state === "unavailable") return UNAVAILABLE_TOOLTIP;
  // no-key, and the pre-first-fetch null rendered like no-key (SSR).
  return NO_KEY_TOOLTIP;
}

/**
 * Accessible name: the tooltip alone would hide the money from assistive
 * tech — the amount (and the low-balance label) are part of the announcement.
 */
function viewAccessibleName(view: BalanceView | null): string {
  if (view?.state === "value") {
    const base = `Solde · ${view.provider} · ${view.label} · ${formatUsd(view.micros)}`;
    return view.lowBalance ? `${base} — Solde bas` : base;
  }
  return viewTooltip(view);
}

export interface BalanceRefreshLoopOptions {
  /** Injectable fetch (unit tests); defaults to the server action. */
  fetchView: () => Promise<ActionResult<BalanceView>>;
  /** Called only with an adopted view (ok + data); errors keep the last one. */
  onAdopt: (view: BalanceView) => void;
  /** Injectable visibility source (unit tests); defaults to document.visibilityState. */
  isVisible?: () => boolean;
  intervalMs?: number;
}

/**
 * The pill's refresh loop, extracted for unit-testing: fetch on start, then
 * on the fixed interval while the page is visible, and again when the tab
 * becomes visible. Single-flight and visibility-gated — a hidden tab neither
 * fetches nor wakes the worker, and an in-flight refresh never overlaps
 * another one (no duplicate jobs, no stale overwrite). A failed fetch keeps
 * the last adopted view; the interval retries.
 */
export function startBalanceRefreshLoop(
  options: BalanceRefreshLoopOptions,
): { stop: () => void } {
  const { fetchView, onAdopt } = options;
  const isVisible = options.isVisible ?? (() => document?.visibilityState === "visible");
  const intervalMs = options.intervalMs ?? PILL_REFRESH_INTERVAL_MS;
  let inflight = false;
  let stopped = false;
  const refresh = async (): Promise<void> => {
    if (inflight || !isVisible()) return;
    inflight = true;
    try {
      const result = await fetchView();
      // An error (or a throw) keeps the last state — retry on the next interval.
      if (!stopped && result.ok && result.data) onAdopt(result.data);
    } catch {
      // Keep the last state; the interval retries.
    } finally {
      inflight = false;
    }
  };
  void refresh();
  const interval = setInterval(() => void refresh(), intervalMs);
  // Re-fetch as soon as the tab becomes visible again.
  const onVisibilityChange = () => void refresh();
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibilityChange);
  }
  return {
    stop: () => {
      stopped = true;
      clearInterval(interval);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    },
  };
}

export function BalancePill({ initialView = null }: { initialView?: BalanceView | null }) {
  // Null before the first fetch — rendered like the no-key placeholder.
  const [view, setView] = useState<BalanceView | null>(initialView);

  useEffect(() => {
    const loop = startBalanceRefreshLoop({
      fetchView: balanceSnapshotAction,
      onAdopt: setView,
    });
    return () => loop.stop();
  }, []);

  const tooltip = viewTooltip(view);
  const accessibleName = viewAccessibleName(view);
  const lowBalance = view?.state === "value" && view.lowBalance;
  const tone = lowBalance ? " text-status-warning" : "";

  return (
    <Link href="/" title={tooltip} aria-label={accessibleName} className={PILL_CLASS + tone}>
      {view?.state === "value" ? (
        <>
          <span
            aria-hidden="true"
            className={`size-[7px] rounded-full ${lowBalance ? "bg-status-warning" : "bg-status-success"}`}
          />
          <span className={lowBalance ? "font-medium" : "text-text"}>
            {lowBalance && <span aria-hidden="true">⚠ </span>}
            {formatUsd(view.micros)}
          </span>
          {lowBalance && <span>Solde bas</span>}
        </>
      ) : (
        <span className="text-text-tertiary">—</span>
      )}
    </Link>
  );
}