"use client";

/**
 * Key panel (Story 1.3, UX-DR14) — the Connect / Clés surface on the protected
 * landing. Row-first add: guided link to the provider's key-creation page,
 * masked paste field, immediate test-in-progress state, terminal result as a
 * toast (key errors visually distinct from job failures). Rows show provider,
 * label, last4 (mono) and status icon+label — never the key in clear; inline
 * rename; delete with confirmation.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import {
  addKeyAction,
  deleteKeyAction,
  keyMoneySnapshotAction,
  keysSnapshotAction,
  renameKeyAction,
} from "@/app/actions/keys";
import {
  validateKeyInput,
  KeyValidationError,
} from "@/core/keys";
import type { KeyMoneySnapshot, KeyMoneyView, KeySnapshot, UsageCountersView } from "@/core/keys";
import type { MicroUsdInt } from "@/core/shared/micro-usd";
import { formatUsd } from "@/core/shared/micro-usd";
import { getCatalogEntry, PROVIDER_IDS } from "@/core/providers/catalog";
import type { ProviderId } from "@/core/providers/catalog";
import { INTERNAL_KEY_FAILURE_MESSAGE, PLAIN_LANGUAGE_ERRORS } from "@/core/errors";
import type { SafeKeyRecord } from "@/ports/key-store.port";

import { NOT_EXPOSED_TOOLTIP, UNAVAILABLE_TOOLTIP, formatAsOf, startBalanceRefreshLoop } from "./balance-pill";
import { ToastViewport, useToasts, type ToastKind } from "./toast";

export const POLL_INTERVAL_MS = 1500;
export const POLL_MAX_ATTEMPTS = 40;

const STATUS_LABELS: Record<SafeKeyRecord["status"], { label: string; colorClass: string; glyph: string }> = {
  pending: { label: "Test en cours", colorClass: "text-status-running", glyph: "◷" },
  active: { label: "Connectée", colorClass: "text-status-success", glyph: "✓" },
  failed: { label: "Échec", colorClass: "text-status-error", glyph: "✕" },
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Counters line (Story 6.1, UX-DR23): « Usage : 2,50 $ · jour 0,80 $ /
 * semaine 1,90 $ / mois 2,50 $ » — mono French figures; a field the provider
 * response lacks renders « — » (never 0). Null when the provider reports no
 * counters at all (no line rendered). Rendered in the key panel ONLY.
 */
export function usageCountersText(usage: UsageCountersView | null): string | null {
  if (usage === null) return null;
  const figure = (micros: MicroUsdInt | null): string => (micros === null ? "—" : formatUsd(micros));
  return `Usage : ${figure(usage.allTime)} · jour ${figure(usage.daily)} / semaine ${figure(usage.weekly)} / mois ${figure(usage.monthly)}`;
}

/** What a key row renders for its money segment (Story 6.1). Pure, for unit pins. */
export interface KeyMoneyRowDisplay {
  /** Balance text: the French USD amount, « illimité », or « — ». */
  balanceText: string;
  /** ⚠ « Solde bas » warning near the balance (never color-only). */
  lowBalance: boolean;
  /** True when rendering the last-known balance after a failed read. */
  stale: boolean;
  /** As-of timestamp (ms) when stale; null otherwise. */
  asOfMs: number | null;
  /** Counters line, or null when the provider reports none. */
  usageText: string | null;
  /** Row tooltip (French), or null when nothing needs explaining. */
  tooltip: string | null;
}

/**
 * Per-row money display mapping (Story 6.1): a failed read never blanks a
 * previously displayed balance — the last known value/unlimited stays
 * displayed with its as-of timestamp; with no prior known value the plain
 * unavailable state (« — » + retry tooltip) renders. Not-exposed is the
 * distinct « — » state with its own tooltip. `formatTime` is injectable (the
 * as-of formatting is client-only — Intl fr-FR — so tests pin with a fixed
 * formatter).
 */
export function keyMoneyRowDisplay(
  money: KeyMoneyView | undefined,
  lastKnown: { view: KeyMoneyView; at: number } | null,
  formatTime: (timestampMs: number) => string = formatAsOf,
): KeyMoneyRowDisplay {
  const effective =
    (money === undefined || money.state === "unavailable") && lastKnown !== null
      ? lastKnown.view
      : money;
  const stale = effective !== undefined && effective !== money;
  const asOfMs = stale && lastKnown !== null ? lastKnown.at : null;
  const asOf = asOfMs === null ? null : formatTime(asOfMs);
  if (effective === undefined) {
    // No read has landed yet — quiet placeholder (SSR/first paint).
    return { balanceText: "—", lowBalance: false, stale: false, asOfMs: null, usageText: null, tooltip: null };
  }
  if (effective.state === "not-exposed") {
    return { balanceText: "—", lowBalance: false, stale, asOfMs, usageText: null, tooltip: NOT_EXPOSED_TOOLTIP };
  }
  if (effective.state === "unavailable") {
    return { balanceText: "—", lowBalance: false, stale: false, asOfMs: null, usageText: null, tooltip: UNAVAILABLE_TOOLTIP };
  }
  // Stale tooltip keeps the retry context (review finding): the timestamp
  // alone would read as a live figure — explain the freeze and the retry.
  const staleTooltip = asOf === null ? null : `Dernier relevé · à ${asOf} — ${UNAVAILABLE_TOOLTIP}`;
  if (effective.state === "unlimited") {
    return {
      balanceText: "illimité",
      lowBalance: false,
      stale,
      asOfMs,
      usageText: usageCountersText(effective.usage),
      tooltip: staleTooltip,
    };
  }
  return {
    balanceText: formatUsd(effective.micros),
    lowBalance: effective.lowBalance,
    stale,
    asOfMs,
    usageText: usageCountersText(effective.usage),
    tooltip: staleTooltip,
  };
}

/** Last adopted money value/unlimited per keyId + its client adoption time. */
type LastKnownMoney = Record<string, { view: KeyMoneyView; at: number }>;

/**
 * The key panel's money refresh (Story 6.1): the shared refresh-loop driver
 * (`startBalanceRefreshLoop`, the same single-flight / visibility-gated /
 * error-keeps-last idiom pinned in tests/balance-pill.test.tsx) over the
 * per-key money action. Runs on mount + the fixed interval while visible.
 */
const KEY_MONEY_REFRESH_INTERVAL_MS = 60_000;

function startKeyMoneyRefreshLoop(options: {
  onAdopt: (snapshots: KeyMoneySnapshot[]) => void;
  /** Known keyIds — a failed fetch degrades exactly those rows to unavailable. */
  knownKeyIds: () => string[];
  isVisible?: () => boolean;
  intervalMs?: number;
}): { stop: () => void } {
  return startBalanceRefreshLoop<KeyMoneySnapshot[]>({
    // A fetch-level failure (ok:false / throw — session expiry, action
    // crash, network) is a READ FAILURE for AC 4: it must decorate the last
    // known money, not silently present it as live. Degrading the known
    // rows to the unavailable view routes the failure through the same
    // staleness path as a server-returned unavailable.
    fetchView: async () => {
      try {
        const result = await keyMoneySnapshotAction();
        if (result.ok && result.data) return result;
      } catch {
        // Fall through to the degraded snapshot.
      }
      return {
        ok: true,
        data: options.knownKeyIds().map((keyId) => ({ keyId, money: { state: "unavailable" as const } })),
      };
    },
    onAdopt: options.onAdopt,
    ...(options.isVisible !== undefined ? { isVisible: options.isVisible } : {}),
    ...(options.intervalMs !== undefined ? { intervalMs: options.intervalMs } : { intervalMs: KEY_MONEY_REFRESH_INTERVAL_MS }),
  });
}

/** Terminal outcome of a key poll — the panel maps each kind to a toast. */
export type PollTerminal =
  | { kind: "row"; row: SafeKeyRecord }
  | { kind: "deleted" }
  | { kind: "timeout" }
  | { kind: "connection-lost" }
  | { kind: "session-expired" };

export interface PollOptions {
  pollIntervalMs?: number;
  maxAttempts?: number;
  /** Injectable snapshot source (unit tests); defaults to the server action. */
  fetchSnapshot?: () => Promise<KeySnapshot | null>;
}

/**
 * Polls the snapshot until the target key reaches a terminal state. Exported
 * for unit-testing. A failing snapshot call (the action rethrows unexpected
 * errors) does NOT stop the poll: it retries within the attempt budget and
 * only then reports connection-lost — an outage must never read as a terminal
 * verdict. Null snapshot means the session expired — stop silently.
 */
export async function pollKeyTerminalState(
  keyId: string,
  onSnapshot: (keys: SafeKeyRecord[]) => void,
  onTerminal: (terminal: PollTerminal) => void,
  options: PollOptions = {},
): Promise<void> {
  const {
    pollIntervalMs = POLL_INTERVAL_MS,
    maxAttempts = POLL_MAX_ATTEMPTS,
    fetchSnapshot = keysSnapshotAction,
  } = options;
  let sawError = false;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    await delay(pollIntervalMs);
    let snapshot: KeySnapshot | null;
    try {
      snapshot = await fetchSnapshot();
    } catch {
      sawError = true;
      continue;
    }
    if (!snapshot) {
      onTerminal({ kind: "session-expired" });
      return;
    }
    onSnapshot(snapshot.keys);
    const row = snapshot.keys.find((candidate) => candidate.id === keyId);
    if (!row) {
      onTerminal({ kind: "deleted" });
      return;
    }
    if (row.status !== "pending") {
      onTerminal({ kind: "row", row });
      return;
    }
  }
  // Attempt budget spent: a lost connection is a retryable problem, a quiet
  // one means the job was never picked up (worker down) — the row stays
  // pending and deletable. Either way, never a silent dead state.
  onTerminal(sawError ? { kind: "connection-lost" } : { kind: "timeout" });
}

/**
 * Pure mapping from a poll terminal outcome to the toast it must push
 * (null = stay silent). Exported for unit-testing; the component applies it.
 * Key errors (classified code) get the distinct key-error treatment; job and
 * connection failures get the job-error treatment — never colour alone.
 */
export interface TerminalToast {
  kind: ToastKind;
  title: string;
}

export function pollTerminalToToast(
  terminal: PollTerminal,
  locallyDeleted: boolean,
): TerminalToast | null {
  switch (terminal.kind) {
    case "session-expired":
      // The layout guard will redirect — no toast loop.
      return null;
    case "connection-lost":
      return {
        kind: "job-error",
        title: "Connexion perdue pendant le test. La clé reste en attente — réessayez.",
      };
    case "timeout":
      return { kind: "job-error", title: "Le test prend plus de temps que prévu." };
    case "deleted":
      // A locally initiated deletion is local news, not a surprise.
      return locallyDeleted
        ? null
        : { kind: "job-error", title: "La clé a été supprimée pendant le test." };
    case "row":
      break;
  }
  const { row } = terminal;
  if (row.status === "active") {
    return { kind: "success", title: "Clé connectée." };
  }
  if (row.lastTestCode !== null) {
    const code = row.lastTestCode as keyof typeof PLAIN_LANGUAGE_ERRORS;
    return { kind: "key-error", title: PLAIN_LANGUAGE_ERRORS[code] ?? INTERNAL_KEY_FAILURE_MESSAGE };
  }
  return { kind: "job-error", title: INTERNAL_KEY_FAILURE_MESSAGE };
}

export function KeyPanel({
  initialKeys,
  defaultProvider,
}: {
  initialKeys: SafeKeyRecord[];
  /** Preselected provider (also keeps the guided link testable without events). */
  defaultProvider?: ProviderId;
}) {
  const [keys, setKeys] = useState<SafeKeyRecord[]>(initialKeys);
  const [provider, setProvider] = useState<ProviderId | "">(defaultProvider ?? "");
  const [label, setLabel] = useState("");
  const [key, setKey] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  // Per-key money (Story 6.1): current views + last adopted value/unlimited
  // per keyId with its client adoption time (AD-10 — client-side only). An
  // unavailable read decorates the last known money instead of blanking it.
  const [moneyById, setMoneyById] = useState<Record<string, KeyMoneySnapshot>>({});
  const [lastKnownMoney, setLastKnownMoney] = useState<LastKnownMoney>({});
  // Mirror for the refresh loop's failure path (no stale closure): the keyIds
  // a failed fetch must degrade to the unavailable view.
  const moneyByIdRef = useRef<Record<string, KeyMoneySnapshot>>({});
  // Per-key polling: overlapping adds each poll their own key (a single-flight
  // guard would silently drop the second key's terminal toast).
  const pollingRef = useRef<Set<string>>(new Set());
  // Keys deleted from this panel while a poll was in flight — the poller's
  // "deleted" outcome is then local news, not a toast-worthy surprise.
  const locallyDeletedRef = useRef<Set<string>>(new Set());

  const { toasts, push, dismiss } = useToasts();

  useEffect(() => {
    const loop = startKeyMoneyRefreshLoop({
      knownKeyIds: () => Object.keys(moneyByIdRef.current),
      onAdopt: (snapshots) => {
        const byId = Object.fromEntries(snapshots.map((snapshot) => [snapshot.keyId, snapshot]));
        moneyByIdRef.current = byId;
        setMoneyById(byId);
        const now = Date.now();
        setLastKnownMoney((current) => {
          const next = { ...current };
          for (const snapshot of snapshots) {
            if (snapshot.money.state === "value" || snapshot.money.state === "unlimited") {
              next[snapshot.keyId] = { view: snapshot.money, at: now };
            }
          }
          return next;
        });
      },
    });
    return () => loop.stop();
  }, []);

  const runPoll = useCallback(
    (keyId: string) => {
      if (pollingRef.current.has(keyId)) return;
      pollingRef.current.add(keyId);
      void pollKeyTerminalState(
        keyId,
        (snapshotKeys) => setKeys(snapshotKeys),
        (terminal) => {
          pollingRef.current.delete(keyId);
          const toast = pollTerminalToToast(terminal, locallyDeletedRef.current.has(keyId));
          if (toast) push(toast.kind, toast.title);
        },
      );
    },
    [push],
  );

  async function handleAdd(event: React.FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (!provider) {
      setFormError("Choisissez un fournisseur.");
      return;
    }
    try {
      validateKeyInput(provider, key, label);
    } catch (error) {
      if (error instanceof KeyValidationError) {
        setFormError(error.message);
        return;
      }
      throw error;
    }
    setSubmitting(true);
    try {
      const result = await addKeyAction({ provider, label: label.trim(), key: key.trim() });
      if (!result.ok || !result.data) {
        setFormError(result.error ?? "L'ajout de la clé a échoué.");
        return;
      }
      setKeys((current) => [result.data!, ...current]);
      setKey("");
      setLabel("");
      push("pending", "Test en cours…", "Nous vérifions la clé auprès du fournisseur.");
      void runPoll(result.data.id);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRename(event: React.FormEvent, keyId: string) {
    event.preventDefault();
    setRenameError(null);
    const result = await renameKeyAction(keyId, renameValue);
    if (!result.ok || !result.data) {
      setRenameError(result.error ?? "Le renommage a échoué.");
      return;
    }
    setKeys((current) =>
      current.map((row) => (row.id === keyId ? { ...row, label: result.data!.label } : row)),
    );
    setRenamingId(null);
  }

  async function handleDelete(keyId: string) {
    // Record the local intent first: an in-flight poller for this key must
    // not toast « La clé a été supprimée pendant le test. » — we did it.
    locallyDeletedRef.current.add(keyId);
    const result = await deleteKeyAction(keyId);
    if (!result.ok) {
      locallyDeletedRef.current.delete(keyId);
      push("job-error", result.error ?? "La suppression a échoué.");
      return;
    }
    setKeys((current) => current.filter((row) => row.id !== keyId));
    setConfirmDeleteId(null);
    push("success", "Clé supprimée.");
  }

  const entry = provider ? getCatalogEntry(provider) : null;

  return (
    <div className="mx-auto w-full max-w-[720px]">
      <section aria-labelledby="cles-titre" className="rounded-panel border border-border bg-surface p-6">
        <h1 id="cles-titre" className="text-xl font-semibold">
          Connect / Clés
        </h1>
        <p className="mt-2 text-sm text-text-secondary">
          Ajoutez une clé WaveSpeedAI ou OpenRouter : elle est testée immédiatement puis
          chiffrée — seuls les 4 derniers caractères restent visibles.
        </p>

        {/* Add form: guided link, masked paste field, capped-key recommendation */}
        <form onSubmit={handleAdd} className="mt-6 flex flex-col gap-3" noValidate>
          <div className="flex flex-wrap gap-2">
            {PROVIDER_IDS.map((id) => {
              const catalogEntry = getCatalogEntry(id);
              const selected = provider === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setProvider(id)}
                  className={
                    selected
                      ? "rounded-control border border-accent bg-raised px-3 py-1.5 text-sm font-medium text-text"
                      : "rounded-control border border-border px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors duration-150 hover:text-text"
                  }
                >
                  {catalogEntry.label}
                </button>
              );
            })}
          </div>

          {entry && (
            <div className="flex flex-col gap-2 text-sm">
              <a
                href={entry.keyCreationUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="text-accent underline-offset-2 transition-colors duration-150 hover:underline"
              >
                Créer une clé {entry.label} sur le site du fournisseur ↗
              </a>
              <p className="text-xs text-text-tertiary">{entry.cappedKey.recommendation}</p>
            </div>
          )}

          <div className="flex flex-col gap-3 sm:flex-row">
            <label className="flex flex-1 flex-col gap-1 text-sm">
              <span className="text-text-secondary">Nom de la clé</span>
              <input
                type="text"
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                placeholder="ex. OpenRouter principal"
                maxLength={64}
                className="rounded-control border border-border bg-raised px-3 py-2 text-sm text-text"
              />
            </label>
            <label className="flex flex-1 flex-col gap-1 text-sm">
              <span className="text-text-secondary">Clé</span>
              <input
                type="password"
                value={key}
                onChange={(event) => setKey(event.target.value)}
                placeholder="Collez la clé — elle ne sera plus jamais affichée"
                autoComplete="off"
                spellCheck={false}
                className="rounded-control border border-border bg-raised px-3 py-2 font-mono text-sm text-text"
              />
            </label>
          </div>

          {formError && (
            <p role="alert" className="text-sm text-status-error">
              {formError}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting || !provider}
            className="mt-1 w-fit rounded-control border border-border px-4 py-2 text-sm font-medium text-text transition-colors duration-150 hover:border-border-interactive disabled:opacity-50"
          >
            {submitting ? "Envoi…" : "Tester et connecter"}
          </button>
        </form>

        {/* Key list */}
        <div className="mt-8">
          <h2 className="text-sm font-semibold text-text-secondary">Clés connectées</h2>
          {keys.length === 0 ? (
            <p className="mt-3 text-sm text-text-tertiary">Aucune clé connectée pour l&apos;instant.</p>
          ) : (
            <ul className="mt-3 flex flex-col divide-y divide-border">
              {keys.map((row) => {
                const status = STATUS_LABELS[row.status];
                return (
                  <li key={row.id} className="flex flex-wrap items-center gap-2 py-3">
                    <span className={`${status.colorClass} text-sm`}>
                      <span aria-hidden="true">{status.glyph}</span>{" "}
                      <span className="text-xs">{status.label}</span>
                    </span>
                    <span className="text-sm font-medium">{row.label}</span>
                    <span className="text-xs text-text-secondary">{row.provider}</span>
                    {row.last4 !== "" && (
                      <span className="font-mono text-xs text-text-secondary">•••• {row.last4}</span>
                    )}

                    {/* Per-key money segment (Story 6.1, active keys only —
                        the counters line lives HERE ONLY, never on the pill,
                        generation cards or the Job strip). */}
                    {row.status === "active" && (() => {
                      const display = keyMoneyRowDisplay(
                        moneyById[row.id]?.money,
                        lastKnownMoney[row.id] ?? null,
                      );
                      const asOf = display.asOfMs === null ? null : formatAsOf(display.asOfMs);
                      return (
                        <span className="flex flex-wrap items-center gap-2">
                          <span
                            className={`font-mono text-xs ${display.lowBalance ? "text-status-warning" : "text-text"}`}
                            title={display.tooltip ?? undefined}
                            // Accessible name (pill idiom): the balance and
                            // its explanation are announced, never hidden
                            // behind the title attribute alone.
                            aria-label={
                              display.tooltip === null
                                ? display.balanceText
                                : `${display.balanceText} — ${display.tooltip}`
                            }
                          >
                            {display.balanceText}
                            {asOf !== null && ` · à ${asOf}`}
                          </span>
                          {display.lowBalance && (
                            <span className="text-xs text-status-warning">
                              <span aria-hidden="true">⚠</span> Solde bas
                            </span>
                          )}
                          {display.usageText !== null && (
                            <span className="font-mono text-xs text-text-secondary">{display.usageText}</span>
                          )}
                        </span>
                      );
                    })()}

                    <span className="ml-auto flex items-center gap-1">
                      {renamingId === row.id ? (
                        <form onSubmit={(event) => void handleRename(event, row.id)} className="flex items-center gap-1">
                          <input
                            type="text"
                            value={renameValue}
                            onChange={(event) => setRenameValue(event.target.value)}
                            maxLength={64}
                            aria-label="Nouveau nom de la clé"
                            className="w-40 rounded-control border border-border bg-raised px-2 py-1 text-sm text-text"
                          />
                          <button
                            type="submit"
                            className="rounded-control border border-border px-2 py-1 text-xs text-text transition-colors duration-150 hover:border-border-interactive"
                          >
                            Enregistrer
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(null);
                              setRenameError(null);
                            }}
                            className="rounded-control px-2 py-1 text-xs text-text-secondary transition-colors duration-150 hover:text-text"
                          >
                            Annuler
                          </button>
                          {renameError && (
                            <span role="alert" className="text-xs text-status-error">
                              {renameError}
                            </span>
                          )}
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setRenamingId(row.id);
                              setRenameValue(row.label);
                            }}
                            className="rounded-control px-2 py-1 text-xs text-text-secondary transition-colors duration-150 hover:text-text"
                          >
                            Renommer
                          </button>
                          {confirmDeleteId === row.id ? (
                            <>
                              <span className="text-xs text-status-error">Supprimer cette clé ?</span>
                              <button
                                type="button"
                                onClick={() => void handleDelete(row.id)}
                                className="rounded-control border border-status-error px-2 py-1 text-xs text-status-error transition-colors duration-150"
                              >
                                Confirmer
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded-control px-2 py-1 text-xs text-text-secondary transition-colors duration-150 hover:text-text"
                              >
                                Annuler
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(row.id)}
                              className="rounded-control px-2 py-1 text-xs text-text-secondary transition-colors duration-150 hover:text-text"
                            >
                              Supprimer
                            </button>
                          )}
                        </>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}
