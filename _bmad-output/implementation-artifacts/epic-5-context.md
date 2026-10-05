# Epic 5 Context: Catalogue vivant — les vrais paramètres de chaque modèle

<!-- Generated from planning artifacts. Regenerate with compile-epic-context if planning docs change. -->

## Goal

Make the operator-facing parameter forms reflect what each model actually accepts, instead of a one-size-fits-all conservative schema. The catalog syncs per-model parameter surfaces from the provider's discovery endpoints (57+ image models, plus OpenRouter video models), stores them, and the Créer page and launch validation consume that surface. This epic also makes OpenRouter video generation work end-to-end — previously blocked by a malformed video submit body — so the operator never has to switch providers for video.

## Stories

- Story 5.1: Sync extended catalog — per-model parameter surfaces
- Story 5.2: Exact parameter forms from the store
- Story 5.3: Video submit fix — `/videos` transport contract
- Story 5.4: OpenRouter video end-to-end in the UI
- Story 5.5: Input references and frame images at schema level

## Requirements & Constraints

- Parameter forms and launch validation must be generated from the per-model parameter surface the provider exposes (image models: exact enums and ranges such as `aspect_ratio`, `resolution`, `n`, `seed`, `input_references`; video models: supported aspect ratios, durations, resolutions, frame images). The surface is persisted per model at sync time and read through the catalog store. A conservative static schema remains the fallback when a model has no stored surface.
- No parameter field from the UI schema may reach the transport under a name or shape the provider does not accept. Transport bodies must match the per-endpoint contract pinned by fixtures.
- Any synchronous submit measured over 10 s gets a dedicated network timeout well above the measured latency, without exceeding the pg-boss job expiry (the existing pattern is a 120 s image-submit budget).
- Video pricing comes from the per-model `pricing_skus.generate` data and must feed the pre-launch cost estimator.
- Image input references (0–14 depending on model) and video frame images (`first_frame`/`last_frame`) are modeled at the schema level whenever the surface exposes them; models without them expose no such slots.
- Catalog sync failure handling is per endpoint: a failing endpoint never disables or empties the other's rows (failure → keep the previous catalog, pinned by test). Public discovery endpoints are fetched without an API key when the provider allows it (the images discovery endpoint is public and keyless).
- The video submit contract (`POST /api/v1/videos`) has never been verified live; it must be verified with curl before implementation and findings recorded, since the `/images` analogy is unproven.

## Technical Decisions

- Hexagonal monolith: UI and worker both call core functions only; the OpenRouter connector implements the single ProviderPort contract, and video generation is served by the OpenRouter connector (WaveSpeed stays image-only at P0).
- The per-model parameter surface is stored as jsonb on `provider_models` rows during sync (upsert per model), and is the single parameter-validation authority consumed by both the form builder and pre-enqueue validation — no second derivation.
- Video submit composes the body as `{...params, model: providerModelId, prompt}` at the transport level, mirroring the already-verified image submit pattern; a dedicated timeout constant follows the image-submit pattern.
- Video polling maps onto the existing closed status vocabulary; video outputs flow through the existing generic by-kind storage path and are served through the existing video player in the grid/overlay.
- Image references are transported as `{type: image_url, image_url: {url}}`.
- Costs stay on the generation row (branded integer micro-USD); the estimator over the synced catalog is the sole writer of `estimated_cost`.
- Pinned byte-identical rendering tests must be updated to pin the new chip renders when surface-driven options change — never deleted.

## UX & Interaction Patterns

- Parameter chips on the Créer page: enums render as selects, ranges as numbers; chip values are shown in mono (ratio, duration, count). The UI must never offer a parameter value the chosen model rejects (e.g. no `n > 1` on single-image models).
- Video models get duration/ratio/resolution chips from the surface, and first_frame/last_frame slots when supported; reference-image slots appear bounded by the model's exact max, with a mono reference counter; no reference slots when the surface has none.
- A model without a stored surface falls back to the current conservative static chips — no UI regression.

## Cross-Story Dependencies

- Story 5.1 is the foundation: 5.2, 5.4, and 5.5 all read the stored surface it introduces.
- Story 5.3 must precede 5.4: the video submit contract must be verified live and fixed before end-to-end video works.
- Pinning-test updates (5.2) share the byte-identical render suite maintained by Epic 7 stories; changes must re-pin, not drop, tests.
- Video output storage reuses the dev Postgres storage path and signed-read route hardened in Epic 8; estimator work depends on `pricing_skus` being synced with the catalog (5.1).
