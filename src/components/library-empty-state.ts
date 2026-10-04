/**
 * The « Bibliothèque vide » empty-state copy — ONE shared source (Story 3.7).
 * Consumed by BOTH surfaces that render it: the Bibliothèque page's pinned
 * server state (zero generations at all) and the gallery host's client-side
 * state (the gallery emptied through deletion — UX-DR13). Hand-maintained
 * duplication would drift; the review triage pinned the shared constants.
 */
export const LIBRARY_EMPTY_TITLE = "Bibliothèque vide";

export const LIBRARY_EMPTY_LINE =
  "Chaque génération atterrira ici avec son coût réel, sa durée et ses paramètres — prête à être téléchargée ou relancée.";

export const LIBRARY_EMPTY_CTA: { label: string; href: string } = {
  label: "Créer",
  href: "/creer",
};