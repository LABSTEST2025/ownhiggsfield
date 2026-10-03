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

// Caller rules minus the adapters group — the shape of the two scoped
// exceptions below (Story 1.2): only the adapters/auth group opens, never the
// database-client or provider-SDK groups.
const HEXAGONAL_BOUNDARY_CALLERS_WITHOUT_ADAPTERS = HEXAGONAL_BOUNDARY_CALLERS.filter(
  (rule) => !rule.group.includes("**/adapters/**"),
);

// The adapters group narrowed to adapters/auth only (gitignore-style negated
// patterns, per the no-restricted-imports `patterns.group` contract): the two
// scoped exception files may import @/adapters/auth/* and nothing else under
// adapters — truly mirroring the CALLER_EXCEPTIONS of tests/architecture.test.ts.
const HEXAGONAL_BOUNDARY_CALLERS_AUTH_ONLY = HEXAGONAL_BOUNDARY_CALLERS.map((rule) =>
  rule.group.includes("**/adapters/**")
    ? {
        ...rule,
        // Directory-level negations first, then the subtree: gitignore cannot
        // re-include children of an excluded directory.
        group: [
          ...rule.group,
          "!**/adapters/auth",
          "!@/adapters/auth",
          "!**/adapters/auth/**",
          "!@/adapters/auth/**",
        ],
      }
    : rule,
);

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
  {
    // Hexagonal-boundary exception #1 (Story 1.2): the auth route handler is
    // the single composition root — the one place Next must see better-auth.
    // Glob brackets escaped — they are character classes in eslint globs.
    // Only @/adapters/auth/* imports open; other adapters stay forbidden
    // (negated patterns above). Mirrored by the CALLER_EXCEPTIONS in
    // tests/architecture.test.ts.
    files: ["src/app/api/auth/\\[...all\\]/route.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: HEXAGONAL_BOUNDARY_CALLERS_AUTH_ONLY }],
    },
  },
  {
    // Hexagonal-boundary exception #2 (Story 1.2): the root layout's
    // side-effect import of '@/adapters/auth/register' registers the session
    // port so every server render goes through core. Only @/adapters/auth/*
    // imports open (negated patterns above); DB clients, provider SDKs and
    // other adapters stay forbidden here. Mirrored by the CALLER_EXCEPTIONS
    // in tests/architecture.test.ts.
    files: ["src/app/layout.tsx"],
    rules: {
      "no-restricted-imports": ["error", { patterns: HEXAGONAL_BOUNDARY_CALLERS_AUTH_ONLY }],
    },
  },
];

export default eslintConfig;
