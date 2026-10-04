/**
 * Port registry for the storage port (Story 2.5, AD-9) — same globalThis
 * pattern as src/core/jobs/generations-registry.ts. The persistence register
 * module registers the Scaleway-backed implementation; the launch path (put)
 * and the view minting (signedGetUrl) consume it through this registry.
 */
import type { StoragePort } from "../../ports/storage.port";

const STORAGE_KEY = "__nova_storage__";

interface RegistryGlobal {
  __nova_storage__?: StoragePort;
}

export function registerStorage(storage: StoragePort): void {
  (globalThis as RegistryGlobal)[STORAGE_KEY] = storage;
}

export function getStorage(): StoragePort {
  const storage = (globalThis as RegistryGlobal)[STORAGE_KEY];
  if (!storage) {
    throw new Error(
      "Storage port not registered. The root layout must keep its side-effect " +
        "import of '@/adapters/persistence/register' (scoped boundary exception, Story 2.5).",
    );
  }
  return storage;
}
