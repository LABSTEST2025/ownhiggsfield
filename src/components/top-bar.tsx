"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * Top bar per UX-DR4: brand with accent-highlighted suffix, three destinations
 * only (Créer · Bibliothèque · Dépenses) with the active one shown as a raised
 * pill, and the balance-pill slot on the right (live balance arrives in
 * Story 1.4; until then a dash with a French tooltip).
 */
const NAV_ITEMS = [
  { href: "/creer", label: "Créer" },
  { href: "/bibliotheque", label: "Bibliothèque" },
  { href: "/depenses", label: "Dépenses" },
] as const;

export function TopBar() {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-10 border-b border-border bg-app">
      <div className="mx-auto flex h-14 w-full max-w-[1200px] items-center justify-between px-6">
        {/* Brand with accent-highlighted suffix */}
        <Link
          href="/"
          className="text-lg font-semibold tracking-tight transition-colors duration-150"
        >
          Nova<span className="text-accent">Studio</span>
        </Link>

        <nav aria-label="Navigation principale" className="flex items-center gap-1">
          {NAV_ITEMS.map((item) => {
            const isActive = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={
                  isActive
                    ? "rounded-control bg-raised border border-border px-3 py-1.5 text-sm font-medium text-text transition-colors duration-150"
                    : "rounded-control border border-transparent px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors duration-150 hover:text-text hover:border-border"
                }
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* Balance pill slot — live balance lands in Story 1.4. */}
        <span
          title="Connectez une clé pour consulter votre solde."
          className="flex items-center gap-2 rounded-control border border-border bg-surface px-3 py-1.5 font-mono text-xs text-text-tertiary"
        >
          <span aria-hidden="true" className="size-2 rounded-full bg-border-interactive" />
          <span>—</span>
        </span>
      </div>
    </header>
  );
}
