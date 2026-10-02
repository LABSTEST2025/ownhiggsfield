import next from "eslint-config-next";

// eslint-config-next 16 ships native flat config entries
// (next/core-web-vitals equivalent + next/typescript).
const nextConfigs = Array.isArray(next) ? next : [next];

const HEXAGONAL_BOUNDARY_CORE = [
  // Core never imports adapters — adapters depend on core types via ports.
  {
    group: ["**/adapters/**", "@/adapters/**", "../adapters/**"],
    message:
      "Hexagonal boundary: core never imports adapters. Adapters implement ports and depend on core — never the reverse. (Mirrored by tests/architecture.test.ts.)",
  },
  // Core never touches database clients or job queues — define a port instead.
  {
    group: [
      "drizzle-orm",
      "drizzle-orm/**",
      "drizzle-kit",
      "pg",
      "postgres",
      "mysql2",
      "@neondatabase/**",
      "@vercel/postgres",
      "pg-boss",
      "redis",
    ],
    message:
      "Hexagonal boundary: core must not import database clients or job queues. Define a port in src/ports/ instead.",
  },
  // Core never imports provider SDKs — define a port instead.
  {
    group: ["@aws-sdk/**", "openai", "@anthropic-ai/sdk", "@stability/**", "wavespeed*", "wavespeedai"],
    message:
      "Hexagonal boundary: core must not import provider SDKs. Define a port in src/ports/ instead.",
  },
];

// UI (app/components) and the worker call core functions only — never adapters,
// database clients/queues, or provider SDKs.
const HEXAGONAL_BOUNDARY_CALLERS = [
  {
    group: ["**/adapters/**", "@/adapters/**", "../adapters/**"],
    message:
      "Hexagonal boundary: route handlers, components and the worker call core functions only — never adapters, the database, or provider SDKs directly.",
  },
  {
    group: [
      "drizzle-orm",
      "drizzle-orm/**",
      "drizzle-kit",
      "pg",
      "postgres",
      "mysql2",
      "@neondatabase/**",
      "@vercel/postgres",
      "pg-boss",
      "redis",
    ],
    message:
      "Hexagonal boundary: route handlers, components and the worker must not import database clients or job queues — call core functions instead.",
  },
  {
    group: ["@aws-sdk/**", "openai", "@anthropic-ai/sdk", "@stability/**", "wavespeed*", "wavespeedai"],
    message:
      "Hexagonal boundary: route handlers, components and the worker must not import provider SDKs — call core functions instead.",
  },
];

const eslintConfig = [
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "dist-worker/**",
      "out/**",
      "next-env.d.ts",
    ],
  },
  ...nextConfigs,
  {
    // AD: one logger wrapper — raw console.* is forbidden under src/.
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-console": "error",
    },
  },
  {
    // The logger wrapper itself writes to the console.
    files: ["src/core/observability/logger.ts"],
    rules: {
      "no-console": "off",
    },
  },
  {
    files: ["src/core/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: HEXAGONAL_BOUNDARY_CORE }],
    },
  },
  {
    files: ["src/app/**/*.{ts,tsx}", "src/components/**/*.{ts,tsx}", "src/worker/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: HEXAGONAL_BOUNDARY_CALLERS }],
    },
  },
];

export default eslintConfig;
