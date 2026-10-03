/**
 * Landing for the authenticated operator (Story 1.3): the Key panel
 * (UX-DR14) — the Connect step is proposed first (no key → no generation).
 * The list comes from core over the registered KeyStore port (safe shape
 * only). The Story 1.5 empty states live in the sibling routes
 * (/creer, /bibliotheque, /depenses).
 */
import { requireSession } from "@/core/auth/session";
import { listKeys } from "@/core/keys";
import { KeyPanel } from "@/components/key-panel";

export default async function LandingPage() {
  const operator = await requireSession();
  const keys = await listKeys(operator.id);
  return <KeyPanel initialKeys={keys} />;
}
