"use client";

/**
 * Projects manager (Story 3.6, FR-13 / UX-DR14): the Bibliothèque's one-level
 * project rows — create, inline rename, two-step delete. Client component
 * above the filter form, rendered ONLY when the library has rows (the pinned
 * « Bibliothèque vide » empty state stays byte-identical and form-free).
 *
 * The inline rename follows the key-panel idiom (UX-DR14): per-row form,
 * pending `disabled` on the save button. The delete is TWO-STEP inline
 * (« Supprimer » → « Confirmer » + « Annuler ») — a destructive mutation is
 * never one accidental click. Actions go through the server actions (session-
 * guarded, ownership-checked) and a `router.refresh()` re-derives every
 * surface from the server — NO toast on success (the refreshed row IS the
 * confirmation, Story 3.5 idiom); failures surface the action's French copy
 * verbatim via role="alert". No client-owned project state beyond the URL.
 */
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

import { createProjectAction, deleteProjectAction, renameProjectAction } from "@/app/actions/generations";
import type { ProjectRecord } from "@/ports/projects.port";

const SECTION_CLASS = "rounded-panel border border-border bg-surface px-4 py-3";
const INPUT_CLASS =
  "rounded-control border border-border bg-raised px-2 py-1 text-xs text-text";
const PRIMARY_BUTTON_CLASS =
  "rounded-control border border-border-interactive bg-raised px-3 py-1 text-xs text-text";
const GHOST_BUTTON_CLASS =
  "rounded-control px-2 py-1 text-xs text-text-secondary transition-colors duration-150 hover:text-text";
const DANGER_BUTTON_CLASS =
  "rounded-control border border-status-error px-2 py-1 text-xs text-status-error transition-colors duration-150";
const ERROR_CLASS = "text-xs text-status-error";

/** The action's French copy always arrives — this is the network-crash path. */
const MANAGER_FAILURE_FALLBACK = "L'opération a échoué. Réessayez dans un instant.";

export function ProjectsManager({ projects }: { projects: readonly ProjectRecord[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renamePending, setRenamePending] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const submitCreate = (event: FormEvent) => {
    event.preventDefault();
    setCreating(true);
    setCreateError(null);
    createProjectAction(name)
      .then((result) => {
        if (result.ok) {
          setName("");
          router.refresh();
        } else {
          setCreateError(result.error ?? MANAGER_FAILURE_FALLBACK);
        }
      })
      .catch(() => setCreateError(MANAGER_FAILURE_FALLBACK))
      .finally(() => setCreating(false));
  };

  const startRename = (project: ProjectRecord) => {
    // Review patch: the manager's interaction states are exclusive — a
    // pending rename keeps the form on ITS row (the in-flight `.then` owns
    // the form state), and an armed two-step delete is cleared so a
    // cancelled rename can never re-reveal a forgotten confirmation.
    if (renamePending) return;
    setConfirmDeleteId(null);
    setRenamingId(project.id);
    setRenameValue(project.name);
    setRenameError(null);
  };

  const submitRename = (event: FormEvent) => {
    event.preventDefault();
    if (renamingId === null) return;
    setRenamePending(true);
    setRenameError(null);
    renameProjectAction(renamingId, renameValue)
      .then((result) => {
        if (result.ok) {
          setRenamingId(null);
          setRenameValue("");
          router.refresh();
        } else {
          setRenameError(result.error ?? MANAGER_FAILURE_FALLBACK);
        }
      })
      .catch(() => setRenameError(MANAGER_FAILURE_FALLBACK))
      .finally(() => setRenamePending(false));
  };

  const submitDelete = (projectId: string) => {
    setDeletePending(true);
    setDeleteError(null);
    deleteProjectAction(projectId)
      .then((result) => {
        if (result.ok) {
          setConfirmDeleteId(null);
          router.refresh();
        } else {
          setDeleteError(result.error ?? MANAGER_FAILURE_FALLBACK);
        }
      })
      .catch(() => setDeleteError(MANAGER_FAILURE_FALLBACK))
      .finally(() => setDeletePending(false));
  };

  return (
    <section aria-label="Projets" className={SECTION_CLASS}>
      <h2 className="text-sm font-semibold text-text-secondary">Projets</h2>
      <form onSubmit={submitCreate} className="mt-2 flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs text-text-secondary">
          <span>Nouveau projet</span>
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={64}
            placeholder="ex. Série TikTok printemps"
            disabled={creating}
            className={INPUT_CLASS}
          />
        </label>
        <button type="submit" disabled={creating} className={PRIMARY_BUTTON_CLASS}>
          Créer
        </button>
      </form>
      {createError !== null && (
        <p role="alert" className={`mt-1 ${ERROR_CLASS}`}>
          {createError}
        </p>
      )}
      {projects.length === 0 ? (
        <p className="mt-3 text-sm text-text-tertiary">Aucun projet pour l&apos;instant.</p>
      ) : (
        <ul className="mt-3 flex flex-col divide-y divide-border">
          {projects.map((project) => (
            <li key={project.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="text-sm font-medium">{project.name}</span>
              <span className="ml-auto flex items-center gap-1">
                {renamingId === project.id ? (
                  <form
                    onSubmit={submitRename}
                    className="flex items-center gap-1"
                    aria-label="Renommer le projet"
                  >
                    <input
                      type="text"
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      maxLength={64}
                      aria-label="Nouveau nom du projet"
                      className={INPUT_CLASS}
                    />
                    <button
                      type="submit"
                      disabled={renamePending}
                      className={PRIMARY_BUTTON_CLASS}
                    >
                      Enregistrer
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenamingId(null);
                        setRenameError(null);
                      }}
                      className={GHOST_BUTTON_CLASS}
                    >
                      Annuler
                    </button>
                    {renameError !== null && (
                      <span role="alert" className={ERROR_CLASS}>
                        {renameError}
                      </span>
                    )}
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => startRename(project)}
                      className={GHOST_BUTTON_CLASS}
                    >
                      Renommer
                    </button>
                    {confirmDeleteId === project.id ? (
                      <>
                        <span className="text-xs text-status-error">
                          Supprimer ce projet ?
                        </span>
                        <button
                          type="button"
                          disabled={deletePending}
                          onClick={() => void submitDelete(project.id)}
                          className={DANGER_BUTTON_CLASS}
                        >
                          Confirmer
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className={GHOST_BUTTON_CLASS}
                        >
                          Annuler
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(project.id);
                          setDeleteError(null);
                        }}
                        className={GHOST_BUTTON_CLASS}
                      >
                        Supprimer
                      </button>
                    )}
                  </>
                )}
              </span>
              {confirmDeleteId === project.id && deleteError !== null && (
                <span role="alert" className={`w-full ${ERROR_CLASS}`}>
                  {deleteError}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
