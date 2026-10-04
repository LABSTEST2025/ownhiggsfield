/**
 * Bibliothèque filter chrome (Story 3.5, FR-13 / UX-DR17/DR20): the native
 * GET filter form and the « Aucun résultat » block. Server-safe module (no
 * "use client" — zero client JS): the form submits to /bibliotheque and the
 * URL is the ONLY filter state (back/forward restores it natively); every
 * control is a standard labeled input in permanent tab order (select type →
 * select modèle → checkbox favoris → search prompt → Filtrer submit).
 * Copy is hardcoded French; design tokens/classes only.
 */
import Link from "next/link";

/** The page's APPLIED filter values (validated — bogus params never reach here). */
export interface GalleryFilterValues {
  kind: "image" | "video" | null;
  modelId: string | null;
  favoritesOnly: boolean;
  projectId: string | null;
  query: string | null;
}

/** One model option of the operator's bounded listing (core listGenerationModelOptions). */
export interface GalleryModelOption {
  id: string;
  label: string;
}

/** One project option of the operator's one-level projects (core listProjects). */
export interface GalleryProjectOption {
  id: string;
  name: string;
}

const FORM_CLASS = "flex flex-wrap items-end gap-3 rounded-panel border border-border bg-surface px-4 py-3";
const FIELD_CLASS = "flex flex-col gap-1 text-xs text-text-secondary";
const CONTROL_CLASS =
  "rounded-control border border-border bg-raised px-2 py-1 text-xs text-text";
const CHECKBOX_CLASS = "flex items-center gap-1.5 text-xs text-text-secondary";
const SUBMIT_CLASS =
  "rounded-control border border-border-interactive bg-raised px-3 py-1 text-xs text-text";

/**
 * THE filter form: a native GET form (no client JS) whose controls reflect
 * the active filter values — submitting replaces the query string wholesale
 * (the URL is the state; « Réinitialiser » in the no-results block is a
 * plain link back to /bibliotheque).
 */
export function GalleryFilters({
  values,
  models,
  projects,
}: {
  values: GalleryFilterValues;
  models: readonly GalleryModelOption[];
  /** Story 3.6: the operator's one-level projects (the select's options) —
   *  the option « Sans projet » is the empty value (no project filter). */
  projects: readonly GalleryProjectOption[];
}) {
  return (
    <form action="/bibliotheque" method="get" className={FORM_CLASS} aria-label="Filtres de la bibliothèque">
      <label className={FIELD_CLASS}>
        <span>Type</span>
        <select name="kind" defaultValue={values.kind ?? ""} className={CONTROL_CLASS}>
          <option value="">Tous les types</option>
          <option value="image">Images</option>
          <option value="video">Vidéos</option>
        </select>
      </label>
      <label className={FIELD_CLASS}>
        <span>Modèle</span>
        <select name="model" defaultValue={values.modelId ?? ""} className={CONTROL_CLASS}>
          <option value="">Tous les modèles</option>
          {models.map((model) => (
            <option key={model.id} value={model.id}>
              {model.label}
            </option>
          ))}
        </select>
      </label>
      <label className={FIELD_CLASS}>
        <span>Projet</span>
        <select name="project" defaultValue={values.projectId ?? ""} className={CONTROL_CLASS}>
          <option value="">Sans projet</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </label>
      <label className={CHECKBOX_CLASS}>
        <input
          type="checkbox"
          name="favorite"
          value="1"
          defaultChecked={values.favoritesOnly}
          className="size-3.5"
        />
        <span>Favoris uniquement</span>
      </label>
      <label className={FIELD_CLASS}>
        <span>Recherche</span>
        <input
          type="search"
          name="q"
          defaultValue={values.query ?? ""}
          placeholder="Rechercher un prompt…"
          className={CONTROL_CLASS}
        />
      </label>
      <button type="submit" className={SUBMIT_CLASS}>
        Filtrer
      </button>
    </form>
  );
}

/**
 * The « Aucun résultat » block: a filtered combination matched nothing —
 * the active (applied ONLY) filters are restated in French and a
 * « Réinitialiser » link navigates back to the unfiltered gallery. The
 * « Bibliothèque vide » empty state NEVER renders here.
 */
export function GalleryNoResults({
  values,
  models,
  projects,
}: {
  values: GalleryFilterValues;
  models: readonly GalleryModelOption[];
  projects: readonly GalleryProjectOption[];
}) {
  // Only the APPLIED filters are restated (the I/O matrix) — each line is
  // the closed French copy of one filter dimension.
  const restated: string[] = [];
  if (values.kind === "image") restated.push("type : images");
  if (values.kind === "video") restated.push("type : vidéos");
  if (values.modelId !== null) {
    const label = models.find((model) => model.id === values.modelId)?.label ?? values.modelId;
    restated.push(`modèle : ${label}`);
  }
  if (values.favoritesOnly) restated.push("favoris uniquement");
  if (values.projectId !== null) {
    const name = projects.find((project) => project.id === values.projectId)?.name ?? values.projectId;
    restated.push(`projet : ${name}`);
  }
  if (values.query !== null) restated.push(`recherche : « ${values.query} »`);

  return (
    <div className="flex flex-col items-center gap-2 rounded-panel border border-border bg-surface px-6 py-10 text-center">
      <h2 className="text-lg font-semibold">Aucun résultat</h2>
      <p className="text-sm text-text-tertiary">
        Aucune génération ne correspond aux filtres actifs : {restated.join(" · ")}.
      </p>
      <Link
        href="/bibliotheque"
        className="rounded-control border border-border-interactive bg-raised px-3 py-1 text-xs text-text"
      >
        Réinitialiser
      </Link>
    </div>
  );
}