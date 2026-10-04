/**
 * Bibliothèque loading shell (Story 3.1 — UX-DR22 / AC skeleton): the route
 * segment's instant loading state (framework-idiomatic `loading.tsx`, which
 * wraps the server component in a Suspense boundary) rendering static,
 * surface-colored rounded blocks echoing the gallery card anatomy — three
 * text lines (state · excerpt · model) then the media block, then the meta
 * line, per cell. NO animation: shimmer is exclusive to running jobs
 * (`animate-pulse` is banned here). No section label: the content is
 * `aria-hidden` presentation only, and a labeled region with no accessible
 * content would be announced as empty.
 */

import { GALLERY_GRID_CLASS } from "@/components/generation-grid";

/** Representative skeleton cells (no read, purely static markup). */
const SKELETON_CELLS = 9;

export default function Loading() {
  return (
    <section className="flex flex-col gap-2">
      <ul aria-hidden="true" className={GALLERY_GRID_CLASS}>
        {Array.from({ length: SKELETON_CELLS }, (_, index) => (
          <li
            key={index}
            className="flex flex-col gap-1.5 rounded-panel border border-border bg-surface px-4 py-3"
          >
            <div className="h-3 w-24 rounded-control bg-raised" />
            <div className="h-4 w-3/4 rounded-control bg-raised" />
            <div className="h-3 w-1/3 rounded-control bg-raised" />
            <div className="h-40 rounded-control bg-raised" />
            <div className="h-3 w-1/2 rounded-control bg-raised" />
          </li>
        ))}
      </ul>
    </section>
  );
}
