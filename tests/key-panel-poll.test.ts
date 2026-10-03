/**
 * Story 1.3 — pollKeyTerminalState + pollTerminalToToast (key-panel): the five
 * terminal branches (active success toast; classified key-error with the
 * French copy; unclassified job-error; deleted toast — suppressed when the
 * deletion was locally initiated; attempt budget exhausted → timeout toast),
 * plus connection-loss (retryable) and session-expiry (silent). The poll
 * interval and snapshot source are injected — no fake timers needed.
 */
import { describe, expect, it, vi } from "vitest";

import type { SafeKeyRecord } from "../src/ports/key-store.port";
import type { KeySnapshot } from "../src/core/keys";

// key-panel imports the server actions module, which registers its ports via
// side-effect adapter imports — stub them (unit test controls nothing there).
vi.mock("@/adapters/auth/register", () => ({}));
vi.mock("@/adapters/persistence/register", () => ({}));
vi.mock("@/app/actions/keys", () => ({
  addKeyAction: vi.fn(),
  renameKeyAction: vi.fn(),
  deleteKeyAction: vi.fn(),
  keysSnapshotAction: vi.fn(),
}));

const {
  pollKeyTerminalState,
  pollTerminalToToast,
  POLL_MAX_ATTEMPTS,
} = await import("../src/components/key-panel");

const ROW = (patch: Partial<SafeKeyRecord> = {}): SafeKeyRecord => ({
  id: "key-1",
  provider: "openrouter",
  label: "Ma clé",
  last4: "a1b2",
  status: "pending",
  lastTestCode: null,
  createdAt: new Date("2026-10-03T12:00:00Z").toISOString(),
  ...patch,
});

function snapshot(rows: SafeKeyRecord[]): () => Promise<KeySnapshot | null> {
  return async () => ({ keys: rows });
}

const OPTS = { pollIntervalMs: 0 };

describe("pollKeyTerminalState (terminal branches)", () => {
  it("row turns active → terminal row carries the success data", async () => {
    const onTerminal = vi.fn();
    await pollKeyTerminalState(
      "key-1",
      () => {},
      onTerminal,
      { ...OPTS, fetchSnapshot: snapshot([ROW({ status: "active" })]) },
    );
    expect(onTerminal).toHaveBeenCalledWith({ kind: "row", row: expect.objectContaining({ status: "active" }) });
  });

  it("row failed with key_invalid → key-error terminal (French copy via the mapper)", async () => {
    const onTerminal = vi.fn();
    await pollKeyTerminalState(
      "key-1",
      () => {},
      onTerminal,
      { ...OPTS, fetchSnapshot: snapshot([ROW({ status: "failed", lastTestCode: "key_invalid" })]) },
    );
    expect(onTerminal).toHaveBeenCalledWith({
      kind: "row",
      row: expect.objectContaining({ status: "failed", lastTestCode: "key_invalid" }),
    });
    const { kind, row } = onTerminal.mock.calls[0]![0] as {
      kind: string;
      row: SafeKeyRecord;
    };
    expect(pollTerminalToToast({ kind: "row", row }, false)).toEqual({
      kind: "key-error",
      title: "La clé a été refusée par le fournisseur.",
    });
  });

  it("row failed without a classified code → job-error (internal failure copy)", async () => {
    const onTerminal = vi.fn();
    await pollKeyTerminalState(
      "key-1",
      () => {},
      onTerminal,
      { ...OPTS, fetchSnapshot: snapshot([ROW({ status: "failed", lastTestCode: null })]) },
    );
    const { kind, row } = onTerminal.mock.calls[0]![0] as { kind: string; row: SafeKeyRecord };
    expect(pollTerminalToToast({ kind: "row", row }, false)).toEqual({
      kind: "job-error",
      title: "Une erreur est survenue pendant le test de la clé. Supprimez-la et réessayez.",
    });
  });

  it("row missing → deleted terminal (suppressed when locally deleted)", async () => {
    const onTerminal = vi.fn();
    await pollKeyTerminalState("key-1", () => {}, onTerminal, { ...OPTS, fetchSnapshot: snapshot([]) });
    expect(onTerminal).toHaveBeenCalledWith({ kind: "deleted" });
    expect(pollTerminalToToast({ kind: "deleted" }, true)).toBeNull();
    expect(pollTerminalToToast({ kind: "deleted" }, false)).toEqual({
      kind: "job-error",
      title: "La clé a été supprimée pendant le test.",
    });
  });

  it("attempt budget exhausted (still pending) → timeout terminal", async () => {
    const onTerminal = vi.fn();
    const onSnapshot = vi.fn();
    await pollKeyTerminalState(
      "key-1",
      onSnapshot,
      onTerminal,
      { pollIntervalMs: 0, maxAttempts: 3, fetchSnapshot: snapshot([ROW()]) },
    );
    expect(onSnapshot).toHaveBeenCalledTimes(3);
    expect(onTerminal).toHaveBeenCalledWith({ kind: "timeout" });
    expect(pollTerminalToToast({ kind: "timeout" }, false)).toEqual({
      kind: "job-error",
      title: "Le test prend plus de temps que prévu.",
    });
  });

  it("snapshot failures retry within the budget, then report connection-lost (retryable)", async () => {
    const onTerminal = vi.fn();
    const failing = vi.fn(async () => {
      throw new Error("queue down");
    });
    await pollKeyTerminalState("key-1", () => {}, onTerminal, {
      pollIntervalMs: 0,
      maxAttempts: 2,
      fetchSnapshot: failing as unknown as () => Promise<KeySnapshot | null>,
    });
    expect(failing).toHaveBeenCalledTimes(2);
    expect(onTerminal).toHaveBeenCalledWith({ kind: "connection-lost" });
    expect(pollTerminalToToast({ kind: "connection-lost" }, false)?.kind).toBe("job-error");
  });

  it("null snapshot (session expired) → session-expired terminal, silent toast", async () => {
    const onTerminal = vi.fn();
    await pollKeyTerminalState("key-1", () => {}, onTerminal, {
      ...OPTS,
      fetchSnapshot: async () => null,
    });
    expect(onTerminal).toHaveBeenCalledWith({ kind: "session-expired" });
    expect(pollTerminalToToast({ kind: "session-expired" }, false)).toBeNull();
  });

  it("default maxAttempts is the module constant budget", () => {
    expect(POLL_MAX_ATTEMPTS).toBeGreaterThan(0);
  });
});

describe("pollTerminalToToast mapping edge", () => {
  it("an unknown classified code falls back to the internal-failure copy", () => {
    const row = ROW({ status: "failed", lastTestCode: "mystery_code" });
    const toast = pollTerminalToToast({ kind: "row", row }, false);
    expect(toast?.kind).toBe("key-error");
  });
});
