/**
 * Cost reconciliation leg (Story 2.7): resolves terminal rows whose `billed`
 * determination is still open (null) by asking the provider's billing records
 * — WaveSpeedAI's billings-search (matched on `providerTaskId`); OpenRouter
 * exposes no billing-list endpoint, so its `getBillingRecords` stub throws
 * `not_implemented` and pending rows resolve `estimated` immediately (the
 * recorded decision: the response usage path governs).
 *
 * Core-pure: ports/registries only, dep-injectable for unit tests (the
 * `sweepStaleGenerations` idiom). Every resolution goes THROUGH the
 * persistence guard (`reconcileGenerationCost` → the core money mapping) —
 * never around it. Never throws: a leg failure degrades to a logged warning
 * and the next tick (worker idiom).
 *
 * Resolution rules (spec 2.7):
 *  - row older than RECONCILIATION_MAX_AGE_MS → resolve estimated (bounded
 *    retry window — the money question is answered, never silent);
 *  - providerTaskId null → resolve estimated (nothing to match against);
 *  - billing record matched on taskId → `moneyFromUsage` real cost, billed
 *    true, costSource provider;
 *  - adapter throws not_implemented → resolve estimated;
 *  - any other adapter error → leave pending, retried next tick.
 */
import { requireEnv } from "../shared/env";
import { decodeMasterKey, decryptSecret, unwrapKey, zeroize } from "../vault";
import { ProviderError } from "../errors";
import type { ProviderPort } from "../../ports/provider.port";
import type { KeyStore } from "../../ports/key-store.port";
import type { GenerationsPort } from "../../ports/generations.port";
import { getProviderPort } from "../providers/registry";
import { getKeyStore } from "../keys/registry";
import { getGenerations } from "./registry";
import {
  RECONCILIATION_LIST_LIMIT,
  RECONCILIATION_MAX_AGE_MS,
  RECONCILIATION_WINDOW_DELTA_MS,
} from "./generation";
import { createLogger } from "../observability/logger";
import { microsToUsd } from "../shared/micro-usd";

const log = createLogger({ service: "nova-worker", bindings: { domain: "reconciliation" } });

export interface ReconciliationDeps {
  /** Defaults to the registered GenerationsPort. */
  generations?: GenerationsPort;
  /** Defaults to the registered KeyStore (worker key-vault idiom). */
  keys?: KeyStore;
  /** Defaults to the registered provider port (module registry). */
  providerPort?: (provider: string) => ProviderPort;
  /** Master key for key decryption — worker-only. Defaults to NOVA_MASTER_KEY. */
  masterKey?: Uint8Array;
}

/**
 * One reconciliation tick over the bounded pending listing. Resolve order per
 * row: max-age first (bounded window), then null-taskId, then the provider
 * query. A matched record without a usable figure (adapter could not convert
 * the price) resolves without a figure rather than pretending a truth it
 * cannot represent.
 */
export async function reconcileGenerationCosts(now: Date, deps: ReconciliationDeps = {}): Promise<void> {
  const port = deps.generations ?? getGenerations();
  const keys = deps.keys ?? getKeyStore();
  const providerPortOf = deps.providerPort ?? getProviderPort;
  // Resolved lazily so a tick without decryptable rows never requires the env.
  let masterKey = deps.masterKey;
  const masterKeyOnce = (): Uint8Array =>
    (masterKey ??= decodeMasterKey(requireEnv("NOVA_MASTER_KEY")));

  let pending: Awaited<ReturnType<GenerationsPort["listPendingReconciliation"]>>;
  try {
    pending = await port.listPendingReconciliation(RECONCILIATION_LIST_LIMIT);
  } catch (error) {
    log.warn("Reconciliation pending read failed — retried next tick", { error });
    return;
  }

  for (const row of pending) {
    try {
      const ageMs = now.getTime() - Date.parse(row.createdAt);
      if (ageMs > RECONCILIATION_MAX_AGE_MS) {
        await port.reconcileGenerationCost(row.id, null);
        log.info("Pending row past the reconciliation window — resolved estimated", {
          generationId: row.id,
        });
        continue;
      }
      if (row.providerTaskId === null) {
        // Nothing to match against (e.g. a submit that never returned an id).
        await port.reconcileGenerationCost(row.id, null);
        continue;
      }

      const record = await keys.getEncryptedRecord(row.keyId);
      if (!record || !record.ciphertext || !record.wrappedDataKey) {
        // Key deleted mid-flight — leave pending; the max-age bound closes it.
        log.warn("Reconciliation skipped — key record missing", { generationId: row.id });
        continue;
      }
      const dataKey = unwrapKey(masterKeyOnce(), record.wrappedDataKey);
      let records;
      try {
        const key = decryptSecret(dataKey, record.ciphertext);
        // Bounded window around the row's creation (clock-skew buffer) to now.
        records = await providerPortOf(row.provider).getBillingRecords(
          {
            from: new Date(Date.parse(row.createdAt) - RECONCILIATION_WINDOW_DELTA_MS).toISOString(),
            to: now.toISOString(),
          },
          key,
        );
      } finally {
        zeroize(dataKey);
      }

      const match = records.find((candidate) => candidate.taskId === row.providerTaskId);
      if (!match) continue; // no match inside the window — retried next tick
      if (match.costMicroUsd === null) {
        // A matched charge the adapter could not convert: resolve without a
        // figure (estimated) — never pose a money truth we cannot represent.
        await port.reconcileGenerationCost(row.id, null);
        log.warn("Matched billing record carried no usable price — resolved estimated", {
          generationId: row.id,
          taskId: row.providerTaskId,
        });
        continue;
      }
      const written = await port.reconcileGenerationCost(row.id, {
        costMicroUsd: match.costMicroUsd,
        rawCostUsd: match.rawCostUsd ?? microsToUsd(match.costMicroUsd),
        isByok: null,
      });
      if (written) {
        log.info("Reconciliation matched — real cost recorded", {
          generationId: row.id,
          taskId: row.providerTaskId,
        });
      }
    } catch (error) {
      if (error instanceof ProviderError && error.code === "not_implemented") {
        // No reconciliation capability (OpenRouter) — resolve immediately.
        try {
          await port.reconcileGenerationCost(row.id, null);
        } catch (resolveError) {
          log.warn("Capability-missing resolve failed — retried next tick", {
            generationId: row.id,
            error: resolveError,
          });
        }
        continue;
      }
      // Adapter/other error — the row stays pending, retried next tick.
      log.warn("Reconciliation failed for one row — stays pending", {
        generationId: row.id,
        error,
      });
    }
  }
}
