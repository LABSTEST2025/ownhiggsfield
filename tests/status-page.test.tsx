import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import StatusPage from "../src/app/page";

/**
 * I/O Matrix row "Missing balance env (status page)": the scaffold status page
 * renders with no provider configuration and no env vars set — it must not
 * throw or depend on runtime config.
 */
describe("status page (Story 1.1)", () => {
  it("renders server-side with no provider config or env vars", () => {
    const html = renderToString(<StatusPage />);
    expect(html).toContain("Nova Studio est prêt");
    expect(html).toContain("État du socle");
    expect(html).toContain("Pile technique");
  });
});
