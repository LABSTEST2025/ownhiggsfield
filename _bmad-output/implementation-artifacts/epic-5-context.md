# Epic 5 Context: Catalogue vivant — les vrais paramètres de chaque modèle

<!-- Compiled from planning artifacts. Edit freely. Regenerate with compile-epic-context if planning docs change. -->

## Goal

Make the operator-facing parameter forms reflect what each model actually accepts, instead of a one-size-fits-all conservative schema. The catalog syncs per-model parameter surfaces from the provider's discovery endpoints (57 image models, plus the 30 OpenRouter video models — the earlier "no video models" conclusion is obsolete), stores them, and the Créer page and launch validation consume that surface. This epic also makes OpenRouter video generation work end-to-end — the submit body was malformed like the image one was — so the operator never has to switch providers for video.

## Stories

- Story 5.1: Sync extended catalog — per-model parameter surfaces
- Story 5.2: Exact parameter forms from the store
- Story 5.3: Video submit fix — `/videos` transport contract
- Story 5.4: OpenRouter video end-to-end in the UI
- Story 5.5: Input references and frame images at schema level

## Requirements & Constraints

- Parameter forms and launch validation must be generated from the per-model parameter surface the provider exposes (image models: exact enums and ranges — `aspect_ratio` up to 18 values, `resolution` 512→4K, `n` max 1/4/6/10 varying per model, `seed`, `input_references` 0–14; video models: supported aspect ratios, durations, resolutions, frame images, `generate_audio`). A single static schema cannot serve all models (e.g. `n > 1` on a single-image model → 400). The surface is persisted per model at sync time and read through the catalog store; the conservative static schema remains the fallback when a model has no stored surface (no regression).
- Sync failure handling is per endpoint: a failing endpoint never disables or empties the other's rows — failure → keep the previous catalog, pinned by test. Public discovery endpoints are fetched without an API key when the provider allows it (images discovery is public/keyless). The sync modality filter must accept video.
- No parameter field from the UI schema may reach the transport under a name or shape the provider does not accept; every submit body must match the per-endpoint contract pinned by fixture.
- Any synchronous submit measured over 10 s gets a dedicated network timeout well above the measured latency, without exceeding the pg-boss job expiry (image submit: 120 s budget under a 40 min expiry).
- Video pricing must feed the pre-launch cost estimator; when a duration is absent or non-numeric the model stays unpriced — never fabricate a price.
- Image input references (model-specific max) and video frame images (`first_frame`/`last_frame`) are modeled at schema level only when the surface exposes them; models without them expose no such slots.

## Technical Decisions

- Hexagonal monolith: UI and worker call core only; the OpenRouter connector implements the single ProviderPort contract, and video generation is served by the OpenRouter connector (WaveSpeed stays image-only at P0).
- The per-model parameter surface is stored as jsonb on `provider_models` rows (upsert per model) and is the single parameter-validation authority consumed by both the form builder and pre-enqueue validation — no second derivation.
- **Video transport contract (verified live 2026-10-05)**: `POST /api/v1/videos` requires `model` (string) and `prompt` (string) at root plus surface params (`aspect_ratio` string, `duration` numeric) — composed body `{model, prompt, duration, aspect_ratio}` → 202 `{id, polling_url, status: "pending"}` (existing fixture still valid). Submit latency ~2.8 s but async; dedicated budget `VIDEO_SUBMIT_TIMEOUT_MS = 120 s`, strictly under the 2400 s pg-boss expiry. `duration` wire types are numeric while the schema stringifies selects → closed-map coercion `"5" → 5` in the adapter at compose time. `DELETE /videos/{id}` right after submit → 404 (ambiguous: already gone or cancel unsupported); the adapter treats both as best-effort no-op.
- **Video pricing — closed matcher over real SKU families** (the planned `pricing_skus.generate` key exists on no model): priority `duration_seconds` > `text_to_video_duration_seconds` > `image_to_video_duration_seconds` > `cents_per_second_output` > `cents_per_video_output_second`; suffixes `_<audio>_<res>` → `_<audio>` → `_<res>` → plain; USD-per-second vs cents-per-second per family; resolution matched case-insensitively from the param; audio variant chosen via the surface's `generate_audio`; duration base is the coerced `params.duration`. Families like `video_tokens*` and `cents_per_megapixel_second*` are never matched. One conversion pass through the existing half-even micro-USD edge.
- **Video output download**: OpenRouter `unsigned_urls` are content-endpoint URLs that require the API key (unlike WaveSpeed's public outputs). A `requiresKeyAuth: true` flag is set by `pollVideo` only; the worker attaches `Authorization: Bearer` exclusively to flagged outputs — WaveSpeed / `data:` paths stay byte-identical, and no key ever goes to a foreign host.
- Video polling maps onto the existing closed status vocabulary; outputs flow through the existing generic by-kind storage path and the existing video player in the grid/overlay.
- Image references travel as `{type: image_url, image_url: {url}}`.
- Costs stay on the generation row (branded integer micro-USD); the estimator over the synced catalog is the sole writer of `estimated_cost`; pricing_skus are strings on the wire — converted before estimating.
- Pinned byte-identical rendering tests must be re-pinned to the new chip renders when surface-driven options change — never deleted.

## UX & Interaction Patterns

- Parameter chips on the Créer page: enums render as selects, ranges as numbers; values in mono (ratio, duration, count). The UI must never offer a value the chosen model rejects.
- Video models get duration/ratio/resolution chips from the surface; frame-image slots appear exactly as the surface's `supported_frame_images`; reference slots appear bounded by the model's exact max, with the mono limit counter (« 1 / 4 références »); no reference slots when the surface has none.
- A model without a stored surface falls back to the current conservative static chips.
- Every chip change recalculates the live cost estimate inside the Generate button (< 500 ms); the estimate for video models comes from the SKU matcher above.

## Cross-Story Dependencies

- Story 5.1 is the foundation: 5.2, 5.4, and 5.5 all read the stored surface it introduces.
- 5.3 precedes 5.4: the verified `/videos` contract and its fixture gate end-to-end video.
- Pinning-test updates (5.2) share the byte-identical render suite maintained by Epic 7; re-pin, never drop.
- Video output download depends on the dev Postgres storage path and signed-read route (Epic 8); the estimator needs `pricing_skus` synced with the catalog (5.1).
- The per-endpoint sync isolation (5.1) must not regress the "échec → garder l'ancien catalogue" contract pinned in Sprint 1.