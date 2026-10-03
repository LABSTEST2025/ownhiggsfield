import { redirect } from "next/navigation";

import { SignInForm } from "@/components/sign-in-form";
import { getOptionalSession } from "@/core/auth/session";

/**
 * French sign-in page (Story 1.2). The authoritative session check happens
 * here too: an authenticated operator visiting /connexion is sent back to the
 * app shell (no sign-in loop); an unauthenticated one gets the centered card
 * on a raised surface (12 px radii, native dark).
 */
export default async function ConnexionPage() {
  const session = await getOptionalSession();
  if (session) {
    redirect("/");
  }

  return (
    <div className="flex min-h-[70vh] items-center justify-center">
      <SignInForm />
    </div>
  );
}
