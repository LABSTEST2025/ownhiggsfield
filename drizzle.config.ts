import { defineConfig } from "drizzle-kit";
import { requireEnv } from "./src/core/shared/env";

// Schema files live with the persistence adapter (src/adapters/persistence/),
// landing from Story 1.2 onward; migrations are generated into ./drizzle.
// Fails loudly if DATABASE_URL is unset — see .env.example.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/adapters/**/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: requireEnv("DATABASE_URL"),
  },
});
