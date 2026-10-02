import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

/**
 * UX-DR4: the active destination renders as the raised pill (aria-current="page")
 * while inactive destinations do not.
 */
let mockPathname = "/";

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
}));

import { TopBar } from "../src/components/top-bar";

describe("Top bar active destination (UX-DR4)", () => {
  it("marks the active destination with aria-current and the raised pill", () => {
    mockPathname = "/creer";
    const html = renderToString(<TopBar />);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("bg-raised");
  });

  it("leaves inactive destinations unmarked on the status page", () => {
    mockPathname = "/";
    const html = renderToString(<TopBar />);
    expect(html).not.toContain('aria-current="page"');
    expect(html).not.toContain("bg-raised");
  });
});