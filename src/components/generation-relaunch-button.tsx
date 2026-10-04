"use client";

/**
 * Relaunch button (Story 2.7): one click on a failed/cancelled card creates a
 * NEW queued generation with the same prompt/model/params/references and a
 * freshly recomputed frozen estimate — the original card persists. Accent
 * treatment (the card's primary action). A failed relaunch is SURFACED with a
 * French role=alert (never swallowed) and the promise is caught (no unhandled
 * rejection); success announces via role=status and refreshes the server grid.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";

import { relaunchGenerationAction } from "@/app/actions/generations";

const GENERIC_FAILURE = "La relance a échoué. Réessayez dans un instant.";

export function GenerationRelaunchButton({ generationId }: { generationId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [relaunched, setRelaunched] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <button
        type="button"
        disabled={pending}
        className="rounded-control bg-accent px-[10px] py-[5px] text-xs font-semibold text-accent-text transition-opacity duration-150 disabled:opacity-60"
        onClick={() => {
          setPending(true);
          setError(null);
          setRelaunched(false);
          relaunchGenerationAction(generationId)
            .then((result) => {
              if (!result.ok) setError(result.error ?? GENERIC_FAILURE);
              else {
                setRelaunched(true);
                router.refresh(); // the server grid renders the NEW queued row
              }
            })
            .catch(() => setError(GENERIC_FAILURE))
            .finally(() => setPending(false));
        }}
      >
        Relancer
      </button>
      {relaunched && (
        <p role="status" className="flex items-center gap-1.5 text-xs text-text-secondary">
          <span>Génération relancée</span>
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
