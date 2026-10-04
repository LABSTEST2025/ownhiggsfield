"use client";

/**
 * Cancel button (Story 2.5): the minimal grid's only interactive element —
 * on a queued row it cancels the matching pg-boss job, on a running row it
 * commits the row `cancelled` and enqueues the best-effort provider stop.
 * A failed action is SURFACED with a French role=alert (never swallowed) and
 * the promise is caught (no unhandled rejection).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";

import { cancelGenerationAction } from "@/app/actions/generations";

const GENERIC_FAILURE = "L'annulation a échoué. Réessayez dans un instant.";

export function GenerationCancelButton({ generationId }: { generationId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <button
        type="button"
        disabled={pending}
        className="rounded-control border border-border-interactive px-[10px] py-[5px] text-xs text-text transition-opacity duration-150 disabled:opacity-60"
        onClick={() => {
          setPending(true);
          setError(null);
          cancelGenerationAction(generationId)
            .then((result) => {
              if (!result.ok) setError(result.error ?? GENERIC_FAILURE);
              else router.refresh(); // the server grid re-renders the cancelled state
            })
            .catch(() => setError(GENERIC_FAILURE))
            .finally(() => setPending(false));
        }}
      >
        Annuler
      </button>
      {error !== null && (
        <p role="alert" className="flex items-center gap-1.5 text-xs text-status-warning">
          <span aria-hidden="true">⚠</span>
          <span>{error}</span>
        </p>
      )}
    </>
  );
}
