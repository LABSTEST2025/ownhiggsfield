"use client";

/**
 * Toasts (Story 1.3, UX-DR14): terminal states of the key test land here.
 * aria-live region; role=status for pending/success, role=alert for failures.
 * Key errors and job failures are visually distinct — key icon + label word
 * (« Clé » vs « Tâche ») + error colour — never colour alone.
 */
import { useCallback, useRef, useState } from "react";

export type ToastKind =
  | "pending"
  | "success"
  | "job-success"
  | "download"
  | "variation"
  | "deletion"
  | "key-error"
  | "job-error";

export interface ToastItem {
  id: string;
  kind: ToastKind;
  title: string;
  message?: string;
  /** Story 3.7: the destructive confirmation's « Annuler » accent text-button
   *  (UX-DR12) — a real button, tab-reachable (UX-DR17). An action toast is
   *  HOST-OWNED: the generic ✕ dismiss never renders on it — dismissing it
   *  manually would kill the affordance while the host's decision (grace
   *  window) is still pending. */
  action?: { label: string; onAction: () => void };
}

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

function JobIcon({ className }: { className?: string }) {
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
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 3" />
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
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
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5" />
    </svg>
  );
}

function ClockIcon({ className }: { className?: string }) {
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
      <circle cx="12" cy="12" r="9" />
      <path d="M12 12h.01" />
      <path d="M12 7a5 5 0 1 0 4.9 6h-.4" />
    </svg>
  );
}

/** Story 3.7: the deletion toast's small trash glyph. */
function TrashIcon({ className }: { className?: string }) {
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
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M6 6l1 14a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-14" />
      <path d="M10 11v6m4-6v6" />
    </svg>
  );
}

const KIND_STYLES: Record<
  ToastKind,
  { role: "status" | "alert"; label: string; colorClass: string; icon: (p: { className?: string }) => React.ReactNode }
> = {
  pending: { role: "status", label: "Test", colorClass: "text-status-running", icon: ClockIcon },
  success: { role: "status", label: "Connecté", colorClass: "text-status-success", icon: CheckIcon },
  // Story 2.6 completions: the « Tâche » label word keeps job toasts distinct
  // from the key-test « Connecté » while reusing the success treatment.
  "job-success": {
    role: "status",
    label: "Tâche",
    colorClass: "text-status-success",
    icon: CheckIcon,
  },
  // Story 3.3 downloads: the « Téléchargement » label word keeps the
  // download confirmation distinct from the key-test « Connecté » while
  // reusing the success treatment.
  download: {
    role: "status",
    label: "Téléchargement",
    colorClass: "text-status-success",
    icon: CheckIcon,
  },
  // Story 3.4 variations: the « Variation » label word keeps the variation
  // confirmation distinct from the key-test « Connecté » while reusing the
  // success treatment (the « Connecté » lesson of Story 3.3).
  variation: {
    role: "status",
    label: "Variation",
    colorClass: "text-status-success",
    icon: CheckIcon,
  },
  // Story 3.7 deletions: the destructive confirmation — the « Suppression »
  // label word + error colour keep it visually distinct, while role="status"
  // (the cancellation is reversible at push time, never an alarm).
  deletion: {
    role: "status",
    label: "Suppression",
    colorClass: "text-status-error",
    icon: TrashIcon,
  },
  "key-error": { role: "alert", label: "Clé", colorClass: "text-status-error", icon: KeyIcon },
  "job-error": { role: "alert", label: "Tâche", colorClass: "text-status-error", icon: JobIcon },
};

export function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss?: (id: string) => void;
}) {
  return (
    // aria-live: terminal states announced without stealing focus.
    <div aria-live="polite" className="fixed bottom-4 right-4 z-50 flex w-[320px] flex-col gap-2">
      {toasts.map((toast) => {
        const style = KIND_STYLES[toast.kind];
        const Icon = style.icon;
        return (
          <div
            key={toast.id}
            role={style.role}
            className="rounded-panel border border-border bg-raised p-3 transition-opacity duration-150"
          >
            <div className="flex items-start gap-2">
              <span className={`${style.colorClass} mt-0.5 shrink-0`}>
                <Icon className="size-4" />
              </span>
              <div className="min-w-0">
                <p className={`text-sm font-medium ${style.colorClass}`}>
                  <span className="sr-only">{style.label}&nbsp;: </span>
                  {toast.title}
                </p>
                {toast.message && (
                  <p className="mt-1 text-xs text-text-secondary">{toast.message}</p>
                )}
              </div>
              {/* Story 3.7: the destructive confirmation's « Annuler » accent
                  text-button (UX-DR12) — a real button in the permanent tab
                  order (UX-DR17). Action toasts render NO ✕ dismiss: the
                  host owns their lifecycle. */}
              {toast.action && (
                <button
                  type="button"
                  onClick={toast.action.onAction}
                  className="ml-auto shrink-0 text-xs font-medium text-accent transition-opacity duration-150 hover:opacity-80"
                >
                  {toast.action.label}
                </button>
              )}
              {onDismiss && !toast.action && (
                <button
                  type="button"
                  onClick={() => onDismiss(toast.id)}
                  aria-label="Fermer la notification"
                  className="ml-auto shrink-0 rounded-control px-1 text-xs text-text-tertiary transition-colors duration-150 hover:text-text"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Toast state hook — push() returns the id; auto-dismiss after 6 s for
 * terminal states (pending toasts live until replaced). Story 3.7: an
 * `options.persist` toast skips the 6 s auto-dismiss (like pending) and is
 * dismissed by its host — the deletion toast must outlive the whole grace
 * window or its « Annuler » affordance would die mid-window.
 */
export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback(
    (
      kind: ToastKind,
      title: string,
      message?: string,
      options?: { persist?: boolean; action?: ToastItem["action"] },
    ): string => {
      counter.current += 1;
      const id = `toast-${counter.current}`;
      setToasts((current) => [
        // A terminal push replaces EVERY pending « Test en cours… » toast —
        // a stale pending toast would linger forever otherwise. Pending
        // toasts stay until a terminal push or a same-title replacement.
        ...current.filter((t) =>
          kind === "pending"
            ? !(t.kind === "pending" && t.title === title)
            : t.kind !== "pending",
        ),
        { id, kind, title, message, action: options?.action },
      ]);
      if (kind !== "pending" && options?.persist !== true) {
        setTimeout(() => dismiss(id), 6000);
      }
      return id;
    },
    [dismiss],
  );

  return { toasts, push, dismiss };
}
