# src/worker

The pg-boss worker process — a separate systemd service (`nova-worker.service`,
separate user `nova-worker`) next to the Next.js web process.

- Built by `npm run build:worker` → `dist-worker/worker/index.js` (CommonJS).
- Only process allowed to decrypt provider keys (Stories 1.3/1.4/2.2).
- Imports core functions; lint forbids importing `src/adapters/` directly —
  with ONE scoped exception (mirrored in eslint.config.mjs and
  tests/architecture.test.ts): `src/worker/index.ts` is the composition root
  and may import exactly the persistence register, the pg-boss queue adapter
  and the two provider modules (`openrouter`/`wavespeed` — Story 2.2 modules:
  port + fetchCatalog + parameter schema).
- `src/worker/handlers.ts` (ingest + key-test + balance + catalog-sync job
  handlers, plus the stale-catalog bootstrap) stays core/ports only so it is
  unit-testable without a live queue.
- Requires `NOVA_MASTER_KEY` in its environment (AD-3, generate with
  `openssl rand -base64 32`); the web process must never receive it.
- `@noble/ciphers` (pure ESM) loads in the CommonJS bundle via require(esm) —
  verified live on Node 22.23 (require(esm) needs Node ≥ 22.12).

Relative imports only in `src/worker/**` and `src/adapters/**`: the worker
build (tsconfig.worker.json, CommonJS) does not rewrite `@/*` path aliases,
so alias imports would emit `require("@/…")` and break at runtime.
