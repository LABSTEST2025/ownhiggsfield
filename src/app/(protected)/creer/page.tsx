import type { Metadata } from "next";

import { requireSession } from "@/core/auth/session";
import { listGenerationViews } from "@/core/jobs/generation";
import { listKeys } from "@/core/keys";
import { isProviderId } from "@/core/providers/catalog";
import { listActiveImageModels, isCatalogStale } from "@/core/providers/models";
import { getProviderModule } from "@/core/providers/registry";
import { EmptyState } from "@/components/empty-state";
import { GenerationGrid } from "@/components/generation-grid";
import { ParameterChips } from "@/components/parameter-chips";
import type { ParameterSchema } from "@/ports/catalog.port";

/**
 * Créer (Story 1.5 empty state + Story 2.2 parameter chips):
 *  - no active key → the Story 1.5 empty state proposes the Connect step
 *    (decision server-side through core `listKeys`, untouched);
 *  - an active key but an empty/stale catalog → the French info line instead
 *    of broken chips (first-run bootstrap enqueues an immediate sync);
 *  - otherwise → the chips client component fed server-side via core: active
 *    image models (display metadata only) and the adapter-exported parameter
 *    schema per model (AD-10 — the single validation authority), reached
 *    through the registered provider modules. No fetchCatalog call from web.
 */
export const metadata: Metadata = {
  title: "Créer — Nova Studio",
};

export default async function CreerPage() {
  const operator = await requireSession();
  const keys = await listKeys(operator.id);
  const hasActiveKey = keys.some((key) => key.status === "active");

  if (!hasActiveKey) {
    return (
      <EmptyState
        title="Connectez votre première clé"
        line="Connectez une clé API pour commencer à générer — aucune génération sans clé connectée."
        cta={{ label: "Connect / Clés", href: "/" }}
      />
    );
  }

  const models = await listActiveImageModels();
  if (models.length === 0 || (await isCatalogStale())) {
    return (
      <div className="flex flex-col items-center gap-2 px-6 pt-24 pb-28 text-center">
        <h1 className="text-lg font-semibold">Prêt à créer</h1>
        {/* role="status": announces the pending state to assistive tech. The
            page re-renders on the operator's next navigation/reload — the
            daily cron syncs server-side (live updates arrive with Story 2.6). */}
        <p role="status" className="text-sm text-text-tertiary">
          Catalogue en cours de synchronisation…
        </p>
      </div>
    );
  }

  const schemas: Record<string, ParameterSchema> = {};
  const registeredModels: typeof models = [];
  for (const model of models) {
    // A row whose provider is not registered in this process (deployment
    // drift: a provider removed from the register while its rows stay
    // active) must degrade to a skipped model, never a 500 of the whole
    // surface — same log-and-continue tolerance as the sync handler.
    if (!isProviderId(model.provider)) continue;
    registeredModels.push(model);
    const schema = getProviderModule(model.provider).getParameterSchema(model.providerModelId);
    if (schema) schemas[model.providerModelId] = schema;
  }

  return (
    <>
      <ParameterChips models={registeredModels} schemas={schemas} />
      {/* Story 2.5 (UX-DR19): the minimal server-state restore — exact grid
          rendered from the generations rows at page load; running jobs are
          static (no announcement, no live polling UI — Story 2.6). */}
      <GenerationGrid views={await listGenerationViews(operator.id)} />
    </>
  );
}
