import type { Metadata } from "next";

import { EmptyState } from "@/components/empty-state";

/**
 * Bibliothèque (Story 1.5): pinned first-launch empty state — no gallery
 * surfaces exist in Epic 1, so the page is always in this state until the
 * gallery story lands. Static server component: no data read, no client code.
 */
export const metadata: Metadata = {
  title: "Bibliothèque — Nova Studio",
};

export default function BibliothequePage() {
  return (
    <EmptyState
      title="Bibliothèque vide"
      line="Chaque génération atterrira ici avec son coût réel, sa durée et ses paramètres — prête à être téléchargée ou relancée."
      cta={{ label: "Créer", href: "/creer" }}
    />
  );
}
