/**
 * Architecture test — mechanical enforcement of the hexagonal boundary.
 * Mirrors the lint rules in eslint.config.mjs (`no-restricted-imports`):
 * src/core must never import adapters, database clients, job queues, or
 * provider SDKs. Deterministic, no network.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

interface Rule {
  pattern: RegExp;
  reason: string;
}

// Keep in sync with HEXAGONAL_BOUNDARY_CORE in eslint.config.mjs.
const FORBIDDEN_RULES: Rule[] = [
  {
    pattern: /(?:^|[./@])adapters\//,
    reason: "core must not import adapters — adapters implement ports and depend on core",
  },
  {
    pattern: /^drizzle-(?:orm|kit)(?:\/|$)/,
    reason: "core must not import database clients — define a port instead",
  },
  {
    pattern: /^(?:pg|postgres|mysql2|pg-boss|redis)(?:\/|$)/,
    reason: "core must not import database clients or job queues — define a port instead",
  },
  {
    pattern: /^@neondatabase\//,
    reason: "core must not import database clients — define a port instead",
  },
  {
    pattern: /^@vercel\/postgres/,
    reason: "core must not import database clients — define a port instead",
  },
  {
    pattern: /^@aws-sdk\//,
    reason: "core must not import provider SDKs — define a port instead",
  },
  {
    pattern: /^(?:openai|@anthropic-ai\/sdk|@stability\/[^/]+|wavespeed(?:ai)?)(?:\/|$)/,
    reason: "core must not import provider SDKs — define a port instead",
  },
];

// Caller rules: app, components and worker may call core only — never adapters,
// database clients/queues, or provider SDKs (mirrors HEXAGONAL_BOUNDARY_CALLERS).
const CALLER_RULES: Rule[] = FORBIDDEN_RULES.slice(0, 7);

// The two scoped hexagonal-boundary exceptions of Story 1.2 — keep in sync
// with the file-scoped overrides in eslint.config.mjs:
//   1. src/app/api/auth/[...all]/route.ts — the composition root; the one
//      place a route handler may import @/adapters/auth/* (better-auth).
//   2. src/app/layout.tsx — the side-effect imports of '@/adapters/auth/register'
//      (session port, Story 1.2) and '@/adapters/persistence/register' (key
//      store + jobs ports, Story 1.3) that register the ports for every
//      server render / key mutation.
//   3. src/worker/index.ts — the worker composition root; the one worker file
//      allowed to import the persistence register, the pg-boss queue adapter
//      and the two provider adapters (Story 1.3).
//   4. src/app/api/keys/route.ts + src/app/actions/keys.ts — the key surfaces
//      execute outside the render path, so they register the session +
//      key/jobs ports via the two register modules themselves (Story 1.3).
//   5. src/app/layout.tsx — extended in Story 2.2 with the side-effect import
//      of '@/adapters/providers/register' (the two provider modules — the web
//      process reads adapter parameter schemas through the registry, it never
//      calls fetchCatalog).
//   6. src/app/api/generations/route.ts + src/app/actions/generations.ts —
//      the generation surfaces execute outside the render path: the two
//      register modules (Story 2.5) plus the provider modules register (the
//      AD-10 schema authority feeds core's launch validation). Story 3.2
//      adds the [id] dossier route to the same exceptions.
// Only the adapters group opens for these files, and only these exact modules:
// anything else importing adapters stays a violation.
const CALLER_EXCEPTIONS: { file: RegExp; allowedSource: RegExp }[] = [
  {
    file: /src[\\/]app[\\/]api[\\/]auth[\\/]\[\.\.\.all\][\\/]route\.ts$/,
    allowedSource: /(?:@\/|\.{1,2}\/)adapters\/auth\//,
  },
  {
    file: /src[\\/]app[\\/]layout\.tsx$/,
    allowedSource: /(?:@\/|\.{1,2}\/)adapters\/(?:auth|persistence|providers)\/register$/,
  },
  {
    file: /src[\\/]worker[\\/]index\.ts$/,
    allowedSource:
      /(?:@\/|\.{1,2}\/)adapters\/(?:persistence\/register|queue\/pg-boss-queue|openrouter\/module|wavespeed\/module)$/,
  },
  {
    // Story 3.2 adds the [id] dossier route to the Story 2.5 generation
    // surfaces (same two register modules). Story 3.3 adds the [id]/download
    // route to the same exceptions (auth + persistence only — no providers
    // register needed: the download read resolves no parameter schema). The
    // Postgres storage backend adds the /api/storage serving route to the
    // same exceptions (persistence only).
    file: /src[\\/]app[\\/](?:api[\\/](?:keys|generations(?:[\\/]\[id\])?(?:[\\/]download)?|storage)[\\/]route\.ts|actions[\\/](?:keys|generations)\.ts)$/,
    allowedSource: /(?:@\/|\.{1,2}\/)adapters\/(?:auth|persistence)\/register$/,
  },
  {
    // Story 2.5: the generation surfaces also register the provider modules
    // (schema authority for the launch validation). The Story 3.3 download
    // route matches the allowlist too but registers nothing beyond the two
    // modules (harmless — this is an allowlist, not a requirement).
    file: /src[\\/]app[\\/](?:api[\\/]generations(?:[\\/]\[id\])?(?:[\\/]download)?[\\/]route\.ts|actions[\\/]generations\.ts)$/,
    allowedSource: /(?:@\/|\.{1,2}\/)adapters\/(?:auth|persistence|providers)\/register$/,
  },
]

// Captures module specifiers from: `from 'x'`, `require('x')`, `import('x')`, bare `import 'x'`.
const SOURCE_RE =
  /\bfrom\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s*['"]([^'"]+)['"]/gm;

export function findCoreBoundaryViolations(
  files: { path: string; content: string }[],
  rules: Rule[] = FORBIDDEN_RULES,
  allow: (file: string, source: string) => boolean = () => false,
): string[] {
  const violations: string[] = [];
  for (const file of files) {
    for (const match of file.content.matchAll(SOURCE_RE)) {
      const source = match.slice(1).find((g) => g !== undefined);
      if (!source) continue;
      if (allow(file.path, source)) continue;
      for (const rule of rules) {
        if (rule.pattern.test(source)) {
          violations.push(
            `${file.path}: imports "${source}" — ${rule.reason}`,
          );
          break;
        }
      }
    }
  }
  return violations;
}

function collectCoreFiles(rootDir: string): { path: string; content: string }[] {
  const files: { path: string; content: string }[] = [];
  function walk(dir: string): void {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx)$/.test(entry)) {
        files.push({ path: full, content: readFileSync(full, "utf8") });
      }
    }
  }
  walk(rootDir);
  return files;
}

const CORE_DIR = resolve(process.cwd(), "src/core");
const CALLER_DIRS = ["src/app", "src/components", "src/worker"].map((d) =>
  resolve(process.cwd(), d),
);

describe("hexagonal boundary (src/core purity)", () => {
  it("src/core imports nothing from adapters, DB clients, job queues, or provider SDKs", () => {
    const violations = findCoreBoundaryViolations(collectCoreFiles(CORE_DIR));
    expect(violations).toEqual([]);
  });

  it("app, components and worker import adapters/DB clients/SDKs only through core", () => {
    const files = CALLER_DIRS.flatMap((dir) => collectCoreFiles(dir));
    const violations = findCoreBoundaryViolations(
      files,
      CALLER_RULES,
      // Mirrors the file-scoped eslint overrides (scoped exceptions #1 and #2).
      (file, source) =>
        CALLER_EXCEPTIONS.some(
          (exception) => exception.file.test(file) && exception.allowedSource.test(source),
        ),
    );
    expect(violations).toEqual([]);
  });

  it("keeps the scoped caller exceptions narrow: non-exception callers and non-register imports still fail", () => {
    const allow = (file: string, source: string) =>
      CALLER_EXCEPTIONS.some(
        (exception) => exception.file.test(file) && exception.allowedSource.test(source),
      );
    // A caller outside the exception files is still a violation.
    expect(
      findCoreBoundaryViolations(
        [
          {
            path: "src/app/other/page.tsx",
            content: "import { db } from '@/adapters/persistence/db';\n",
          },
        ],
        CALLER_RULES,
        allow,
      ),
    ).toHaveLength(1);
    // An exception file importing a non-adapter-module source is still a violation.
    expect(
      findCoreBoundaryViolations(
        [
          {
            path: "src/app/layout.tsx",
            content: "import { db } from '@/adapters/persistence/db';\n",
          },
        ],
        CALLER_RULES,
        allow,
      ),
    ).toHaveLength(1);
    // The layout may only import the register modules — not the auth
    // instance, nor a provider module file directly.
    expect(
      findCoreBoundaryViolations(
        [
          {
            path: "src/app/layout.tsx",
            content: "import { auth } from '@/adapters/auth/better-auth';\n",
          },
          {
            path: "src/app/layout.tsx",
            content: "import { createOpenRouterModule } from '@/adapters/openrouter/module';\n",
          },
        ],
        CALLER_RULES,
        allow,
      ),
    ).toHaveLength(2);
    // The worker root may import the four composition modules only.
    expect(
      findCoreBoundaryViolations(
        [
          {
            path: "src/worker/index.ts",
            content: "import { db } from '@/adapters/persistence/db';\n",
          },
          {
            path: "src/worker/index.ts",
            content: "import { queue } from '@/adapters/queue/other-queue';\n",
          },
          {
            path: "src/worker/handlers.ts",
            content: "import { createPgBossQueue } from '../adapters/queue/pg-boss-queue';\n",
          },
        ],
        CALLER_RULES,
        allow,
      ),
    ).toHaveLength(3);
    // The key route/action exceptions open for the two register modules only,
    // and only in those two files.
    expect(
      findCoreBoundaryViolations(
        [
          {
            path: "src/app/api/keys/route.ts",
            content: "import { auth } from '@/adapters/auth/better-auth';\n",
          },
          {
            path: "src/app/api/keys/route.ts",
            content: "import { db } from '@/adapters/persistence/db';\n",
          },
          {
            path: "src/app/api/other/route.ts",
            content: "import '@/adapters/persistence/register';\n",
          },
        ],
        CALLER_RULES,
        allow,
      ),
    ).toHaveLength(3);
    // The exceptions themselves pass.
    expect(
      findCoreBoundaryViolations(
        [
          {
            path: "src/app/api/auth/[...all]/route.ts",
            content: "import { auth } from '@/adapters/auth/better-auth';\n",
          },
          { path: "src/app/layout.tsx", content: "import '@/adapters/auth/register';\n" },
          {
            path: "src/app/layout.tsx",
            content: "import '@/adapters/persistence/register';\n",
          },
          {
            path: "src/app/layout.tsx",
            content: "import '@/adapters/providers/register';\n",
          },
          {
            path: "src/worker/index.ts",
            content: [
              "import { createOpenRouterModule } from '../adapters/openrouter/module';\n",
              "import { createWaveSpeedModule } from '../adapters/wavespeed/module';\n",
              "import { startKeyJobsWorker } from '../adapters/queue/pg-boss-queue';\n",
              "import '../adapters/persistence/register';\n",
            ].join(""),
          },
          {
            path: "src/app/api/keys/route.ts",
            content:
              "import '@/adapters/auth/register';\nimport '@/adapters/persistence/register';\n",
          },
          {
            path: "src/app/actions/keys.ts",
            content:
              "import '@/adapters/auth/register';\nimport '@/adapters/persistence/register';\n",
          },
        ],
        CALLER_RULES,
        allow,
      ),
    ).toEqual([]);
  });

  it("pins the root layout's register side-effect imports (port registration)", () => {
    // The port registrations ride side-effect imports in the root layout
    // (boundary exceptions #2 and #3, extended with the provider modules in
    // Story 2.2). A plausible cleanup would delete them — and every server
    // render or key mutation would throw "not registered" with all suites
    // green. Pinned here so the cleanup cannot pass unnoticed.
    const layout = readFileSync(resolve(process.cwd(), "src/app/layout.tsx"), "utf8");
    expect(layout).toMatch(/import\s+['"]@\/adapters\/auth\/register['"]/);
    expect(layout).toMatch(/import\s+['"]@\/adapters\/persistence\/register['"]/);
    expect(layout).toMatch(/import\s+['"]@\/adapters\/providers\/register['"]/);
  });

  it("reports a violation naming the file when core imports an adapter", () => {
    const violations = findCoreBoundaryViolations([
      {
        path: "src/core/violating.ts",
        content: "import { db } from '@/adapters/persistence/db';\n",
      },
    ]);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("src/core/violating.ts");
    expect(violations[0]).toContain("@/adapters/persistence/db");
  });

  it("reports violations for database clients, job queues and provider SDKs", () => {
    const violations = findCoreBoundaryViolations([
      { path: "src/core/a.ts", content: "import { drizzle } from 'drizzle-orm/node-postgres';\n" },
      { path: "src/core/b.ts", content: "const boss = require('pg-boss');\n" },
      { path: "src/core/c.ts", content: "export * from 'openai';\n" },
    ]);
    expect(violations).toHaveLength(3);
  });

  it("accepts imports through ports and within core", () => {
    const violations = findCoreBoundaryViolations([
      {
        path: "src/core/service.ts",
        content:
          "import type { KeyStore } from '@/ports/key-store';\nimport { createLogger } from './observability/logger';\n",
      },
    ]);
    expect(violations).toEqual([]);
  });
});
