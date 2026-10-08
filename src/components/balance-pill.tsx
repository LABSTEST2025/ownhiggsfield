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
/** Shared French copy — the key panel's not-exposed « — » uses the same note. */
export const NOT_EXPOSED_TOOLTIP = "Solde non exposé par ce fournisseur";
/** Shared French copy — the key panel's plain unavailable state uses the same note. */
export const UNAVAILABLE_TOOLTIP = "Solde temporairement indisponible — réessayez dans un instant";

const PILL_CLASS =
  "flex items-center gap-2 rounded-control border border-border bg-surface px-3 py-1.5 font-mono text-xs transition-colors duration-150";

/**
 * As-of time for a stale (last-known) balance (Story 6.1): French 24h clock
 * (« 14:05 »). CLIENT-ONLY — it is derived from a client-side adoption
 * timestamp that only exists after a client adoption, so SSR output never
 * contains it (no hydration mismatch).
 */
export function formatAsOf(timestampMs: number): string {
  return new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(
    timestampMs,
  );
}

/**
 * Last adopted money view + its client adoption time (Story 6.1, AD-10):
 * "last known" is tracked client-side ONLY — the server never persists or
 * supplies a balance.
 */
export interface LastKnownBalance {
  view: BalanceView & ({ state: "value" } | { state: "unlimited" });
  at: number;
}

export interface PillRenderState {
  /** The effective view to render (the last-known one when stale). */
  view: BalanceView | null;
  /** True when rendering the last-known balance after a failed refresh. */
  stale: boolean;
  /** As-of timestamp (ms) when stale; null otherwise (formatted client-side). */
  asOfMs: number | null;
}

/**
 * Staleness mapping (Story 6.1): an unavailable refresh must never blank a
 * previously displayed balance — the last known value/unlimited stays
 * displayed with its as-of timestamp; with no prior known value the plain
 * unavailable state renders as before. Pure, for unit pins.
 */
export function pillRenderState(
  current: BalanceView | null,
  lastKnown: LastKnownBalance | null,
): PillRenderState {
  if (current?.state === "unavailable" && lastKnown !== null) {
    return { view: lastKnown.view, stale: true, asOfMs: lastKnown.at };
  }
  return { view: current, stale: false, asOfMs: null };
}

function staleSuffix(asOf: string | null): string {
  // The stale decoration keeps the retry context (review finding): the
  // operator must still learn WHY the figure is frozen and that a retry is
  // coming — the timestamp alone reads as a live figure.
  return asOf === null ? "" : ` · dernier relevé à ${asOf} — ${UNAVAILABLE_TOOLTIP}`;
}

function viewTooltip(view: BalanceView | null, asOf: string | null): string {
  if (view?.state === "value") {
    return `Solde · ${view.provider} · ${view.label}${staleSuffix(asOf)}`;
  }
  if (view?.state === "unlimited") {
    return `Solde illimité · ${view.provider} · ${view.label}${staleSuffix(asOf)}`;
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
function viewAccessibleName(view: BalanceView | null, asOf: string | null): string {
  if (view?.state === "value") {
    const base = `Solde · ${view.provider} · ${view.label} · ${formatUsd(view.micros)}${staleSuffix(asOf)}`;
    return view.lowBalance ? `${base} — Solde bas` : base;
  }
  if (view?.state === "unlimited") {
    return `Solde illimité · ${view.provider} · ${view.label}${staleSuffix(asOf)}`;
  }
  return viewTooltip(view, asOf);
}

export interface BalanceRefreshLoopOptions<T = BalanceView> {
  /** Injectable fetch (unit tests); defaults to the server action. */
  fetchView: () => Promise<ActionResult<T>>;
  /** Called only with an adopted view (ok + data); errors keep the last one. */
  onAdopt: (view: T) => void;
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
 * the last adopted view; the interval retries. Generic since Story 6.1: the
 * key panel reuses the SAME driver over `KeyMoneySnapshot[]` (reuse, not
 * duplication).
 */
export function startBalanceRefreshLoop<T>(
  options: BalanceRefreshLoopOptions<T>,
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
  const [current, setCurrent] = useState<BalanceView | null>(initialView);
  // Last adopted money view + adoption time, client-side only (AD-10) — an
  // unavailable refresh decorates it instead of blanking it (Story 6.1).
  const [lastKnown, setLastKnown] = useState<LastKnownBalance | null>(null);

  useEffect(() => {
    const loop = startBalanceRefreshLoop({
      // A fetch-level failure (ok:false / throw — session expiry, action
      // crash, network) is a READ FAILURE for AC 4: it adopts the
      // unavailable view so the staleness path decorates the last known
      // balance instead of silently presenting it as live (review finding).
      fetchView: async () => {
        try {
          const result = await balanceSnapshotAction();
          if (result.ok && result.data) return result;
        } catch {
          // Fall through to the degraded view.
        }
        return { ok: true, data: { state: "unavailable" as const } };
      },
      onAdopt: (view) => {
        setCurrent(view);
        if (view.state === "value" || view.state === "unlimited") {
          setLastKnown({ view, at: Date.now() });
        }
      },
    });
    return () => loop.stop();
  }, []);

  const { view, asOfMs } = pillRenderState(current, lastKnown);
  const asOf = asOfMs === null ? null : formatAsOf(asOfMs);
  const tooltip = viewTooltip(view, asOf);
  const accessibleName = viewAccessibleName(view, asOf);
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
          {asOf !== null && <span className="text-text-tertiary">· à {asOf}</span>}
        </>
      ) : view?.state === "unlimited" ? (
        <>
          <span
            aria-hidden="true"
            className="size-[7px] rounded-full bg-status-success"
          />
          <span className="text-text">illimité</span>
          {asOf !== null && <span className="text-text-tertiary">· à {asOf}</span>}
        </>
      ) : (
        <span className="text-text-tertiary">—</span>
      )}
    </Link>
  );
}
