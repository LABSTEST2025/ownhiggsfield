import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

/**
 * UX-DR4 + Story 1.2: the active destination renders as the raised pill
 * (aria-current="page"); the authenticated slot shows the operator identity
 * and « Se déconnecter »; unauthenticated visitors never see the shell.
 * Story 1.4: the balance pill slot is now the live BalancePill (Link to /).
 */
let mockPathname = "/";

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
}));

// The pill's action module is server-only (house idiom: mock it — effects do
// not run in SSR anyway).
vi.mock("@/app/actions/keys", () => ({
  balanceSnapshotAction: vi.fn(async () => ({ ok: true, data: null })),
}));

import { TopBar } from "../src/components/top-bar";

const OPERATOR = { name: "Opérateur", email: "operator@example.fr" };

describe("Top bar active destination (UX-DR4)", () => {
  it("marks the active destination with aria-current and the raised pill", () => {
    mockPathname = "/creer";
    const html = renderToString(<TopBar operator={OPERATOR} />);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("bg-raised");
  });

  it("leaves inactive destinations unmarked on the landing", () => {
    mockPathname = "/";
    const html = renderToString(<TopBar operator={OPERATOR} />);
    expect(html).not.toContain('aria-current="page"');
    expect(html).not.toContain("bg-raised");
  });
});

describe("Top bar authenticated slot (Story 1.2)", () => {
  it("shows the operator identity and the sign-out server action button", () => {
    const html = renderToString(<TopBar operator={OPERATOR} />);
    expect(html).toContain("operator@example.fr");
    expect(html).toContain("Se déconnecter");
    // Story 1.4: the placeholder slot became the live BalancePill — the pre-
    // fetch render keeps the no-key tooltip and navigates to the Key panel.
    expect(html).toContain("Connectez une clé pour consulter votre solde.");
    expect(html).toContain('href="/"');
  });

  it("renders the brand alone for unauthenticated visitors (no shell)", () => {
    const html = renderToString(<TopBar operator={null} />);
    expect(html).not.toContain("Se déconnecter");
    expect(html).not.toContain("Bibliothèque");
    expect(html).not.toContain("operator@example.fr");
  });
});
