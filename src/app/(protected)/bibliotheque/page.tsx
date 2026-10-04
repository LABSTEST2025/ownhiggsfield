import type { Metadata } from "next";

import { EmptyState } from "@/components/empty-state";
import { GenerationGallery } from "@/components/generation-viewer";
import { requireSession } from "@/core/auth/session";
import { listGenerationViews } from "@/core/jobs/generation";

/**
 * Bibliothèque (Story 3.1 — FR-13 / AD-4): the durable read surface over the
 * generation rows. Async server component, house Créer idiom (requireSession
 * → core read directly, no client polling — the page refreshes on navigation
 * like Créer): `listGenerationViews` is THE bounded read (newest-50 terminal
 * + all active, per-request signed URLs, per-card degrade), the gallery lists
 * ALL terminal states together (completed, failed, cancelled) as the same
 * five-state cards, and zero views falls back to the pinned Story 1.5 empty
 * state, unchanged.
 *
 * Story 3.2: the grid renders through the `GenerationGallery` client host so
 * a completed card's « Voir » opens the fullscreen dossier viewer — the page
 * payload itself never embeds dossiers (the viewer fetches its detail on
 * open, AD-9).
 */
export const metadata: Metadata = {
  title: "Bibliothèque — Nova Studio",
};

export default async function BibliothequePage() {
  const operator = await requireSession();
  const views = await listGenerationViews(operator.id);

  if (views.length === 0) {
    return (
      <EmptyState
        title="Bibliothèque vide"
        line="Chaque génération atterrira ici avec son coût réel, sa durée et ses paramètres — prête à être téléchargée ou relancée."
        cta={{ label: "Créer", href: "/creer" }}
      />
    );
  }

  return <GenerationGallery views={views} />;
}
