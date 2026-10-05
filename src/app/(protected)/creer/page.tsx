import type { Metadata } from "next";

import { requireSession } from "@/core/auth/session";
import {
  getGenerationReferencePrefill,
  getGenerationReusePrefill,
  listGenerationViews,
  type GenerationReusePrefillReference,
} from "@/core/jobs/generation";
import { listKeys } from "@/core/keys";
import { isProviderId } from "@/core/providers/catalog";
import {
  listActiveImageModels,
  listActiveVideoModels,
  isCatalogStale,
  resolveParameterSchema,
} from "@/core/providers/models";
import { EmptyState } from "@/components/empty-state";
import { GenerationLive } from "@/components/generation-live";
import { ParameterChips } from "@/components/parameter-chips";
import type { PromptBarReferences } from "@/components/prompt-bar";
import type { ParameterSchema } from "@/ports/catalog.port";

/**
 * Créer (Story 1.5 empty state + Story 2.2 parameter chips + Story 2.6 live
 * tracking):
 *  - no active key → the Story 1.5 empty state proposes the Connect step
 *    (decision server-side through core `listKeys`, untouched);
 *  - an active key but an empty/stale catalog → the French info line instead
 *    of broken chips (first-run bootstrap enqueues an immediate sync);
 *  - otherwise → the live tracking surface fed server-side via core: active
 *    image models and the parameter schema per model through core's
 *    `resolveParameterSchema` (Story 5.2 — surface-built schema first, the
 *    adapter-exported static schema as fallback; AD-10). No fetchCatalog
 *    call from web.
 *
 * The composition IS the tab-order floor (UX-DR18): nav → Balance pill →
 * JOB STRIP → chips → slots → prompt → Generate. `GenerationLive` renders
 * ToastViewport + JobStrip, then its `children` (the ParameterChips composer
 * — chips → slots → prompt bar, the prompt bar still the composer's last
 * element), then the grid BELOW. The strip is never rendered after the
 * composer. Page-load restore is static: the server views seed the live
 * client, which announces nothing for states already visible at mount.
 *
 * Story 3.4 (reproducibility): the Bibliothèque navigations land here as
 * `?reuse=<id>` (Réutiliser les paramètres) and `?reference=<id>` (Utiliser
 * comme référence) — the searchParams seam between two server pages. The
 * prefill is read server-side per request through the core reads (AD-9: the
 * signed reference thumbnails are minted per request, never persisted); an
 * absent/foreign id degrades to plain Créer (no prefill, no error surface)
 * and `reuse` wins over `reference` when both are present.
 */
export const metadata: Metadata = {
  title: "Créer — Nova Studio",
};

/** A prefill reference list → the full slot record the PromptBar consumes. */
function prefillRecord(
  entries: readonly GenerationReusePrefillReference[],
): PromptBarReferences {
  const record: PromptBarReferences = {
    depart: null,
    fin: null,
    personnage: null,
    style: null,
  };
  for (const entry of entries) {
    // The slot vocabulary is closed — a direct assignment keeps the pin.
    record[entry.slot] = {
      url: entry.url,
      contentType: entry.contentType,
      sourceGenerationId: entry.sourceGenerationId,
      sourceKey: entry.sourceKey,
    };
  }
  return record;
}

export default async function CreerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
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

  // Story 5.4: BOTH modalities feed the composer — image rows first, video
  // rows after (the merged list is the composer's order and the stale/empty
  // gate's input: a video-only catalog is a renderable catalog).
  const [imageModels, videoModels] = await Promise.all([
    listActiveImageModels(),
    listActiveVideoModels(),
  ]);
  const models = [...imageModels, ...videoModels];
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
    // surface — same log-and-continue tolerance as the sync handler. The
    // resolver also guards drift internally (surface first, static
    // fallback, Story 5.2).
    if (!isProviderId(model.provider)) continue;
    registeredModels.push(model);
    const schema = resolveParameterSchema(model);
    if (schema) schemas[model.providerModelId] = schema;
  }

  // Story 3.4: the reproduction seam — `reuse` wins over `reference`. Every
  // read is ownership-checked in core; a null read degrades to plain Créer.
  // Next repeats keys as arrays — the FIRST value wins (single-valued in
  // every URL the app pushes; arrays only arrive from hand-crafted URLs).
  const { reuse, reference } = await searchParams;
  const first = (value: string | string[] | undefined): string | null =>
    Array.isArray(value) ? (value[0] ?? null) : typeof value === "string" ? value : null;
  const reuseId = first(reuse);
  const referenceId = first(reference);
  let initialPrompt: string | undefined;
  let initialModelId: string | undefined;
  let initialValues: Record<string, unknown> | undefined;
  let initialReferences: PromptBarReferences | undefined;
  if (reuseId !== null) {
    const prefill = await getGenerationReusePrefill(operator.id, reuseId);
    if (prefill !== null) {
      initialPrompt = prefill.prompt;
      initialModelId = prefill.modelId;
      initialValues = prefill.params;
      initialReferences = prefillRecord(prefill.references);
    }
  } else if (referenceId !== null) {
    const prefill = await getGenerationReferencePrefill(operator.id, referenceId);
    if (prefill !== null) {
      initialReferences = prefillRecord([prefill]);
    }
  }

  return (
    <GenerationLive views={await listGenerationViews(operator.id)}>
      <ParameterChips
        models={registeredModels}
        schemas={schemas}
        initialValues={initialValues}
        initialPrompt={initialPrompt}
        initialModelId={initialModelId}
        initialReferences={initialReferences}
      />
    </GenerationLive>
  );
}
