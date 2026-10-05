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

// Caller rules minus the adapters group — the shape of the scoped exceptions
// below (Stories 1.2/1.3): only the register/composition modules open, never
// the database-client or provider-SDK groups.
// The adapters group narrowed to the whole auth subtree for the auth route
// handler only (Story 1.2): the composition root imports the better-auth
// instance itself, not just the register module.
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

// The adapters group narrowed to the two side-effect register modules (Stories
// 1.2 + 1.3) for the root layout. Gitignore semantics inside
// no-restricted-imports cannot re-include a file whose parent directory is
// excluded, so each opened subtree needs the sandwich: re-include the
// directory, re-exclude its children, re-include the exact module. Only
// '@/adapters/auth/register' and '@/adapters/persistence/register' open —
// DB clients, provider SDKs and other adapter imports stay forbidden here.
// Mirrors the CALLER_EXCEPTIONS of tests/architecture.test.ts.
const HEXAGONAL_BOUNDARY_CALLERS_LAYOUT_REGISTER_ONLY = HEXAGONAL_BOUNDARY_CALLERS.map(
  (rule) =>
    rule.group.includes("**/adapters/**")
      ? {
          ...rule,
          group: [
            ...rule.group,
            "!**/adapters/auth",
            "**/adapters/auth/**",
            "!**/adapters/auth/register",
            "!@/adapters/auth/register",
            "!**/adapters/persistence",
            "**/adapters/persistence/**",
            "!**/adapters/persistence/register",
            "!@/adapters/persistence/register",
            // Story 2.2: the provider-modules register (parameter-schema reads
            // through the registry — never fetchCatalog).
            "!**/adapters/providers",
            "**/adapters/providers/**",
            "!**/adapters/providers/register",
            "!@/adapters/providers/register",
          ],
        }
      : rule,
);

// The adapters group narrowed to the four worker composition-root modules
// (Story 1.3) — same sandwich recipe per opened subtree: persistence register,
// pg-boss queue adapter, and the two provider adapters. The provider-SDK rule
// gets the wavespeed sandwich too (its 'wavespeed*' pattern matches the
// adapters/wavespeed directory itself). Nothing else opens for the worker.
// Mirrors the CALLER_EXCEPTIONS of tests/architecture.test.ts.
function withWorkerCompositionExceptions(rule) {
  const opensAdapterModule =
    rule.group.includes("**/adapters/**") || rule.group.includes("wavespeed*");
  if (!opensAdapterModule) return rule;
  return {
    ...rule,
    group: [
      ...rule.group,
      "!**/adapters/persistence",
      "**/adapters/persistence/**",
      "!**/adapters/persistence/register",
      "!**/adapters/queue",
      "**/adapters/queue/**",
      "!**/adapters/queue/pg-boss-queue",
      "!**/adapters/openrouter",
      "**/adapters/openrouter/**",
      "!**/adapters/openrouter/module",
      "!**/adapters/wavespeed",
      "**/adapters/wavespeed/**",
      "!**/adapters/wavespeed/module",
    ],
  };
}

const HEXAGONAL_BOUNDARY_CALLERS_WORKER_ROOT_ONLY =
  HEXAGONAL_BOUNDARY_CALLERS.map(withWorkerCompositionExceptions);

// Same two-register sandwich as the layout, for the Story 1.3 key surfaces
// that execute outside the render path (route handlers and server actions
// never render the root layout, so the port registrations must ride in the
// files themselves): /api/keys and the key server actions. Mirrors the
// CALLER_EXCEPTIONS of tests/architecture.test.ts.
function withSessionAndKeyStoreRegisterExceptions(rule) {
  if (!rule.group.includes("**/adapters/**")) return rule;
  return {
    ...rule,
    group: [
      ...rule.group,
      "!**/adapters/auth",
      "**/adapters/auth/**",
      "!**/adapters/auth/register",
      "!@/adapters/auth/register",
      "!**/adapters/persistence",
      "**/adapters/persistence/**",
      "!**/adapters/persistence/register",
      "!@/adapters/persistence/register",
    ],
  };
}

const HEXAGONAL_BOUNDARY_CALLERS_KEYS_REGISTER_ONLY =
  HEXAGONAL_BOUNDARY_CALLERS.map(withSessionAndKeyStoreRegisterExceptions);

// Same two-register sandwich as the key surfaces, for the Story 2.5
// generation surfaces (route handler + server actions execute outside the
// render path). The provider-modules register opens too — the AD-10 schema
// authority feeds core's launch validation. Mirrors the CALLER_EXCEPTIONS of
// tests/architecture.test.ts.
function withGenerationSurfaceRegisterExceptions(rule) {
  if (!rule.group.includes("**/adapters/**")) return rule;
  return {
    ...rule,
    group: [
      ...withSessionAndKeyStoreRegisterExceptions(rule).group,
      "!**/adapters/providers",
      "**/adapters/providers/**",
      "!**/adapters/providers/register",
      "!@/adapters/providers/register",
    ],
  };
}

const HEXAGONAL_BOUNDARY_CALLERS_GENERATIONS_REGISTER_ONLY =
  HEXAGONAL_BOUNDARY_CALLERS.map(withGenerationSurfaceRegisterExceptions);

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
    // Hexagonal-boundary exception #2 (Stories 1.2 + 1.3): the root layout's
    // side-effect imports of '@/adapters/auth/register' (session port) and
    // '@/adapters/persistence/register' (key store + jobs ports) — so every
    // server render and every key mutation goes through core. Only these two
    // register modules open; other adapters, DB clients and provider SDKs
    // stay forbidden here. Mirrored by the CALLER_EXCEPTIONS in
    // tests/architecture.test.ts.
    files: ["src/app/layout.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: HEXAGONAL_BOUNDARY_CALLERS_LAYOUT_REGISTER_ONLY },
      ],
    },
  },
  {
    // Hexagonal-boundary exceptions #5 and #6 (Story 1.3): the key route
    // handler and the key server actions execute outside the render path —
    // they register the session + key/jobs ports themselves via the two
    // register modules. Mirrored by the CALLER_EXCEPTIONS in
    // tests/architecture.test.ts.
    files: ["src/app/api/keys/route.ts", "src/app/actions/keys.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: HEXAGONAL_BOUNDARY_CALLERS_KEYS_REGISTER_ONLY },
      ],
    },
  },
  {
    // Hexagonal-boundary exception (Story 2.5): the generation route handler
    // and server actions execute outside the render path — they register the
    // session + key/jobs/catalog/generations/storage ports themselves via the
    // two register modules, plus the provider modules register (schema
    // authority). Story 3.2 adds the [id] dossier route to the same
    // exceptions (glob brackets escaped — they are character classes in
    // eslint globs). Story 3.3 adds the [id]/download route to the same
    // exceptions (auth + persistence only — no providers register needed:
    // the download read resolves no parameter schema). The Postgres storage
    // backend adds the /api/storage serving route to the same exceptions
    // (persistence only — same two-module shape, no providers register).
    // Mirrored by the CALLER_EXCEPTIONS in tests/architecture.test.ts.
    files: [
      "src/app/api/generations/route.ts",
      "src/app/api/generations/\\[id\\]/route.ts",
      "src/app/api/generations/\\[id\\]/download/route.ts",
      "src/app/api/storage/route.ts",
      "src/app/actions/generations.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: HEXAGONAL_BOUNDARY_CALLERS_GENERATIONS_REGISTER_ONLY },
      ],
    },
  },
  {
    // Hexagonal-boundary exception #4 (Story 1.3): the worker composition root
    // — the one worker file allowed to import the persistence register, the
    // pg-boss queue adapter and the two provider adapters. Every other
    // src/worker/** file (handlers included) stays core/ports only. Mirrored
    // by the CALLER_EXCEPTIONS in tests/architecture.test.ts.
    files: ["src/worker/index.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: HEXAGONAL_BOUNDARY_CALLERS_WORKER_ROOT_ONLY },
      ],
    },
  },
];

export default eslintConfig;
