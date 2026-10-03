import { requireSession } from "@/core/auth/session";

/**
 * Authoritative guard for the shell surfaces (Story 1.2): every page in this
 * group requires a valid server-side session. The proxy cookie check
 * (src/proxy.ts) is optimistic only — an expired or forged cookie still lands
 * here and gets redirected to /connexion.
 */
export default async function ProtectedLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  await requireSession();
  return <>{children}</>;
}
