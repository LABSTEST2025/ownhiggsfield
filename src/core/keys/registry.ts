/**
 * Port registry for the key store (Story 1.3) — same globalThis pattern as the
 * auth gateway (src/core/auth/registry.ts): registered once by a side-effect
 * import (src/adapters/persistence/register.ts, pulled in by the root layout —
 * scoped hexagonal-boundary exception, mirrored in eslint.config.mjs and
 * tests/architecture.test.ts).
 */
import type { KeyStore } from "../../ports/key-store.port";

const KEY_STORE_KEY = "__nova_keyStore__";

interface RegistryGlobal {
  __nova_keyStore__?: KeyStore;
}

export function registerKeyStore(store: KeyStore): void {
  (globalThis as RegistryGlobal)[KEY_STORE_KEY] = store;
}

export function getKeyStore(): KeyStore {
  const store = (globalThis as RegistryGlobal)[KEY_STORE_KEY];
  if (!store) {
    throw new Error(
      "Key store not registered. The root layout must keep its side-effect " +
        "import of '@/adapters/persistence/register' (scoped boundary exception #3, Story 1.3).",
    );
  }
  return store;
}
