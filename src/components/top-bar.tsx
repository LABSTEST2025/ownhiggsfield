"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { BalancePill } from "@/components/balance-pill";
import { signOutAction } from "@/app/actions/sign-out";

/**
 * Top bar per UX-DR4: brand with accent-highlighted suffix, three destinations
 * only (Créer · Bibliothèque · Dépenses) with the active one shown as a raised
 * pill, and the live balance pill on the right (Story 1.4).
 *
 * Authenticated slot (Story 1.2): operator identity + « Se déconnecter »
 * server action. Unauthenticated visitors never see the shell — the guard
 * redirects first; the Top bar then renders the brand alone (sign-in surface).
 */
export interface OperatorIdentity {
  email: string;
}

const NAV_ITEMS = [
  { href: "/creer", label: "Créer" },
  { href: "/bibliotheque", label: "Bibliothèque" },
  { href: "/depenses", label: "Dépenses" },
] as const;

export function TopBar({ operator }: { operator: OperatorIdentity | null }) {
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

        {operator && (
          <>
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

            <div className="flex items-center gap-3">
              {/* Balance pill (Story 1.4): live balance, four states, opens the Key panel. */}
              <BalancePill />

              <span
                title={operator.email}
                className="hidden max-w-[200px] truncate text-sm text-text-secondary lg:inline"
              >
                {operator.email}
              </span>

              <form action={signOutAction}>
                <button
                  type="submit"
                  className="rounded-control border border-border px-3 py-1.5 text-sm font-medium text-text-secondary transition-colors duration-150 hover:text-text hover:border-border"
                >
                  Se déconnecter
                </button>
              </form>
            </div>
          </>
        )}
      </div>
    </header>
  );
}
