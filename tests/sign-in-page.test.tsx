import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import {
  errorCopyFor,
  SignInError,
  SignInForm,
  SIGN_IN_ERROR_COPY,
  submitAuthRequest,
} from "../src/components/sign-in-form";

/**
 * Story 1.2 sign-in surface: French copy, email + password, Google button,
 * « Créer le compte » sign-up toggle (first-come-wins bootstrap, owner
 * decision 2026-10-02), generic inline errors shared by both modes (never raw
 * provider/DB/OAuth text). Client component rendered server-side for the
 * assertion.
 */
describe("sign-in page (Story 1.2)", () => {
  it("renders the French email/password form and the Google button", () => {
    const html = renderToString(<SignInForm />);
    expect(html).toContain("Connexion à Nova Studio");
    expect(html).toContain("Se connecter");
    expect(html).toContain("Continuer avec Google");
    expect(html).toContain('id="email"');
    expect(html).toContain('id="password"');
    expect(html).toContain('type="password"');
  });

  it("offers the « Créer le compte » first-bootstrap toggle next to sign-in", () => {
    const html = renderToString(<SignInForm />);
    expect(html).toContain("Créer le compte");
    expect(html).toContain('aria-label="Mode de connexion"');
    // Sign-in mode is the default (aria-pressed on the sign-in toggle).
    expect(html).toContain('aria-pressed="true"');
  });

  it("starts with no error message and disabled-free controls", () => {
    const html = renderToString(<SignInForm />);
    expect(html).not.toContain('role="alert"');
    expect(html).toContain('type="email"');
    expect(html).toContain('autoComplete="current-password"');
  });
});

describe("generic-error UI (both auth modes)", () => {
  it("renders the sign-in error copy with role=alert and no raw provider text", () => {
    const html = renderToString(<SignInError message={SIGN_IN_ERROR_COPY.signIn} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Identifiants invalides ou compte non autorisé");
  });

  it("renders the sign-up error copy with role=alert and no raw provider text", () => {
    const html = renderToString(<SignInError message={SIGN_IN_ERROR_COPY.signUp} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("La création du compte a échoué");
    expect(html).toContain("compte opérateur existe peut-être déjà");
  });

  it("renders the Google error copy with role=alert", () => {
    const html = renderToString(<SignInError message={SIGN_IN_ERROR_COPY.google} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("La connexion avec Google a échoué");
  });

  it("error copy never leaks raw provider, DB or OAuth internals", () => {
    for (const message of Object.values(SIGN_IN_ERROR_COPY)) {
      expect(message).not.toMatch(/FAILED_TO_CREATE_USER|INVALID_|postgres|oauth|googleapis/i);
    }
  });
});

describe("submit path per mode (Story 1.2 — owner bootstrap decision)", () => {
  /** Structural fake exercising both branches of submitAuthRequest. */
  function makeFakeClient() {
    return {
      signIn: { email: vi.fn(async () => ({ data: null, error: null })) },
      signUp: { email: vi.fn(async () => ({ data: null, error: null })) },
    };
  }

  it("sign-up mode calls signUp.email with the name derived from the email local part", async () => {
    const fake = makeFakeClient();
    await submitAuthRequest("sign-up", "ops@example.fr", "secret-password", fake);
    expect(fake.signUp.email).toHaveBeenCalledWith({
      email: "ops@example.fr",
      password: "secret-password",
      name: "ops",
    });
    expect(fake.signIn.email).not.toHaveBeenCalled();
  });

  it("sign-in mode calls signIn.email and never signUp", async () => {
    const fake = makeFakeClient();
    await submitAuthRequest("sign-in", "ops@example.fr", "secret-password", fake);
    expect(fake.signIn.email).toHaveBeenCalledWith({
      email: "ops@example.fr",
      password: "secret-password",
    });
    expect(fake.signUp.email).not.toHaveBeenCalled();
  });

  it("a failed result surfaces the mode's generic French copy", () => {
    expect(errorCopyFor("sign-in")).toBe(SIGN_IN_ERROR_COPY.signIn);
    expect(errorCopyFor("sign-up")).toBe(SIGN_IN_ERROR_COPY.signUp);
  });
});
