import Link from "next/link";

/**
 * The one empty-state shape (DESIGN.md §Components, UX-DR13 / Story 1.5):
 * centered in the content column, 16 px secondary title (`text-lg` =
 * 1rem, weight 600), 13 px tertiary line, optional outline CTA — the
 * Generate-button shape minus the fill (13 px / 600, radius 8, transparent
 * background, 1 px interactive border, focus ring from the global
 * `:focus-visible` rule). Server-safe presentational markup: links only, no
 * client state (Story 1.5).
 */
export interface EmptyStateProps {
  title: string;
  line: string;
  cta?: { label: string; href: string };
}

export function EmptyState({ title, line, cta }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 pt-24 pb-28 text-center">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="max-w-[460px] text-sm text-text-tertiary">{line}</p>
      {cta && (
        <Link
          href={cta.href}
          className="mt-3 rounded-control border border-border-interactive px-4 py-2 text-sm font-semibold text-text transition-colors duration-150 hover:border-text"
        >
          {cta.label}
        </Link>
      )}
    </div>
  );
}
