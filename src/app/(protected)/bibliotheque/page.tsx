import type { Metadata } from "next";

import { EmptyState } from "@/components/empty-state";
import { GalleryFilters, GalleryNoResults, type GalleryFilterValues } from "@/components/gallery-filters";
import {
  LIBRARY_EMPTY_CTA,
  LIBRARY_EMPTY_LINE,
  LIBRARY_EMPTY_TITLE,
} from "@/components/library-empty-state";
import { GenerationGallery } from "@/components/generation-viewer";
import { ProjectsManager } from "@/components/projects-manager";
import { requireSession } from "@/core/auth/session";
import { listProjects } from "@/core/projects";
import {
  listGenerationModelOptions,
  listGenerationViews,
  type GenerationListFilters,
} from "@/core/jobs/generation";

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
 *
 * Story 3.5 (FR-13 / UX-DR20): the searchParams seam — type/model/favorites
 * filters and prompt search ride the URL (the ONLY filter state, restored by
 * back/forward natively). Params are validated AT THE EDGE like Créer's
 * Story 3.4 lesson: Next repeats keys as arrays — the FIRST value wins; an
 * unknown kind/model and an empty/whitespace query are DROPPED (the filter
 * is ignored, never an error). ONE core read applies the filters over the
 * SAME bounded rows the unfiltered gallery reads (AD-5 — filtered-out rows
 * never mint URLs), and `listGenerationModelOptions` derives the model
 * options from those same rows. Zero generations at all keeps the pinned
 * « Bibliothèque vide » empty state WITHOUT the filter form; a filtered
 * combination matching nothing renders « Aucun résultat » (never a bare
 * empty grid). Story 3.6: the project filter rides the SAME seam (validated
 * against the owned projects — bogus/foreign dropped, never an error) and
 * the project manager renders above the filter form ONLY where the library
 * has rows — the pinned « Bibliothèque vide » empty state stays untouched
 * and form-free.
 */
export const metadata: Metadata = {
  title: "Bibliothèque — Nova Studio",
};

export default async function BibliothequePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const operator = await requireSession();
  const params = await searchParams;
  // Next repeats keys as arrays — the FIRST value wins (single-valued in
  // every URL the app pushes; arrays only arrive from hand-crafted URLs).
  const first = (value: string | string[] | undefined): string | null =>
    Array.isArray(value) ? (value[0] ?? null) : typeof value === "string" ? value : null;

  // The closed type vocabulary: image/vidéo ONLY — anything else (e.g.
  // `kind=audio`) is dropped, the filter ignored.
  const kindRaw = first(params.kind);
  const kind = kindRaw === "image" || kindRaw === "video" ? kindRaw : null;

  // The model options read rides the SAME bounded rows (no unbounded scan):
  // an unknown model id degrades to no filter, never an error.
  const models = await listGenerationModelOptions(operator.id);
  const modelIdRaw = first(params.model);
  const modelId =
    modelIdRaw !== null && models.some((model) => model.id === modelIdRaw) ? modelIdRaw : null;

  // `favorite=1` is favorites-only — any other value is dropped.
  const favoritesOnly = first(params.favorite) === "1";

  // An empty/whitespace query is dropped (the search filter is ignored).
  const queryRaw = first(params.q);
  const query = queryRaw !== null && queryRaw.trim() !== "" ? queryRaw.trim() : null;

  // Story 3.6: the project filter rides the SAME searchParams seam. The id is
  // validated against the operator's OWNED projects — a bogus or
  // project-foreign id is DROPPED at the edge (no filter, never an error);
  // the empty value (« Sans projet ») is no filter either.
  const projects = await listProjects(operator.id);
  const projectIdRaw = first(params.project);
  const projectId =
    projectIdRaw !== null &&
    projectIdRaw !== "" &&
    projects.some((project) => project.id === projectIdRaw)
      ? projectIdRaw
      : null;

  const values: GalleryFilterValues = { kind, modelId, favoritesOnly, projectId, query };
  const hasActiveFilters =
    kind !== null || modelId !== null || favoritesOnly || projectId !== null || query !== null;
  const filters: GenerationListFilters = {};
  if (kind !== null) filters.kind = kind;
  if (modelId !== null) filters.modelId = modelId;
  if (favoritesOnly) filters.favoritesOnly = true;
  if (projectId !== null) filters.projectId = projectId;
  if (query !== null) filters.query = query;

  const views = await listGenerationViews(operator.id, hasActiveFilters ? filters : undefined);

  if (views.length === 0) {
    // Zero generations at all: `models` derives from the SAME bounded rows —
    // empty options ⟺ zero rows — so this is the « Bibliothèque vide » case
    // (pinned Story 1.5 empty state, byte-identical, WITHOUT the filter form).
    if (models.length === 0) {
      return (
        <EmptyState
          title={LIBRARY_EMPTY_TITLE}
          line={LIBRARY_EMPTY_LINE}
          cta={LIBRARY_EMPTY_CTA}
        />
      );
    }
    // Rows exist but the filter/search combination matched nothing (filters
    // are necessarily active here — without filters the bounded listing
    // IS the result): « Aucun résultat », never a bare empty grid. Story 3.6:
    // the manager rides along (the library still HAS rows — only this
    // filtered view is empty) so the operator can fix their projects.
    return (
      <div className="flex flex-col gap-3">
        <ProjectsManager projects={projects} />
        <GalleryFilters values={values} models={models} projects={projects} />
        <GalleryNoResults values={values} models={models} projects={projects} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <ProjectsManager projects={projects} />
      <GalleryFilters values={values} models={models} projects={projects} />
      <GenerationGallery views={views} projects={projects} />
    </div>
  );
}