import type { Metadata } from "next";

import { EmptyState } from "@/components/empty-state";
import { requireSession } from "@/core/auth/session";
import { GENERATION_MONEY_ESTIMATED_SUFFIX } from "@/core/jobs/generation";
import {
  spendByDay,
  type SpendBreakdownEntry,
  type SpendSelectionInput,
  type SpendSelectionKind,
} from "@/core/spend/service";
import { formatUsd } from "@/core/shared/micro-usd";

/**
 * Dépenses (Story 4.1 — FR-10 / UX-DR21 / AD-5; extended by Story 4.2):
 * the spend-to-date dashboard over the generation rows. Async server
 * component, house Bibliothèque idiom (`requireSession` → one core read, no
 * client fetching/polling): every figure derives from the terminal
 * `generations` rows via the port — the spend-to-date total equals the exact
 * sum of the row figures. Zero generations keeps the pinned Story 1.5 empty
 * state, byte-identical. The day-bucket labels are re-derived from the
 * dayKey's calendar components in French `Intl` formatting (UTC) — a label
 * can never diverge from its bucket; money stays branded through core and
 * converts at this edge only (`formatUsd`, mono figures, never « ≈ », never
 * credits).
 *
 * Story 4.2: the per-provider / per-model breakdowns render between the
 * total header and the day table as neutral 6 px bars (track `bg-app`, fill
 * `bg-raised` — the accent NEVER decorates data). Row selection rides the
 * searchParams seam (`?by=provider|model&value=<key>`, the Bibliothèque
 * idiom: first-value-wins, validated against the rendered entries — a bogus
 * or unknown value degrades to no selection, never an error; following the
 * selected row's link again toggles it off). A selection isolates the day
 * table's figures across the visible day range and shows the isolation
 * notice; the spend-to-date header total stays GLOBAL and the breakdown
 * panels always render the full picture. Visual + numeric, never a saved
 * filter — selection state lives ONLY in the URL.
 */
export const metadata: Metadata = {
  title: "Dépenses — Nova Studio",
};

/** French day label for a bucket — re-derived from the bucket key itself. */
const DAY_LABEL_FORMATTER = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "short",
  timeZone: "UTC",
});

function dayLabel(dayKey: string): string {
  // The label is built from the dayKey's OWN calendar components — label and
  // bucket can never diverge, whatever SPEND_DAY_TIMEZONE is (the UTC
  // formatter reproduces the YYYY-MM-DD date verbatim in fr-FR form).
  const [year, month, day] = dayKey.split("-").map(Number);
  return DAY_LABEL_FORMATTER.format(new Date(Date.UTC(year!, month! - 1, day)));
}

/** One neutral-bar breakdown row — a link that toggles the selection. */
function BreakdownRow({
  entry,
  kind,
  selected,
}: {
  entry: SpendBreakdownEntry;
  kind: SpendSelectionKind;
  selected: boolean;
}) {
  // Toggle-off: the selected row's href carries NO params (the plain
  // surface). Otherwise the selection rides the URL seam, key URL-encoded
  // (a model label may contain spaces/brackets).
  const href = selected
    ? "/depenses"
    : `/depenses?by=${kind}&value=${encodeURIComponent(entry.key)}`;
  return (
    <a
      href={href}
      aria-current={selected ? "true" : undefined}
      className="relative flex items-center gap-3 rounded-control py-2 pl-2.5 pr-2"
    >
      {selected && (
        // The 2 px accent left bar — selection ONLY, never a tinted row
        // background (UX-DR1: the accent never decorates data).
        <span
          aria-hidden="true"
          className="absolute bottom-1.5 left-0 top-1.5 w-0.5 rounded-full bg-accent"
        />
      )}
      <span className="w-36 shrink-0 truncate text-sm text-text-secondary">
        {entry.label}
      </span>
      <span className="h-1.5 flex-1 overflow-hidden rounded-full border border-border bg-app">
        <span
          className="block h-full bg-raised"
          style={{ width: `${entry.sharePercent}%` }}
        />
      </span>
      <span className="w-24 shrink-0 text-right font-mono text-sm">
        {formatUsd(entry.totalMicros)}
        {entry.estimated ? ` ${GENERATION_MONEY_ESTIMATED_SUFFIX}` : ""}
      </span>
      <span className="w-12 shrink-0 text-right font-mono text-xs text-text-tertiary">
        {`${entry.sharePercent}\u00A0%`}
      </span>
    </a>
  );
}

/** One breakdown panel (« Par fournisseur » / « Par modèle »). */
function BreakdownPanel({
  caption,
  entries,
  kind,
  selectionKey,
}: {
  caption: string;
  entries: SpendBreakdownEntry[];
  kind: SpendSelectionKind;
  selectionKey: string | null;
}) {
  return (
    <div className="rounded-panel border border-border bg-surface p-4">
      <p className="mb-3 font-mono text-xs text-text-tertiary">{caption}</p>
      <div className="flex flex-col">
        {entries.map((entry) => (
          <BreakdownRow
            key={`${kind}:${entry.key}`}
            entry={entry}
            kind={kind}
            selected={selectionKey === entry.key}
          />
        ))}
      </div>
    </div>
  );
}

export default async function DepensesPage({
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

  // The raw URL selection (`?by=provider|model&value=<key>`) — NOT validated
  // here: `spendByDay` validates it data-driven against the rendered
  // breakdown entries, and an unknown by/value degrades to no selection
  // (never an error). An empty value is no selection either.
  const byRaw = first(params.by);
  const valueRaw = first(params.value);
  const selectionInput: SpendSelectionInput | null =
    byRaw === "provider" || byRaw === "model"
      ? valueRaw !== null && valueRaw !== ""
        ? { kind: byRaw, key: valueRaw }
        : null
      : null;

  const { buckets, totalMicros, hasRows, providers, models, selection } = await spendByDay(
    operator.id,
    selectionInput,
  );
  // The « estimé » flag travels with the figure — the spend-to-date total
  // included. The flag reads the FULL row picture (the breakdowns are never
  // selection-filtered), so the header total stays global and stable while a
  // selection isolates the day table.
  const anyEstimated = providers.some((entry) => entry.estimated);

  if (!hasRows) {
    // Pinned Story 1.5 empty state — unchanged (UX-DR13).
    return (
      <EmptyState
        title="Aucune génération pour l'instant"
        line="Les dépenses apparaîtront ici, dérivées exactement de vos enregistrements de galerie — par jour, modèle et fournisseur."
        cta={{ label: "Créer", href: "/creer" }}
      />
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-lg font-semibold">Dépenses</h1>
        <p className="text-sm text-text-tertiary">Dépensé à ce jour</p>
        <p className="font-mono text-2xl">
          {formatUsd(totalMicros)}
          {anyEstimated ? ` ${GENERATION_MONEY_ESTIMATED_SUFFIX}` : ""}
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <BreakdownPanel
          caption="Par fournisseur"
          entries={providers}
          kind="provider"
          selectionKey={selection?.kind === "provider" ? selection.key : null}
        />
        <BreakdownPanel
          caption="Par modèle"
          entries={models}
          kind="model"
          selectionKey={selection?.kind === "model" ? selection.key : null}
        />
      </div>
      {selection && (
        // The isolation notice: the selected entry's isolated EXACT total
        // (its own entry figure, never recomputed from shares) + the clear
        // link back to the full surface.
        <div className="flex items-center justify-between gap-3 text-sm text-text-secondary">
          <p>
            {selection.label} —{" "}
            <span className="font-mono">{formatUsd(selection.isolatedMicros)}</span> sur la
            période
          </p>
          <a href="/depenses" className="underline underline-offset-2">
            Tout afficher
          </a>
        </div>
      )}
      <table aria-label="Dépenses par jour" className="w-full border-collapse text-sm">
        <thead>
          <tr className="text-left text-xs text-text-tertiary">
            <th scope="col" className="py-2 pr-4 font-medium">Date</th>
            <th scope="col" className="py-2 pr-4 font-medium">Générations</th>
            <th scope="col" className="py-2 pr-4 font-medium">Images</th>
            <th scope="col" className="py-2 pr-4 font-medium">Vidéos</th>
            <th scope="col" className="py-2 text-right font-medium">Coût</th>
          </tr>
        </thead>
        <tbody>
          {buckets.map((bucket) => (
            <tr key={bucket.dayKey} className="border-t border-border">
              <td className="py-2 pr-4">{dayLabel(bucket.dayKey)}</td>
              <td className="py-2 pr-4 font-mono">{bucket.generationCount}</td>
              <td className="py-2 pr-4 font-mono">{bucket.imageCount}</td>
              <td className="py-2 pr-4 font-mono">{bucket.videoCount}</td>
              <td className="py-2 text-right font-mono">
                {formatUsd(bucket.totalMicros)}
                {bucket.estimated ? ` ${GENERATION_MONEY_ESTIMATED_SUFFIX}` : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
