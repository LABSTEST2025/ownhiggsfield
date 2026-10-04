/**
 * Generation grid (Story 2.5, UX-DR19): the MINIMAL server-state restore on
 * Créer — one card per recent row, rendered from server state at page load.
 * Card = state icon + French label, prompt excerpt, model, mono money (one
 * mapping only: core `generationMoneyLabel` via the view), media on completed
 * only (kind/contentType decides <img> vs <video controls>), Cancel on
 * queued/running. Deliberately static: no aria-live, no announcement, no
 * designed cards/job strip/toasts — Story 2.6 restyles this grid.
 *
 * Money rendering flows through the view's `moneyLabel` (core-mapped) — the
 * grid never re-derives a cost, never formats micros itself.
 */
import type { GenerationView } from "@/core/jobs/generation";
import { generationStateIcon, generationStateLabel } from "@/core/jobs/generation";

import { GenerationCancelButton } from "@/components/generation-cancel-button";

const CARD_CLASS =
  "flex flex-col gap-1.5 rounded-control border border-border bg-surface px-4 py-3";
const STATE_CLASS = "flex items-center gap-1.5 text-xs text-text-secondary";
const EXCERPT_CLASS = "text-sm text-text";
const META_CLASS = "text-xs text-text-tertiary";
const MONEY_CLASS = "font-mono text-xs text-text";
const MEDIA_CLASS = "max-h-64 w-auto rounded-control border border-border";
const ERROR_CLASS = "text-xs text-status-warning";

function GenerationMedia({ view }: { view: GenerationView }) {
  return (
    <div className="flex flex-wrap gap-2">
      {view.outputs.map((output, index) =>
        view.kind === "video" || output.contentType.startsWith("video/") ? (
          <video key={output.url || index} controls src={output.url} className={MEDIA_CLASS} />
        ) : (
          /* Local signed URLs: next/image optimization does not apply to
             presigned GETs (nothing to optimize server-side). */
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={output.url || index}
            src={output.url}
            alt={`Résultat — ${view.modelLabel}`}
            className={MEDIA_CLASS}
          />
        ),
      )}
    </div>
  );
}

export function GenerationCard({ view }: { view: GenerationView }) {
  return (
    <article className={CARD_CLASS}>
      <p className={STATE_CLASS}>
        <span aria-hidden="true">{generationStateIcon(view.status)}</span>
        <span>{generationStateLabel(view.status)}</span>
        {view.stale && <span className="text-xs text-text-tertiary">(interrompue)</span>}
      </p>
      <p className={EXCERPT_CLASS}>{view.promptExcerpt}</p>
      <p className={META_CLASS}>{view.modelLabel}</p>
      <p className={MONEY_CLASS}>
        {view.moneyLabel}
        {view.moneyEstimated ? " · estimé" : ""}
      </p>
      {view.status === "failed" && view.errorMessage !== null && (
        <p className={ERROR_CLASS}>
          <span aria-hidden="true">⚠</span> <span>{view.errorMessage}</span>
        </p>
      )}
      {view.status === "completed" && view.outputs.length > 0 && <GenerationMedia view={view} />}
      {view.canCancel && <GenerationCancelButton generationId={view.id} />}
    </article>
  );
}

export function GenerationGrid({ views }: { views: readonly GenerationView[] }) {
  // Minimal grid: nothing to restore → nothing rendered (no empty-state noise;
  // the Story 1.5 empty state owns the "no key" case upstream).
  if (views.length === 0) return null;
  return (
    <section aria-label="Vos générations" className="flex flex-col gap-2">
      <ul className="flex list-none flex-col gap-2 p-0">
        {views.map((view) => (
          <li key={view.id}>
            <GenerationCard view={view} />
          </li>
        ))}
      </ul>
    </section>
  );
}
