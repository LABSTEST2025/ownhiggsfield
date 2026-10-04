import type { Metadata } from "next";

import { EmptyState } from "@/components/empty-state";
import { requireSession } from "@/core/auth/session";
import { GENERATION_MONEY_ESTIMATED_SUFFIX } from "@/core/jobs/generation";
import { spendByDay } from "@/core/spend/service";
import { formatUsd } from "@/core/shared/micro-usd";

/**
 * Dépenses (Story 4.1 — FR-10 / UX-DR21 / AD-5): the spend-to-date dashboard
 * over the generation rows. Async server component, house Bibliothèque idiom
 * (`requireSession` → one core read, no client fetching/polling): every
 * figure derives from the terminal `generations` rows via the port — the
 * spend-to-date total equals the exact sum of the row figures. Zero
 * generations keeps the pinned Story 1.5 empty state, byte-identical. The
 * day-bucket labels are re-derived from the dayKey's calendar components in
 * French `Intl` formatting (UTC) — a label can never diverge from its
 * bucket; money stays branded through core and converts at this edge only
 * (`formatUsd`, mono figures, never « ≈ », never credits).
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

export default async function DepensesPage() {
  const operator = await requireSession();
  const { buckets, totalMicros, hasRows } = await spendByDay(operator.id);
  // The « estimé » flag travels with the figure — the spend-to-date total
  // included (the same single-suffix rendering as the bucket cost cells).
  const anyEstimated = buckets.some((bucket) => bucket.estimated);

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
