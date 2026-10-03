import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";

import { TopBar } from "@/components/top-bar";
import { getOptionalSession } from "@/core/auth/session";
// Hexagonal-boundary exception #2 (Story 1.2): side-effect registration of the
// auth gateway port so every server render can read the session through core.
// Scoped in eslint.config.mjs; mirrored by tests/architecture.test.ts.
import "@/adapters/auth/register";

// Hexagonal-boundary exception #3 (Story 1.3): side-effect registration of the
// key store + jobs ports so every key mutation goes through core. Same scoped
// mechanism; mirrored by tests/architecture.test.ts.
import "@/adapters/persistence/register";

// Hexagonal-boundary exception #5 (Story 2.2): side-effect registration of the
// two provider modules so the Créer surface reads the adapter-exported
// parameter schemas through the registry. The web process NEVER calls
// fetchCatalog. Same scoped mechanism; mirrored by tests/architecture.test.ts.
import "@/adapters/providers/register";

import "./globals.css";

export const metadata: Metadata = {
  title: "Nova Studio",
  description: "Studio de génération Nova — socle, bibliothèque et dépenses.",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // Session reads go through core over the port; unauthenticated visitors see
  // the brand-only bar (they never reach the shell — the guard redirects).
  const session = await getOptionalSession();
  const operator = session ? { email: session.email } : null;

  return (
    // Native dark only, French product copy (UX-DR4).
    <html lang="fr" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-dvh bg-app font-sans text-text antialiased">
        <TopBar operator={operator} />
        {/* Locked 1200 px centered content column. */}
        <main className="mx-auto w-full max-w-[1200px] px-6 py-8">{children}</main>
      </body>
    </html>
  );
}
