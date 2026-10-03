import type { Metadata } from "next";

import { requireSession } from "@/core/auth/session";
import { listKeys } from "@/core/keys";
import { EmptyState } from "@/components/empty-state";

/**
 * Créer (Story 1.5, UX-DR13): no key → no generation, so the first-launch
 * empty state proposes the Connect step first. The decision is made
 * server-side through core (`listKeys`): a key counts as connected only with
 * `status: "active"` — pending/failed keys are not connected. With an active
 * key the operator still cannot generate in Epic 1, so a neutral placeholder
 * (no misleading Connect CTA) holds the place until Epic 2 replaces the page.
 */
export const metadata: Metadata = {
  title: "Créer — Nova Studio",
};

export default async function CreerPage() {
  const operator = await requireSession();
  const keys = await listKeys(operator.id);
  const hasActiveKey = keys.some((key) => key.status === "active");

  return hasActiveKey ? (
    <EmptyState
      title="Prêt à créer"
      line="Votre clé est connectée. La surface de création arrive avec la prochaine étape du parcours."
    />
  ) : (
    <EmptyState
      title="Connectez votre première clé"
      line="Connectez une clé API pour commencer à générer — aucune génération sans clé connectée."
      cta={{ label: "Connect / Clés", href: "/" }}
    />
  );
}
