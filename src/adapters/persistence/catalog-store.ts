/**
 * CatalogStore port implementation over Drizzle (Stories 2.2 + 5.1) — the
 * drizzle idiom of key-store.ts (mock-db testable). Write contract: upsert by
 * (provider, providerModelId), bump `providers.synced_at` ONLY on a replace,
 * soft-deactivate the models absent from the payload — never delete — SCOPED
 * to the snapshot's covered modalities (Story 5.1 NFR-1: a failing endpoint
 * never deactivates the other modality's rows). Read paths serve core
 * (listActiveModels) and the worker bootstrap (isCatalogStale).
 */
import { and, eq, inArray, notInArray } from "drizzle-orm";

import { isProviderId, PROVIDER_CATALOG } from "../../core/providers/catalog";
import type { MicroUsdInt } from "../../core/shared/micro-usd";
import type {
  CatalogModelRow,
  CatalogModality,
  CatalogStore,
  SyncedModel,
} from "../../ports/catalog.port";
import { uuidv7 } from "../auth/uuid-v7";

import { db } from "./db";
import { providerModels, providers } from "./schema";

type DrizzleDb = typeof db;

/**
 * Freshness window for `isCatalogStale` — one missed daily sync (03:07 UTC
 * cron) leaves the catalog older than this, which re-triggers the boot
 * bootstrap without making a fresh (today 03:07) catalog stale by evening.
 */
const CATALOG_FRESH_WINDOW_MS = 24 * 60 * 60 * 1000;

function providerLabel(provider: string): string {
  return isProviderId(provider) ? PROVIDER_CATALOG[provider].label : provider;
}

export function createDrizzleCatalogStore(database: DrizzleDb = db): CatalogStore {
  return {
    async replaceProviderCatalog(
      provider: string,
      models: SyncedModel[],
      modalities: readonly CatalogModality[],
    ): Promise<void> {
      const now = new Date();
      // One transaction: the provider row (with its synced_at bump) and the
      // model upserts + soft-deactivation commit or roll back TOGETHER — a
      // mid-loop crash can never leave a partial catalog marked fresh (the
      // "synced_at bumped ONLY on a successful replace" invariant).
      await database.transaction(async (tx) => {
        await tx
          .insert(providers)
          .values({ providerId: provider, label: providerLabel(provider), syncedAt: now })
          .onConflictDoUpdate({
            target: providers.providerId,
            set: { label: providerLabel(provider), syncedAt: now },
          });

        for (const model of models) {
          await tx
            .insert(providerModels)
            .values({
              id: uuidv7(),
              providerId: provider,
              providerModelId: model.providerModelId,
              label: model.label,
              modality: model.modality,
              isActive: true,
              priceMicroUsd: model.priceMicroUsd,
              rawPricing: model.rawPricing,
              parameterSurface: model.parameterSurface,
              lastSyncedAt: now,
            })
            .onConflictDoUpdate({
              target: [providerModels.providerId, providerModels.providerModelId],
              set: {
                label: model.label,
                modality: model.modality,
                isActive: true,
                priceMicroUsd: model.priceMicroUsd,
                rawPricing: model.rawPricing,
                parameterSurface: model.parameterSurface,
                lastSyncedAt: now,
              },
            });
        }

        // Soft-deactivate the models absent from this payload — SCOPED to the
        // snapshot's covered modalities (Story 5.1 NFR-1): a modality the
        // snapshot does not cover (its endpoint failed or was empty-but-valid)
        // keeps its rows exactly as-is, including `is_active`. With no covered
        // modality at all, NO row is touched.
        if (modalities.length > 0) {
          const scope = and(
            eq(providerModels.providerId, provider),
            inArray(providerModels.modality, [...modalities]),
          );
          await tx
            .update(providerModels)
            .set({ isActive: false })
            .where(
              models.length === 0
                ? scope
                : and(
                    scope,
                    notInArray(
                      providerModels.providerModelId,
                      models.map((model) => model.providerModelId),
                    ),
                  ),
            );
        }
      });
    },

    async listActiveModels(modality: CatalogModality): Promise<CatalogModelRow[]> {
      // Deterministic chip order across syncs: provider, then label.
      const rows = await database
        .select({
          provider: providerModels.providerId,
          providerModelId: providerModels.providerModelId,
          label: providerModels.label,
          modality: providerModels.modality,
          priceMicroUsd: providerModels.priceMicroUsd,
        })
        .from(providerModels)
        .where(and(eq(providerModels.isActive, true), eq(providerModels.modality, modality)))
        .orderBy(providerModels.providerId, providerModels.label);
      // The bigint(mode: number) column reads back a plain number — rebrand
      // to MicroUsdInt at this edge (the stored value is already micros).
      return rows.map((row) => ({
        ...row,
        modality: row.modality as CatalogModality,
        priceMicroUsd: row.priceMicroUsd as MicroUsdInt | null,
      }));
    },

    async isCatalogStale(): Promise<boolean> {
      const rows = await database.select({ syncedAt: providers.syncedAt }).from(providers);
      const now = Date.now();
      return !rows.some(
        (row) => row.syncedAt !== null && now - row.syncedAt.getTime() < CATALOG_FRESH_WINDOW_MS,
      );
    },
  };
}
