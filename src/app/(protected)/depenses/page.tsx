import type { Metadata } from "next";

import { EmptyState } from "@/components/empty-state";

/**
 * Dépenses (Story 1.5): pinned first-launch empty state — no spend data
 * surfaces exist in Epic 1, so the page is always in this state until the
 * spend story lands. Static server component: no data read, no client code.
 */
export const metadata: Metadata = {
  title: "Dépenses — Nova Studio",
};

export default function DepensesPage() {
  return (
    <EmptyState
      title="Aucune génération pour l'instant"
      line="Les dépenses apparaîtront ici, dérivées exactement de vos enregistrements de galerie — par jour, modèle et fournisseur."
      cta={{ label: "Créer", href: "/creer" }}
    />
  );
}
