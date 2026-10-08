"use client";

import { useEffect, useState } from "react";

import { balanceSnapshotAction } from "@/app/actions/keys";
import type { EstimateResult } from "@/core/cost/estimate";
import { LOW_BALANCE_THRESHOLD_MICRO_USD, type BalanceView } from "@/core/keys";
import { formatUsd, microUsd } from "@/core/shared/micro-usd";

import { startBalanceRefreshLoop } from "@/components/balance-pill";

/**
 * Generate button (Story 2.3, UX-DR15 / DESIGN.md §4.2): accent background,
 * accent-contrast text, 13 px / 600, radius 8, 8/14 padding; the live cost
 * sits inside in mono at lower opacity, same color. The estimate arrives
 * already computed by the caller (pure core `estimateGeneration` on every
 * chip change — no network, well under 500 ms).
 *
 * Balance gating reuses the Story 1.4 read path verbatim —
 * `balanceSnapshotAction` → core `balanceSnapshot` — through the shared,
 * injectable `startBalanceRefreshLoop` (reuse, not duplication; the loop's
 * behaviors are pinned once in tests/balance-pill.test.tsx). Balance not
 * comparable (`no-key` / `unlimited` / `not-exposed` / `unavailable` /
 * pre-first-fetch null — Story 6.1 adds unlimited: it cannot prove an
 * estimate is covered, so the button stays enabled with the estimate
 * only, never gated): no gating possible — the button stays enabled with
 * the estimate only; the Balance pill carries the balance state signal.
 * Low balance
 * below the named core threshold `LOW_BALANCE_THRESHOLD_MICRO_USD` (still
 * covering the job): a ⚠ + « Solde bas » warning near the button in
 * status-warning — icon + French label, never color-only — without
 * disabling.
 *
 * Money renders through `formatUsd` only (French comma decimal,
 * non-breaking space before $): never « ≈ », never a credits unit,
 * currency always $.
 *
 * Story 2.5: the button OWNS the launch — `onLaunch` (the chips row's wired
 * launch) runs on click; `submitting` disables while the server action is in
 * flight; a failed launch is surfaced with its French message (role=alert).
 * Balance gating (2.3) is untouched: it stays the only pre-launch check, and
 * a provider-side insufficient balance later surfaces as a failed row.
 * No toast, no fake progress.
 */

/** Display model extracted for unit pins: the I/O matrix in pure form. */
export interface GenerateButtonModel {
  disabled: boolean;
  /** Primary label (« Générer », or the unpriced fallback). */
  label: string;
  /** Mono, lower-opacity segment after « Générer · » (null when unpriced). */
  mono: string | null;
  /** ⚠ « Solde bas » line rendered near the button (never disables). */
  warning: boolean;
}

export function generateButtonModel(
  estimate: EstimateResult,
  view: BalanceView | null,
): GenerateButtonModel {
  // Unpriced model (unmatched-SKU video rows remain possible — the closed
  // tolerance): disabled, no cost segment.
  if (estimate.kind === "unpriced") {
    return { disabled: true, label: "Prix indisponible", mono: null, warning: false };
  }
  if (view?.state === "value") {
    // Estimate exceeds the live balance: disabled with the French shortfall
    // (formatUsd of estimate − balance, in micro-USD end to end).
    if (view.micros < estimate.micros) {
      const shortfall = microUsd(estimate.micros - view.micros);
      return { disabled: true, label: "Générer", mono: `il manque ${formatUsd(shortfall)}`, warning: false };
    }
    return {
      disabled: false,
      label: "Générer",
      mono: formatUsd(estimate.micros),
      // Balance below the named core threshold but covering the job:
      // warning near the button, never a disable.
      warning: view.micros < LOW_BALANCE_THRESHOLD_MICRO_USD,
    };
  }
  // Balance not comparable (no-key / unlimited / not-exposed / unavailable /
  // null — unlimited added by Story 6.1, it never gates an estimate): no
  // gating possible — enabled with the estimate only.
  return { disabled: false, label: "Générer", mono: formatUsd(estimate.micros), warning: false };
}

export interface GenerateButtonDisplayProps {
  estimate: EstimateResult;
  view: BalanceView | null;
  /** Story 2.5: the wired launch (null keeps the button inert in tests). */
  onLaunch?: () => void;
  /** True while the server action is in flight — disabled (never a fake progress). */
  submitting?: boolean;
  /** Failed-launch French message surfaced as a role=alert line. */
  error?: string | null;
}

/**
 * The presentational half, view-injected: the client button renders it from
 * the refresh loop; tests SSR-pin the full I/O matrix through it.
 */
export function GenerateButtonDisplay({
  estimate,
  view,
  onLaunch,
  submitting = false,
  error = null,
}: GenerateButtonDisplayProps) {
  const model = generateButtonModel(estimate, view);
  const BUTTON_CLASS =
    "flex items-center gap-2 rounded-control bg-accent px-[14px] py-[8px] text-[13px] font-semibold text-accent-text transition-opacity duration-150 disabled:opacity-60";
  return (
    <>
      <button
        type="button"
        disabled={model.disabled || submitting}
        onClick={onLaunch}
        className={BUTTON_CLASS}
      >
        <span>{model.label}</span>
        {model.mono !== null && (
          <span className="font-mono opacity-75">· {model.mono}</span>
        )}
      </button>
      {model.warning && (
        <p aria-live="polite" className="flex items-center gap-1.5 text-xs text-status-warning">
          <span aria-hidden="true">⚠</span>
          <span>Solde bas</span>
        </p>
      )}
      {error !== null && (
        <p role="alert" className="flex items-center gap-1.5 text-xs text-status-warning">
          <span aria-hidden="true">⚠</span>
          <span>{error}</span>
        </p>
      )}
    </>
  );
}

export interface GenerateButtonProps {
  /** The estimate computed by the caller (pure core `estimateGeneration`). */
  estimate: EstimateResult;
  /** Story 2.5: the wired launch (optional — absent keeps the button inert). */
  onLaunch?: () => void;
  /** True while the server action is in flight — disabled. */
  submitting?: boolean;
  /** Failed-launch French message surfaced as a role=alert line. */
  error?: string | null;
}

export function GenerateButton({ estimate, onLaunch, submitting = false, error = null }: GenerateButtonProps) {
  // Null before the first fetch — the not-comparable branch (enabled with
  // the estimate only); the loop adopts the first view on mount.
  const [view, setView] = useState<BalanceView | null>(null);

  useEffect(() => {
    const loop = startBalanceRefreshLoop({
      fetchView: balanceSnapshotAction,
      onAdopt: setView,
    });
    return () => loop.stop();
  }, []);

  return (
    <GenerateButtonDisplay
      estimate={estimate}
      view={view}
      onLaunch={onLaunch}
      submitting={submitting}
      error={error}
    />
  );
}
