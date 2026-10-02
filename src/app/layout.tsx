import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { TopBar } from "@/components/top-bar";
import "./globals.css";

export const metadata: Metadata = {
  title: "Nova Studio",
  description: "Studio de génération Nova — socle, bibliothèque et dépenses.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    // Native dark only, French product copy (UX-DR4).
    <html lang="fr" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="min-h-dvh bg-app font-sans text-text antialiased">
        <TopBar />
        {/* Locked 1200 px centered content column. */}
        <main className="mx-auto w-full max-w-[1200px] px-6 py-8">{children}</main>
      </body>
    </html>
  );
}
