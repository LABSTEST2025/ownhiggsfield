import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

import type { SafeKeyRecord } from "../src/ports/key-store.port";
import { EmptyState } from "../src/components/empty-state";

/**
 * First-launch empty states (Story 1.5, UX-DR13): one shared shape on the
 * three protected surfaces. The Créer decision is server-side through core
 * (a key counts as connected only with `status: "active"`); session reads and
 * the key list are mocked here. Note: the `(protected)` layout guard itself is
 * not exercised by session-guard.test.ts (which tests `requireSession`
 * directly), so an explicit layout redirect test is included below.
 */
const OPERATOR = { id: "user-1", email: "operator@example.fr", name: "Opérateur", emailVerified: true, image: null };

const headersMock = vi.fn();
const listKeysMock = vi.fn();
const redirects: string[] = [];

vi.mock("next/headers", () => ({ headers: () => headersMock() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    redirects.push(path);
  },
}));
vi.mock("@/adapters/auth/register", () => ({}));
vi.mock("@/adapters/persistence/register", () => ({}));
vi.mock("../src/core/keys", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listKeys: (...args: unknown[]) => listKeysMock(...args),
}));

function makeKey(status: SafeKeyRecord["status"]): SafeKeyRecord {
  return {
    id: "key-1",
    provider: "openrouter",
    label: "OpenRouter principal",
    last4: "a1b2",
    status,
    lastTestCode: null,
    createdAt: new Date("2026-10-03T12:00:00Z").toISOString(),
  };
}

const { registerAuthGateway } = await import("../src/core/auth/registry");

beforeEach(() => {
  vi.clearAllMocks();
});

async function renderCreer(): Promise<string> {
  const CreerPage = (await import("../src/app/(protected)/creer/page")).default;
  return renderToString(await CreerPage());
}

describe("EmptyState component (Story 1.5 shared shape)", () => {
  it("renders title, line and the outline CTA with the pinned classes", () => {
    const html = renderToString(
      <EmptyState
        title="Titre"
        line="Ligne explicative."
        cta={{ label: "Créer", href: "/creer" }}
      />,
    );
    expect(html).toContain("Titre");
    expect(html).toContain("Ligne explicative.");
    expect(html).toContain('href="/creer"');
    // Outline CTA: Generate-button shape minus the fill (1 px interactive
    // border, radius 8, transparent background), 13 px / 600 text.
    expect(html).toContain("rounded-control");
    expect(html).toContain("border-border-interactive");
    expect(html).toContain("text-sm font-semibold");
    expect(html).not.toContain("bg-accent");
    // Title 16 px weight 600, line 13 px tertiary, ≥ 8 px gap.
    expect(html).toContain("text-lg font-semibold");
    expect(html).toContain("text-sm text-text-tertiary");
    expect(html).toContain("gap-2");
  });

  it("renders no CTA when none is provided (neutral placeholder)", () => {
    const html = renderToString(<EmptyState title="Titre" line="Ligne." />);
    expect(html).toContain("Titre");
    expect(html).not.toContain("<a");
  });
});

describe("Créer first-launch decision (Story 1.5, UX-DR13)", () => {
  it("renders the first-launch empty state when no key exists", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
    listKeysMock.mockResolvedValue([]);

    const html = await renderCreer();
    expect(html).toContain("Connectez votre première clé");
    expect(html).toContain("aucune génération sans clé connectée");
    expect(html).toContain("Connect / Clés");
    expect(html).toContain('href="/"');
    expect(listKeysMock).toHaveBeenCalledWith("user-1");
  });

  it("treats pending-only keys as not connected (first-launch state still)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
    listKeysMock.mockResolvedValue([makeKey("pending"), makeKey("failed")]);

    const html = await renderCreer();
    expect(html).toContain("Connectez votre première clé");
    expect(html).toContain("Connect / Clés");
    expect(html).not.toContain("Prêt à créer");
  });

  it("renders the neutral placeholder when an active key is connected (no misleading Connect CTA)", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "better-auth.session_token=abc" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => OPERATOR), revokeSession: vi.fn() });
    listKeysMock.mockResolvedValue([makeKey("active")]);

    const html = await renderCreer();
    expect(html).toContain("Prêt à créer");
    expect(html).toContain("Votre clé est connectée");
    expect(html).not.toContain("Connect / Clés");
    expect(html).not.toContain("<a");
  });
});

describe("(protected) layout guard (Story 1.5)", () => {
  it("redirects unauthenticated visitors to /connexion", async () => {
    headersMock.mockResolvedValue(new Headers({ cookie: "" }));
    registerAuthGateway({ getSessionUser: vi.fn(async () => null), revokeSession: vi.fn() });

    const ProtectedLayout = (await import("../src/app/(protected)/layout")).default;
    await ProtectedLayout({ children: Promise.resolve(null) as unknown as React.ReactNode });

    expect(redirects).toEqual(["/connexion"]);
  });
});

describe("Bibliothèque and Dépenses pinned empty states (Story 1.5)", () => {
  it("renders « Bibliothèque vide » with the CTA to Créer", async () => {
    const BibliothequePage = (await import("../src/app/(protected)/bibliotheque/page")).default;
    const html = renderToString(await BibliothequePage());
    expect(html).toContain("Bibliothèque vide");
    expect(html).toContain("coût réel, sa durée et ses paramètres");
    expect(html).toContain("Créer");
    expect(html).toContain('href="/creer"');
  });

  it("renders « Aucune génération pour l'instant » with the CTA to Créer", async () => {
    const DepensesPage = (await import("../src/app/(protected)/depenses/page")).default;
    const html = renderToString(await DepensesPage());
    expect(html).toContain("Aucune génération pour l&#x27;instant");
    expect(html).toContain("dérivées exactement de vos enregistrements de galerie");
    expect(html).toContain("Créer");
    expect(html).toContain('href="/creer"');
  });
});
