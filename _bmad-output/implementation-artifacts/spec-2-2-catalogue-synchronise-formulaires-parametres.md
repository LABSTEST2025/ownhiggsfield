---
title: 'Story 2.2 — Catalogue synchronisé & formulaires de paramètres'
type: 'feature'
created: '2026-10-03'
status: 'done'
baseline_revision: '32dafdaa623b8b49796ed19604ef8718f540cfd9'
review_loop_iteration: 0
followup_review_recommended: true
context:
  - '_bmad-output/implementation-artifacts/epic-2-context.md'
warnings: ['oversized']
deferred:
  - summary: >-
      OpenRouter video catalog gap (verified 2026-10-03): GET /api/v1/models
      exposes NO video-capable models (0 of 466), so the sync cannot produce
      video rows for OpenRouter today; Story 2.5's video launch depends on a
      video catalog source (WaveSpeed /models listing To-verify, or OpenRouter
      exposing video models). Verify on first live sync before Story 2.5.
  - summary: >-
      WaveSpeed pricing endpoint ASSUMPTION: the addendum says a free pricing
      endpoint exists ("To verify") but the exact shape is unverified; the
      adapter converts whatever price field /api/v3/models exposes and sets
      priceMicroUsd null when absent. Verify against live docs/first sync
      before Story 2.3's estimator relies on WaveSpeed prices.
  - summary: >-
      OpenRouter image-parameter surface To-verify: the models API's
      supported_parameters/default_parameters are chat-oriented and do not
      enumerate /api/v1/images params; the adapter schema starts conservative
      (output count + ratio options) and must be verified against live /images
      behavior before Story 2.3 prices per-output counts.
---

<intent-contract>

## Intent

**Problem:** Créer has no models and no controls — Epic 1 left an empty placeholder, no `providers`/`provider_models` tables exist, and no model metadata anywhere in the codebase. The operator cannot configure a generation through real controls (FR-6).

**Approach:** A daily pg-boss cron sync writes `providers` and `provider_models` (incl. prices for the Story 2.3 estimator) from each provider's API via adapter-level `fetchCatalog` (the ProviderPort v1 shape from Story 2.1 stays untouched). The adapter's exported parameter schema is the single validation authority (AD-10): forms/chips are generated from it, a generic core validator runs over schema data, and catalog rows carry display metadata only. Créer renders one row of parameter chips (Model · ratio · duration · output count) with local validation — invalid combinations are flagged before launch, model-change incompatibilities are flagged with a French explanation, never silently removed.

## Boundaries & Constraints

**Always:**
- Hexagonal boundary: core defines the DTOs; adapters implement `fetchCatalog` + export the parameter schema; web/worker reach them only through registered core registries (registry pattern of `src/core/providers/registry.ts`).
- The schema exported by the adapter is the ONLY validation authority (AD-10) — catalog rows never validate; they carry display metadata only (label, modality, price).
- Provider USD price floats are converted to branded `MicroUsdInt` exactly once at the adapter edge (round half-even via `microsFromUsd`); the raw provider pricing payload is retained alongside for Story 2.3.
- Sync is idempotent and additive-safe: upsert by (provider, providerModelId); models absent from a payload are soft-deactivated (`is_active: false`), never deleted; a failed provider fetch NEVER wipes or touches the previous catalog.
- Plaintext keys are used only inside the worker at call time (existing vault idiom); the sync job carries keyId only, and OpenRouter's public models endpoint (verified 2026-10-03) needs no key at all.
- All operator-facing copy in French; parameters rendered as real controls (chips) — never a parameter JSON textarea.
- The recorded UX open question (§10: what a model change keeps/resets) is preserved — this story only locks "incompatible → flagged with explanation, never silently removed".

**Never:**
- No estimation math, Generate button economics, or `estimated_cost` writes (Story 2.3 — `core/cost.estimate()` only).
- No prompt bar, reference slots, or launch/enqueue path (Stories 2.4/2.5); no new port methods on `ProviderPort`.
- No hand-built per-form validation apart from the generic schema-driven validator.
- No real provider keys or key-shaped strings in fixtures (CI grep).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Daily sync runs | cron fires, ≥1 active key per key-requiring provider | `providers.synced_at` bumped; `provider_models` upserted incl. prices; missing models deactivated | none expected |
| OpenRouter sync | no key (public models API) | catalog fetched keyless; image-capable rows stored | network/5xx → classified, logged, previous catalog kept |
| WaveSpeed sync, no active key | zero active WaveSpeed keys | provider skipped, previous catalog kept, logged | none (expected state) |
| WaveSpeed sync, with key | active key resolved by keyId, decrypted in worker | catalog fetched with Bearer key | ProviderError → logged plain, catalog kept, synced_at not bumped |
| Catalog empty/never synced | Créer renders, no active image models | French info line « Catalogue en cours de synchronisation… », no broken chips | first-run bootstrap enqueues an immediate sync |
| Param value invalid for selected model | ratio value not in model's schema | chip flagged invalid: warning border + icon + French line, value kept | validator returns per-parameter French message |
| Model change invalidates params | new model lacks current param value | same invalid flagging; nothing silently reset | validator messages |
| Empty select input | user opens a chip control | native select renders schema options | — |

</intent-contract>

## Code Map

- `src/ports/provider.port.ts` -- READ-ONLY (shape fixed by Story 2.1; `GenerationRequest.providerModelId` "as synced by the catalog (Story 2.2)" — this story makes that real). Do NOT add methods.
- `src/ports/catalog.port.ts` -- NEW. `SyncedModel { providerModelId, label, modality: "image"|"video", priceMicroUsd: MicroUsdInt | null, rawPricing: unknown }`, `ProviderCatalogSnapshot { provider, models, fetchedAt }`, `CatalogStore { replaceProviderCatalog(provider, models): Promise<void>; listActiveModels(modality): Promise<CatalogModelRow[]>; isCatalogStale(): Promise<boolean> }` — plus a `CatalogSource` type for the adapter-side fetch (`fetchCatalog(key: string | null): Promise<ProviderCatalogSnapshot>`).
- `src/core/providers/registry.ts` -- EDIT. Extend the registered value from bare `ProviderPort` to `ProviderModule { port: ProviderPort; fetchCatalog(key); getParameterSchema(providerModelId): ParameterSchema | null }` (Story 2.1's `GenerationRequest` comment points here). Update the two `registerProvider` calls + `getProviderPort` consumers accordingly.
- `src/core/providers/catalog.ts` -- READ. `PROVIDER_IDS = ["openrouter","wavespeed"]`, `ProviderId` — the sync iterates exactly this.
- `src/core/providers/models.ts` -- NEW (core read service): `listActiveImageModels()` over the registered `CatalogStore`; the Créer server component calls this, never the adapter/db.
- `src/core/providers/validate.ts` -- NEW (pure, schema-driven): `validateAgainstSchema(schema, params): { ok: true } | { ok: false; errors: { parameter: string; message: string }[] }` — generic over schema DATA; the authority stays the adapter-exported schema (AD-10). Consumed by the chips client component (imports core) and later by Story 2.5 pre-enqueue validation.
- `src/adapters/wavespeed/catalog.ts` + `src/adapters/wavespeed/parameters.ts` -- NEW (same package). `fetchCatalog`: GET `https://api.wavespeed.ai/api/v3/models` with Bearer (keyless call is verified to 401 — key REQUIRED), envelope-first parse (`code` 200), map model list; price conversion via `microsFromUsd`, `rawPricing` = verbatim pricing payload. `parameters.ts`: `getParameterSchema(providerModelId)` — closed `ParameterSchema` type per model family (P0 image families: ratio enum + output count), unknown id → conservative default image schema. Endpoint/pricing shapes To-verify on first live sync (fixtures pin the assumed shape).
- `src/adapters/openrouter/catalog.ts` + `src/adapters/openrouter/parameters.ts` -- NEW. `fetchCatalog`: GET `https://openrouter.ai/api/v1/models` (public, verified 200 — no Authorization header), filter `architecture.output_modalities` containing `"image"` (466 models today, 11 image-capable), map `pricing` (string decimals) → micros once + raw retained; video-capable: none exist in the API today (verified) — modality from `output_modalities` anyway. `parameters.ts`: conservative image schema (output count + ratio), chat-params from the models API are NOT usable for /images (verified — supported_parameters are chat-oriented).
- `src/adapters/persistence/schema.ts` -- EDIT. NEW tables `providers { providerId text PK, label, syncedAt timestamptz null }` and `provider_models { id text PK (uuidv7), providerId FK→providers, providerModelId, label, modality text, isActive boolean default true, priceMicroUsd bigint mode number null, rawPricing jsonb null, firstSyncedAt, lastSyncedAt, unique(providerId, providerModelId) }`. Snake_case plural, uuidv7-as-text, timestamptz. **Deliberate exception: no `user_id`** — the catalog is provider-global (sync is a system job); amend `drizzle/README.md` with the exception note.
- `src/adapters/persistence/catalog-store.ts` -- NEW: `createDrizzleCatalogStore(): CatalogStore` (drizzle idiom of `key-store.ts`, mock-db-testable); registered in `src/adapters/persistence/register.ts` (already an exception module — no new exception needed).
- `src/core/providers/catalog-registry.ts` -- NEW: `registerCatalogStore(store)` / `getCatalogStore()` on a `__nova_catalogStore__` global, mirroring `src/core/keys/registry.ts`.
- `src/adapters/providers/register.ts` -- NEW side-effect module (web composition root): registers both provider modules via the same module objects the worker uses. Imported by `src/app/layout.tsx`; requires extending the layout exception in `tests/architecture.test.ts` CALLER_EXCEPTIONS + the eslint.config.mjs sandwich (`!@/adapters/providers/register`).
- `src/adapters/queue/pg-boss-queue.ts` -- EDIT. Add `CATALOG_SYNC_QUEUE = "catalog-sync"` (retryLimit 0, short retention), `startKeyJobsWorker` gains a `catalogSync` handler and schedules the cron at worker start: `boss.schedule(CATALOG_SYNC_QUEUE, "7 3 * * *")` (v12 API verified in node_modules — 03:07 UTC daily, decision recorded); expose `enqueueCatalogSync()` on `JobsPort` for the bootstrap trigger.
- `src/worker/handlers.ts` -- EDIT. `createCatalogSyncHandler(deps)`: factory idiom, never throws; per provider: resolve active key (new `KeyStore.findAnyActiveKeyByProvider(provider)`) → null + key-required → skip with log; decrypt via existing vault idiom → `fetchCatalog(key)` → `replaceProviderCatalog`; ProviderError/network → classified log, catalog kept.
- `src/worker/index.ts` -- EDIT. Register provider modules (instead of bare ports), pass `createCatalogSyncHandler`, after start: if `isCatalogStale()` → `enqueueCatalogSync()` (first-run bootstrap; the daily cron alone would leave the catalog empty until 03:07 after a deploy).
- `src/app/(protected)/creer/page.tsx` -- EDIT. Keep the no-active-key empty state (Story 1.5) untouched. With an active key: render the new chips client component fed server-side via core (`listActiveImageModels` + `getParameterSchema` per model as serializable props). Catalog empty/stale → French info line, no broken UI.
- `src/components/parameter-chips.tsx` -- NEW client component. One row of chips per UX-DR9/DESIGN.md: 12 px text, 5/10 padding, radius 8, 1 px `border-interactive`; label secondary + value mono. Controls = native `<select>` per chip (decision: accessible, keyboard path for free, no popover machinery — UX docs leave chip interaction unspecified). Model chip lists synced image models grouped by provider; ratio/duration/output-count options come from the schema passed as props. Model change: params absent from the new schema → chip flagged (warning border + icon + French explanation under the row, e.g. « Paramètre invalide : le ratio 21:9 n'est pas accepté par ce modèle. »), value kept. Local `useState` for selections; no Generate button, no launch (2.3/2.5).
- `tests/architecture.test.ts` -- EDIT (layout exception extension only) + `npm run test:arch` must stay green.
- `tests/key-store.test.ts` -- READ (mock-db chainable-proxy idiom to copy for the catalog-store + `findAnyActiveKeyByProvider` tests).
- `tests/catalog-sync.test.ts` -- NEW: handler matrix (keyless OpenRouter OK, WaveSpeed skip without key, adapter error keeps catalog, success upserts) + staleness bootstrap logic.
- `tests/openrouter-catalog.test.ts` / `tests/wavespeed-catalog.test.ts` -- NEW contract tests: fixture-driven mapping, output_modalities filter, price conversion once, rawPricing retained, Authorization-header presence/absence, unknown-shape tolerance.
- `tests/parameter-chips.test.tsx` -- NEW: chips render from schema data, invalid-combination flagging (French message, value kept), model-change invalidation, native-select options from schema, catalog-empty info line.
- `tests/provider-adapters.test.ts` -- EDIT: extend type-level pins (`satisfies ProviderPort` unchanged) + module-shape pin (`createOpenRouterModule() satisfies ProviderModule`).
- `fixtures/openrouter/models-200.json`, `fixtures/wavespeed/models-200.json` -- NEW synthetic sanitized fixtures (subset shapes); append endpoint mappings to `fixtures/README.md` (binding rules).
- `drizzle.config.ts` / `drizzle/` -- `npm run db:generate` after schema edit (two new tables expected in the migration).

## Tasks & Acceptance

**Execution:**
- `src/ports/catalog.port.ts` -- NEW: pin `SyncedModel`, `ProviderCatalogSnapshot`, `CatalogStore`, `CatalogSource`, `ParameterSchema`/`ParameterField` (closed types: select options or integer range, `default`, French `label`) BEFORE any adapter/impl code. -- Single definition (AD-2 discipline; same file-first practice as Story 2.1).
- `src/core/providers/registry.ts` + `src/core/providers/catalog-registry.ts` -- EDIT + NEW: registry values become `ProviderModule { port, fetchCatalog, getParameterSchema }`; add the CatalogStore registry. -- Core consumes adapters only through registries (AD-1).
- `src/adapters/wavespeed/{catalog,parameters}.ts` + `src/adapters/openrouter/{catalog,parameters}.ts` -- NEW: implement `fetchCatalog` (endpoint/parse/price-once semantics per Code Map) and `getParameterSchema` (P0 image families; conservative defaults for unknown ids). -- Adapter-edge conversion exactly once; schema authority exported from the adapter (AD-10).
- `src/adapters/persistence/schema.ts` + `catalog-store.ts` + `register.ts` -- EDIT/NEW: two catalog tables (no `user_id` — documented exception), drizzle `CatalogStore`, registration. -- Catalog read/write stays behind a port.
- `src/adapters/queue/pg-boss-queue.ts` + `src/ports/jobs.port.ts` -- EDIT: catalog-sync queue + daily cron schedule + `enqueueCatalogSync` port method. -- First pg-boss cron use; scheduling stays in the queue adapter.
- `src/worker/handlers.ts` + `src/worker/index.ts` + `src/core/keys` (KeyStore `findAnyActiveKeyByProvider`) -- EDIT/NEW: sync handler (never throws, keyId-only transit, skip-without-key, keep-on-error) + module registration + stale-catalog bootstrap. -- Worker is the only decrypting process; sync must never wipe a good catalog.
- `src/app/(protected)/creer/page.tsx` + `src/components/parameter-chips.tsx` + `src/core/providers/{models,validate}.ts` -- EDIT/NEW: server-fed chips (UX-DR9 row Model · ratio · duration · output count), native-select controls, schema-driven validation with French per-parameter messages, value-kept model-change flagging, catalog-empty French info line. -- The observable surface of this story.
- `tests/architecture.test.ts` + `eslint.config.mjs` -- EDIT: extend the layout exception to `@/adapters/providers/register` (both files, kept in sync). -- Composition-root pattern, minimal opening.
- `tests/{catalog-sync,openrouter-catalog,wavespeed-catalog,parameter-chips}.test.ts(x)` + `tests/provider-adapters.test.ts` -- NEW/EDIT: the I/O matrix rows + contract/type-level pins. -- Fixture-first contract tests are the house verification.
- `fixtures/{openrouter,wavespeed}/models-200.json` + `fixtures/README.md` -- NEW/EDIT: synthetic fixtures + endpoint mapping lines. -- CI key-grep stays green; mapping is the recorded verification.
- `drizzle/` -- run `npm run db:generate` for the two new tables. -- Migration is the DB deliverable.

**Acceptance Criteria:**
- Given the daily sync cron (03:07 UTC), when the worker runs, then `providers`/`provider_models` are written from each provider's API including price columns consumed later by the estimator, upserting by (provider, providerModelId) and soft-deactivating models absent from the payload.
- Given an OpenRouter sync with no key and a WaveSpeed sync with no active key, when the handler runs, then OpenRouter fetches keylessly while WaveSpeed is skipped with a log and both previous catalogs are preserved.
- Given an adapter/network failure during sync, when the handler catches the classified error, then the previous catalog is untouched, `synced_at` is not bumped, and the handler never throws.
- Given a freshly deployed system with an empty/stale catalog, when the worker boots, then an immediate sync is enqueued (bootstrap) and Créer shows the French « Catalogue en cours de synchronisation… » info line instead of broken chips.
- Given a selected model, when the chips render, then one row shows Model · ratio · duration · output count generated from the adapter's exported parameter schema (native selects), and neither the form nor validation derives from catalog rows (display metadata only).
- Given an invalid parameter combination, when the operator changes a chip, then the invalid chip is flagged live with a French explanation (icon + border + text, never color-only) and the value is kept — never silently removed or reset.
- Given a model change that makes a selection incompatible, when the schema no longer contains the value, then the chip is flagged with an explanation, and the §10 open question (what else a model change resets) remains unprescribed in code as well.
- Given the fixture suite, when `npm run test`, `npm run test:arch`, `npm run lint`, `npm run typecheck` run, then all pass and `npm run db:generate` produces exactly the two new catalog tables (no drift).

## Spec Change Log

## Review Triage Log

### 2026-10-03 — Review pass
- verdicts: 43 findings — high 0, medium 6, low 22, false 15, maybe-false 0
- findings:
  - `[medium]` `[patch]` Empty/malformed sync payload soft-deactivates the whole provider catalog (blind 1; edge 1+2: openrouter/wavespeed 200 with non-array/missing data tolerated into `models: []`) — verified: `replaceProviderCatalog` deactivates everything absent from the payload, and a malformed-but-200 body maps to an empty snapshot; fix: adapters throw `provider_error` on non-array `data`, handler skips `replaceProviderCatalog` on an empty snapshot (log, previous catalog kept).
  - `[medium]` `[patch]` `replaceProviderCatalog` is not transactional (blind 2; edge 3) — provider row (`synced_at` bump) written before the model upsert loop; a mid-loop crash leaves a partial catalog marked fresh, violating the spec's "synced_at bumped ONLY on a successful replace" invariant; fix: wrap provider upsert + model upserts + deactivation in `db.transaction`.
  - `[medium]` `[patch]` A finite-but-huge price string (e.g. `"1e308"`) throws in `microsFromUsd` (`scaled = Infinity` → `microUsd(Infinity)` RangeError), aborting the whole provider sync (edge 11) — verified in `src/core/shared/micro-usd.ts` (non-finite throw only; overflow reaches `microUsd`); fix: wrap per-price conversion in try/catch → `priceMicroUsd: null`.
  - `[low]` `[patch]` Multi-modality `output_modalities: ["image","video"]` collapses to video; image-capable model invisible to the image list (blind 3; edge 10) — fix: image wins when both present; WaveSpeed `modality.includes("video")` sniff tightened to exact match.
  - `[low]` `[patch]` WaveSpeed price conversion ignores `pricing.currency` (blind 5) — non-USD would be converted as USD; fix: currency present and not USD → `priceMicroUsd: null` (raw retained).
  - `[low]` `[patch]` Video rows priced from `pricing.image` (per-image basis) (blind 6) — no video pricing rule exists; fix: video rows carry `priceMicroUsd: null` (rawPricing retained) until Story 2.3 defines the video pricing basis; adjust the pinned test.
  - `[low]` `[patch]` `boss.schedule` without a timezone option — "03:07 UTC" depends on host TZ (blind 7) — verified `ScheduleOptions.tz` exists in pg-boss v12; fix: `{ tz: "UTC" }`.
  - `[low]` `[patch]` Cron + boot-bootstrap syncs can run concurrently and interleave replaces (edge 4) — fix: `singletonKey: "catalog-sync"` on send/schedule options (SendOptions confirmed to support it).
  - `[low]` `[patch]` `listActiveModels` has no ORDER BY — chip order nondeterministic across syncs (blind 8) — fix: `orderBy(providerId, label)`.
  - `[low]` `[patch]` Misleading `role="status"` comment in creer page ("next sync re-renders this surface" — server component, no revalidation) (blind 9) — fix: correct the comment.
  - `[low]` `[patch]` `rawPricing` dropped for scalar pricing payloads (blind 13) — "verbatim retained" broken for a non-object payload; fix: store the raw value as-is.
  - `[low]` `[patch]` Invalid chip not programmatically linked to its message (blind 14) — `aria-invalid` without `aria-describedby`; fix: id the message list + `aria-describedby` on selects.
  - `[low]` `[patch]` `getProviderModule(model.provider)` unguarded in the Créer page (edge 5; vgap other 2) — an unregistered provider row 500s the whole render; fix: skip models whose provider is not registered (defensive filter).
  - `[low]` `[patch]` New `KeyStore.findAnyActiveKeyByProvider` drizzle query never executed by any test (vgap 1, pre-verified; blind 11) — every reference is a mock stub; fix: mock-db case in `tests/key-store.test.ts` pinning provider+active filter, newest-first, full record with vault material.
  - `[low]` `[patch]` Daily cron/queue pins promised but absent (vgap 2; vgap other 1; intent-alignment row 5) — `tests/catalog-sync.test.ts` docstring claims queue-adapter pins the body lacks; no assertion on `boss.schedule`/cron/queue; fix: assertions in the pg-boss-mocked test file + docstring correction.
  - `[low]` `[patch]` Créer stale-with-models branch (`|| isCatalogStale()`) unverified (vgap 3) — the info-line test short-circuits on `length === 0`; fix: render case with one model + stale → info line, no chips.
  - `[low]` `[patch]` `replaceProviderCatalog` write contract asserted only by method-chain shape (vgap 4) — fake-db proxy records names, not arguments; deactivation predicate/upsert values can regress green; fix: capture arguments, assert deactivation set/predicate and upsert payload.
  - `[low]` `[patch]` Interactive chips wiring untested (vgap 5) — model-change keep + `Number(raw)` conversion never executed (SSR-only tests); fix: extract the change handlers (house pattern) and unit-test them.
  - `[low]` `[reject]` Staleness is global, not per-provider (blind 10) — verified capability, but reaching it requires repeated WaveSpeed-only sync failures; fix is a per-provider freshness read (new surface, more than a direct correction); everyday impact unlikely.
  - `[low]` `[reject]` Day-old-but-healthy catalog locks Créer into the info line (blind 15) — requires the always-on worker down for >24 h, in which case generation (2.5) is down anyway; fix is a design change (show last-known data), not a direct correction.
  - `[false]` Duration chip absent at P0 (blind 4; edge 14; intent row 3) — the chip row is generated from the provider parameter schema (the AC's own wording); no video-capable OpenRouter model exists in the API (verified 2026-10-03) and WaveSpeed is image-P0, so no duration options exist to configure; duration materializes when a video schema exists; the video-catalog gap is recorded in `deferred`.
  - `[false]` `getParameterSchema() → null` renders a model with zero chips and no explanation (blind 12; edge 9) — unreachable with the shipped adapters: both always return the conservative non-null schema, pinned by contract tests; the null branch is port tolerance for future adapters.
  - `[false]` Same `providerModelId` under two providers collides in `schemas`/option values (edge 6) — ids are provider-namespaced in practice (`openrouter/…`, `wavespeed-ai/…`); a collision requires identical id strings in both catalogs, never observed.
  - `[false]` `listActiveImageModels`/`isCatalogStale` rejection 500s Créer (edge 7) — matches the established error posture of every server surface (`listKeys` in the same page is equally unguarded); not a deviation introduced by this diff.
  - `[false]` Number field min>max/huge range renders empty/huge selects (edge 8) — schema data is closed, adapter-owned in-repo code (not external input); both shipped schemas are 1..4.
  - `[false]` Kept value whose field id is absent from the new schema silently vanishes (edge 12) — unreachable with shipped schemas (identical field sets pinned); future divergence is adapter-owned and the §10 open question stays preserved.
  - `[false]` "Sync job carries keyId only" doc mismatch (edge 13) — the jobs.port comment accurately describes the stricter reality (payload-less; key resolved inside the handler); no code defect.
  - `[false]` AC3 launch-time flagging → local flagging (intent row 1) — by-design deferral recorded in the spec's Never list (no launch path exists before 2.3/2.5); flagging is live at the render/change surface.
  - `[false]` AC2 pre-enqueue validation consumer missing (intent row 2) — by-design: the validator is exported for Story 2.5's pre-enqueue path; AD-10's second consumer cannot exist before 2.5.
  - `[false]` Warning-border flagging instead of "grayed" (intent row 4) — "grayed" names the reference-slot surface (Story 2.4); this story locks "flagged with explanation, never silently removed" for parameters, with the §10 open question preserved.
  - `[false]` WaveSpeed fixture pins an assumed shape (intent row 6) — a recorded To-verify assumption in the spec `deferred` and fixture README, not an undisclosed defect.
  - `[false]` Story 1.5 surface takeover (intent row 7) — intentional: the no-active-key empty state is preserved untouched; the active-key branch is this story's surface.

## Design Notes

**Why `fetchCatalog` is NOT a ProviderPort method:** Story 2.1 fixed the v1 port shape ("extend, don't re-shape") and AD-2 pins its five lifecycle methods; catalog/pricing fetch is a different concern (a system job, not a per-operator generation call). Adapter-level functions + `ProviderModule` registration keep the port untouched while core still consumes everything through registries.

**Why a registry extension instead of web importing adapters directly:** the boundary bans adapter imports from app/components outside composition-root exceptions. `src/adapters/providers/register.ts` follows the exact Story 1.3 register-module pattern (layout side-effect import, eslint sandwich, one CALLER_EXCEPTIONS entry). The web process registers modules but NEVER calls `fetchCatalog` (no key, no provider call from web).

**ParameterSchema shape (closed, serializable):**

```ts
type ParameterField =
  | { id: "ratio"; label: string; kind: "select"; options: readonly string[]; default: string }
  | { id: "duration"; label: string; kind: "select"; options: readonly string[]; default: string }
  | { id: "output_count"; label: string; kind: "number"; min: number; max: number; default: number };
interface ParameterSchema { readonly fields: readonly ParameterField[] }
```

The generic core validator interprets this data; per-parameter French messages follow the UX register (« Paramètre invalide : le ratio 21:9 n'est pas accepté par ce modèle. »).

**Provider API facts verified live 2026-10-03:** OpenRouter `GET /api/v1/models` — 200 keyless, 466 models, `pricing` string decimals, `architecture.output_modalities` (11 image-capable, 0 video-capable), `supported_parameters`/`default_parameters` are chat-oriented (unusable for /images). WaveSpeed `GET /api/v3/models` — 401 keyless (Bearer required), envelope `{code, message}`. Both fixtures must be built from sanitized shapes matching these observations.

**Sync scheduling decision:** daily cron `7 3 * * *` (03:07 UTC — off midnight, low EU-traffic hour; NFR only says "daily"). pg-boss v12 `schedule(name, cron)` confirmed in node_modules. Catalog freshness check at worker boot compensates deploy-day emptiness.

**Why chips are native selects:** UX docs (DESIGN.md Prompt bar + §4.2) specify the chip row's look but no expand/popover interaction; native `<select>` gives keyboard accessibility, a 2 px accent focus ring, and zero popover/a11y risk while staying visually styled as chips (label secondary + value mono).

## Verification

**Commands:**
- `npm run typecheck` -- expected: passes; provider modules satisfy `ProviderModule`, stores satisfy `CatalogStore`.
- `npm run test` -- expected: all suites pass incl. the four new suites.
- `npm run test:arch` -- expected: passes with the extended layout exception; no other boundary change.
- `npm run lint` -- expected: passes (eslint sandwiches updated; no console.* outside logger).
- `npm run db:generate` -- expected: exactly one migration adding `providers` + `provider_models`.
- `grep -rEni 'sk-[A-Za-z0-9_-]{16,}|ws[A-Za-z0-9_-]{20,}' src tests fixtures` -- expected: no key-shaped strings (CI grep stays green).

**Manual checks:**
- `/creer` with an active key renders the four chips row per UX-DR9 styling; changing a chip to an incompatible value flags it in French without removing it.

## Auto Run Result

Status: done

**Summary:** Delivered Story 2.2 (FR-6): a daily pg-boss cron catalog sync (03:07 UTC, `tz: "UTC"`, `singletonKey`) writing `providers`/`provider_models` (incl. micro-USD prices + verbatim raw pricing) via adapter-level `fetchCatalog` (ProviderPort v1 untouched); the adapter-exported `ParameterSchema` as the single validation authority (AD-10) reached through a `ProviderModule` registry; Créer renders the Model · ratio · output count chips row (native selects, UX-DR9 styling) with schema-driven French validation — invalid/model-changed values flagged with a warning border + ⚠ + explanation, value kept; empty/stale catalog shows the French info line; worker boot enqueues an immediate sync when the catalog is stale.

**Files changed:**
- `src/ports/catalog.port.ts` — NEW: DTOs (`SyncedModel`, `ProviderCatalogSnapshot`, `CatalogStore`, `CatalogSource`, closed `ParameterField`/`ParameterSchema`).
- `src/core/providers/{registry,models,validate,catalog-registry}.ts` — registry grows to `ProviderModule`; catalog read service; generic schema validator; CatalogStore registry.
- `src/adapters/{openrouter,wavespeed}/{catalog,parameters,module}.ts` — NEW: catalog fetches (contract-tested), conservative parameter schemas, module assembly.
- `src/adapters/persistence/{schema,catalog-store,key-store,register}.ts` — two new tables (no `user_id` exception documented in `drizzle/README.md`), transactional Drizzle CatalogStore, `findAnyActiveKeyByProvider`, registration.
- `src/adapters/queue/pg-boss-queue.ts` + `src/ports/{jobs,key-store}.port.ts` — catalog-sync queue, cron schedule, `enqueueCatalogSync` port method.
- `src/worker/handlers.ts`, `src/worker/index.ts`, `src/worker/README.md` — never-throw sync handler (keyless/keyed/skip/keep-on-error), stale bootstrap, module registration.
- `src/app/(protected)/creer/page.tsx`, `src/app/layout.tsx`, `src/components/parameter-chips.tsx` — the chips surface + composition-root registration.
- `drizzle/0003_remarkable_ogun.sql` (+ snapshot/journal) — the two catalog tables.
- `tests/` (8 files touched, 10 new cases) + `fixtures/{openrouter,wavespeed}/models-200.json` + `fixtures/README.md`, `eslint.config.mjs`, `tests/architecture.test.ts` (scoped layout exception).

**Review findings breakdown:** 43 findings — 0 high, 6 medium, 22 low, 15 false. Patches applied: 19 grouped entries (3 medium: empty/malformed-payload wipe refusal, transactional replace, price-conversion overflow tolerance; 16 low: image-wins modality, non-USD currency guard, video rows unpriced, cron tz + singletonKey, deterministic ORDER BY, comment fix, rawPricing scalar retention, aria-describedby, unregistered-provider guard, plus 6 verification-gap test patches: key-store query test, cron/queue pins, stale-with-models case, write-contract argument assertions, extracted change-handler unit tests). Rejected (low, unlikely everyday impact, fix more than a direct correction): global-vs-per-provider staleness, >24 h catalog lockout. False (15): by-design deferrals (launch/pre-enqueue consumers → Stories 2.3/2.5, duration chip → no video catalog rows exist, grayed references → Story 2.4 surface, §10 open question preserved) and unreachable/house-consistent states.

**Follow-up review recommendation:** true — specific unverified risk: the WaveSpeed models/pricing contract and the full live sync path (cron firing, keyed fetch, transactional store on real Postgres) were only exercised through synthetic fixtures and mock dbs; the first live sync must be observed (and the WaveSpeed pricing endpoint shape confirmed) before Story 2.3 relies on catalog prices.

**Verification performed:** `npm run typecheck` passed; `npm run test` passed (317 passed, 4 skipped = pre-existing TEST_DATABASE_URL-gated integration tests); `npm run test:arch` passed (7); `npm run lint` passed; `npm run db:generate` no drift (migration 0003 committed); key-shaped-string grep clean. Matrix audit: all 8 I/O-matrix rows covered by executed, passing tests.

**Residual risks:** see `deferred` — OpenRouter video catalog gap; WaveSpeed pricing endpoint shape (To-verify on first live sync); OpenRouter /images parameter surface (conservative schema, To-verify).
