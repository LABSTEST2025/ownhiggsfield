import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import LandingPage from "../src/app/(protected)/page";

/**
 * Auth-gated landing (Story 1.2): the old scaffold status page gave way to the
 * operator's landing — a minimal Connect / Clés placeholder (title + line +
 * outline CTA) that Story 1.5 replaces with the full first-launch empty states.
 * Rendering itself stays env-free (the session guard lives in the route-group
 * layout, tested in session-guard.test.ts).
 */
describe("authenticated landing (Story 1.2)", () => {
  it("proposes the Connect / Clés step first with an outline CTA", () => {
    const html = renderToString(<LandingPage />);
    expect(html).toContain("Connectez votre première clé");
    expect(html).toContain("Connect / Clés");
    expect(html).toContain("rounded-panel");
    expect(html).toContain("disabled");
  });
});
