"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { createAuthClient } from "better-auth/react";

/**
 * Sign-in / first-bootstrap sign-up form (Story 1.2). Email/password + «
 * Continuer avec Google », all client state, no session token ever readable
 * client-side (better-auth keeps it in an httpOnly cookie). Errors are generic
 * and French — no raw provider, OAuth or DB text ever reaches the UI (I/O
 * matrix). The « Créer le compte » toggle (owner decision 2026-10-02) enables
 * the first-come-wins bootstrap: the single-account policy (better-auth hook
 * + DB-level singleton index) gates every creation after the first.
 */
const authClient = createAuthClient();

/** Generic French error UI — extracted so both auth modes share it (tested). */
export function SignInError({ message }: { message: string }) {
  return (
    <p role="alert" className="text-sm text-status-error">
      {message}
    </p>
  );
}

/** Copy of the two inline error modes — never raw provider/DB/OAuth text. */
export const SIGN_IN_ERROR_COPY = {
  signIn: "Identifiants invalides ou compte non autorisé. Vérifiez votre email et votre mot de passe.",
  signUp: "La création du compte a échoué. Un compte opérateur existe peut-être déjà.",
  google: "La connexion avec Google a échoué. Réessayez.",
} as const;

/** better-auth requires a name on sign-up; the operator identity is derived
 * from the email local part (the form ships the same fields in both modes). */
function nameFromEmail(email: string): string {
  const local = email.split("@")[0]?.trim();
  return local === "" || local === undefined ? "Opérateur" : local;
}

/** Structural client shape used by submitAuthRequest (keeps the helper
 * unit-testable with a fake client, per the repo's extraction idiom). */
interface SubmitClient {
  signIn: { email: (input: { email: string; password: string }) => Promise<{ error?: unknown }> };
  signUp: {
    email: (input: { email: string; password: string; name: string }) => Promise<{ error?: unknown }>;
  };
}

/** The submit call per mode — extracted and unit-tested because the
 * story-critical sign-up path must never silently regress to sign-in-only
 * (the reverted first attempt's high-severity intent gap). */
export function submitAuthRequest(
  mode: "sign-in" | "sign-up",
  email: string,
  password: string,
  client?: SubmitClient,
): Promise<{ error?: unknown }> {
  // SAFETY: createAuthClient() returns a dynamically typed nano-store proxy
  // (better-auth/react) whose per-method signatures TS cannot structurally
  // resolve; the SubmitClient shape is the exact call surface used below and
  // is exercised by the unit tests calling both modes through it.
  const c = client ?? (authClient as unknown as SubmitClient);
  return mode === "sign-in"
    ? c.signIn.email({ email, password })
    : c.signUp.email({ email, password, name: nameFromEmail(email) });
}

/** Per-mode generic French error copy — never raw provider/DB/OAuth text. */
export function errorCopyFor(mode: "sign-in" | "sign-up"): string {
  return mode === "sign-in" ? SIGN_IN_ERROR_COPY.signIn : SIGN_IN_ERROR_COPY.signUp;
}

export function SignInForm() {
  const router = useRouter();
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"email" | "google" | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending("email");
    try {
      const result = await submitAuthRequest(mode, email, password);
      if (result.error) {
        setError(errorCopyFor(mode));
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      // Symmetric with the Google path: a thrown error never escapes as an
      // unhandled rejection — it surfaces as the same inline French message.
      setError(errorCopyFor(mode));
    } finally {
      setPending(null);
    }
  }

  async function handleGoogle() {
    setError(null);
    setPending("google");
    try {
      const { error } = await authClient.signIn.social({
        provider: "google",
        callbackURL: "/",
      });
      if (error) {
        setError(SIGN_IN_ERROR_COPY.google);
      }
    } catch {
      setError(SIGN_IN_ERROR_COPY.google);
    } finally {
      // Resolved-without-navigation (no error, no redirect) must never leave
      // the buttons permanently disabled.
      setPending(null);
    }
  }

  function switchMode(next: "sign-in" | "sign-up") {
    setMode(next);
    setError(null);
  }

  return (
    <div className="w-full max-w-[400px] rounded-panel border border-border bg-surface p-6">
      <h1 className="text-lg font-semibold">Connexion à Nova Studio</h1>
      <p className="mt-1 text-sm text-text-secondary">
        Un seul compte opérateur protège les clés et les dépenses.
      </p>

      {/* Mode toggle: sign-in by default; « Créer le compte » bootstraps the
          first operator account (single-account policy gates the rest). */}
      <div role="group" aria-label="Mode de connexion" className="mt-4 flex gap-2">
        <button
          type="button"
          aria-pressed={mode === "sign-in"}
          onClick={() => switchMode("sign-in")}
          className={
            mode === "sign-in"
              ? "rounded-control border border-border bg-raised px-3 py-1.5 text-sm font-medium text-text"
              : "rounded-control border border-transparent px-3 py-1.5 text-sm text-text-secondary transition-colors duration-150 hover:text-text"
          }
        >
          Se connecter
        </button>
        <button
          type="button"
          aria-pressed={mode === "sign-up"}
          onClick={() => switchMode("sign-up")}
          className={
            mode === "sign-up"
              ? "rounded-control border border-border bg-raised px-3 py-1.5 text-sm font-medium text-text"
              : "rounded-control border border-transparent px-3 py-1.5 text-sm text-text-secondary transition-colors duration-150 hover:text-text"
          }
        >
          Créer le compte
        </button>
      </div>

      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="email" className="block text-sm font-medium">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="w-full rounded-control border border-border bg-raised px-3 py-2 text-sm text-text placeholder:text-text-tertiary"
            placeholder="operateur@exemple.fr"
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="password" className="block text-sm font-medium">
            Mot de passe
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
            minLength={8}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="w-full rounded-control border border-border bg-raised px-3 py-2 text-sm text-text"
          />
        </div>

        {/* Generic French error only — never raw provider/DB/OAuth text. */}
        {error !== null && <SignInError message={error} />}

        <button
          type="submit"
          disabled={pending !== null}
          className="w-full rounded-control bg-accent px-3 py-2 text-sm font-medium text-accent-text transition-opacity duration-150 disabled:opacity-60"
        >
          {pending === "email"
            ? mode === "sign-up"
              ? "Création…"
              : "Connexion…"
            : mode === "sign-up"
              ? "Créer le compte"
              : "Se connecter"}
        </button>
      </form>

      <div className="my-4 flex items-center gap-3 text-xs text-text-tertiary">
        <span className="h-px flex-1 bg-border" />
        ou
        <span className="h-px flex-1 bg-border" />
      </div>

      <button
        type="button"
        onClick={handleGoogle}
        disabled={pending !== null}
        className="w-full rounded-control border border-border bg-raised px-3 py-2 text-sm font-medium text-text transition-colors duration-150 hover:border-border-interactive disabled:opacity-60"
      >
        {pending === "google" ? "Redirection…" : "Continuer avec Google"}
      </button>
    </div>
  );
}
