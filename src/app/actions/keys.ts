/**
 * Key server actions (Story 1.3, AD-8): every key mutation is server-only.
 * Thin surface → core functions (validation, ownership, store/jobs ports),
 * French errors, never a trap for the operator. Unauthenticated calls are
 * denied with a French message (the protected layout guard redirects page
 * loads; actions answer with a structured error).
 */
"use server";

import { createLogger } from "@/core/observability/logger";
import { getOptionalSession } from "@/core/auth/session";
// Server actions execute outside the render path: register the session and
// key/jobs ports here too (side-effect imports — scoped hexagonal-boundary
// exceptions, mirrored in eslint.config.mjs and tests/architecture.test.ts)
// so a cold process executing an action before any page render still finds
// the ports registered.
import "@/adapters/auth/register";
import "@/adapters/persistence/register";
import {
  addKey,
  balanceSnapshot,
  deleteKey,
  keyMoneySnapshots,
  keySnapshot,
  renameKey,
  KeyAccessError,
  KeyValidationError,
} from "@/core/keys";
import type { BalanceView, KeyMoneySnapshot, KeySnapshot } from "@/core/keys";
import type { SafeKeyRecord } from "@/ports/key-store.port";

const logger = createLogger({ service: "nova-web", bindings: { domain: "keys" } });

export interface ActionResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

const SESSION_EXPIRED = "Session expirée. Reconnectez-vous.";
const UNEXPECTED_FAILURE = "L'opération a échoué. Réessayez dans un instant.";

export async function addKeyAction(input: {
  provider: string;
  label: string;
  key: string;
}): Promise<ActionResult<SafeKeyRecord>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    const record = await addKey(session.id, input);
    return { ok: true, data: record };
  } catch (error) {
    if (error instanceof KeyValidationError) return { ok: false, error: error.message };
    logger.error("addKeyAction failed", { error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

export async function renameKeyAction(
  keyId: string,
  label: string,
): Promise<ActionResult<SafeKeyRecord>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    const record = await renameKey(session.id, keyId, label);
    return { ok: true, data: record };
  } catch (error) {
    if (error instanceof KeyValidationError) return { ok: false, error: error.message };
    if (error instanceof KeyAccessError) return { ok: false, error: error.message };
    logger.error("renameKeyAction failed", { keyId, error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

export async function deleteKeyAction(keyId: string): Promise<ActionResult<true>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    await deleteKey(session.id, keyId);
    return { ok: true, data: true };
  } catch (error) {
    if (error instanceof KeyAccessError) return { ok: false, error: error.message };
    logger.error("deleteKeyAction failed", { keyId, error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

/**
 * Polling read for the Key panel. Null means no session (stop polling);
 * unexpected failures RETHROW so the poller can surface a retryable error
 * instead of mistaking an outage for session expiry.
 */
export async function keysSnapshotAction(): Promise<KeySnapshot | null> {
  const session = await getOptionalSession();
  if (!session) return null;
  return keySnapshot(session.id);
}

/**
 * Live balance read for the Top-bar pill (Story 1.4, AD-8): mutation-free,
 * session-guarded, one read path through core. Errors stay generic and
 * retryable — the pill keeps its last state and retries on the next interval.
 */
export async function balanceSnapshotAction(): Promise<ActionResult<BalanceView>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    const view = await balanceSnapshot(session.id);
    return { ok: true, data: view };
  } catch (error) {
    logger.error("balanceSnapshotAction failed", { error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}

/**
 * Per-key money read for the Key panel (Story 6.1, AD-8): one `{ keyId,
 * money }` snapshot per ACTIVE key, through the same core read path as the
 * pill. Session-guarded, mutation-free; errors stay generic and retryable —
 * the panel keeps its last known money and retries on the next interval.
 */
export async function keyMoneySnapshotAction(): Promise<ActionResult<KeyMoneySnapshot[]>> {
  const session = await getOptionalSession();
  if (!session) return { ok: false, error: SESSION_EXPIRED };
  try {
    const snapshots = await keyMoneySnapshots(session.id);
    return { ok: true, data: snapshots };
  } catch (error) {
    logger.error("keyMoneySnapshotAction failed", { error });
    return { ok: false, error: UNEXPECTED_FAILURE };
  }
}
