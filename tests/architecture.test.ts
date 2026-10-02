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

// Captures module specifiers from: `from 'x'`, `require('x')`, `import('x')`, bare `import 'x'`.
const SOURCE_RE =
  /\bfrom\s*['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s*['"]([^'"]+)['"]/gm;

export function findCoreBoundaryViolations(
  files: { path: string; content: string }[],
  rules: Rule[] = FORBIDDEN_RULES,
): string[] {
  const violations: string[] = [];
  for (const file of files) {
    for (const match of file.content.matchAll(SOURCE_RE)) {
      const source = match.slice(1).find((g) => g !== undefined);
      if (!source) continue;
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
    const violations = findCoreBoundaryViolations(files, CALLER_RULES);
    expect(violations).toEqual([]);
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
