"use client";

/**
 * Key panel (Story 1.3, UX-DR14) — the Connect / Clés surface on the protected
 * landing. Row-first add: guided link to the provider's key-creation page,
 * masked paste field, immediate test-in-progress state, terminal result as a
 * toast (key errors visually distinct from job failures). Rows show provider,
 * label, last4 (mono) and status icon+label — never the key in clear; inline
 * rename; delete with confirmation.
 */
import { useCallback, useRef, useState } from "react";

import {
  addKeyAction,
  deleteKeyAction,
  keysSnapshotAction,
  renameKeyAction,
} from "@/app/actions/keys";
import {
  validateKeyInput,
  KeyValidationError,
} from "@/core/keys";
import type { KeySnapshot } from "@/core/keys";
import { getCatalogEntry, PROVIDER_IDS } from "@/core/providers/catalog";
import type { ProviderId } from "@/core/providers/catalog";
import { INTERNAL_KEY_FAILURE_MESSAGE, PLAIN_LANGUAGE_ERRORS } from "@/core/errors";
import type { SafeKeyRecord } from "@/ports/key-store.port";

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
  // Per-key polling: overlapping adds each poll their own key (a single-flight
  // guard would silently drop the second key's terminal toast).
  const pollingRef = useRef<Set<string>>(new Set());
  // Keys deleted from this panel while a poll was in flight — the poller's
  // "deleted" outcome is then local news, not a toast-worthy surprise.
  const locallyDeletedRef = useRef<Set<string>>(new Set());

  const { toasts, push, dismiss } = useToasts();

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
