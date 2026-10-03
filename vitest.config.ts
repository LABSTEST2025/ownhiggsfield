import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

// Vitest needs the same `@/*` alias tsconfig.json gives the app, so tests can
// import src modules (and src modules can import each other) with house paths.
export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
  test: {
    environment: "node",
  },
});
