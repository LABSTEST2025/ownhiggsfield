---
title: 'Story 5.3 — Fix du submit vidéo — contrat transport `/videos`'
type: 'bugfix'
created: '2026-10-05'
status: 'done'
baseline_revision: 'abd3e208a6ab2f8b5a035d85d4e52a627e58719d'
review_loop_iteration: 0
followup_review_recommended: false
context:
  - '_bmad-output/implementation-artifacts/epic-5-context.md'
warnings: ['oversized']
deferred:
  - summary: >-
      The /videos 202 returns a polling_url but pollVideo constructs
      `${API_BASE}/videos/{id}` and ignores it — the constructed-GET-path
      equivalence was never verified live; if the provider's polling URL
      diverges, video polls would 404 and jobs would fail closed.
    evidence: |-
      Verified live 2026-10-05: the submit 202 body carries polling_url;
      the check never GET'd the constructed path to compare. The poll path is
      pre-existing (unchanged since Story 2.1) and this story's boundaries
      exclude poll changes.
    location: >-
      src/adapters/openrouter/adapter.ts (pollVideo / the 202 polling_url)
    severity: medium (unverified)
---

<intent-contract>

## Intent

**Problem:** `submitVideo` (src/adapters/openrouter/adapter.ts) sends `JSON.stringify(request.params)` alone — the `POST /api/v1/videos` transport contract requires `model` + `prompt` at root (the exact failure class verified live on `/images` 2026-10-04: Zod `path: ["model"], received undefined`). The `/videos` submit contract itself has never been verified live; additionally, video surface params (notably `duration`) reach the schema seam as STRINGS while the recorded wire type is numeric (`supported_durations: [5, 8]`).

**Approach:** Verify the live `/videos` contract FIRST (curl with the operator key, 30 min budget, before any code change) and consign findings in `sprint2-debug-learnings.md` + update the submit fixture; then fix the compose by mirroring the verified `submitImage` pattern — body composed `{...params, model: providerModelId, prompt}` at the transport seam, numeric-typed surface params coerced back to numbers at the same seam, and a dedicated `VIDEO_SUBMIT_TIMEOUT_MS` (pattern `IMAGE_SUBMIT_TIMEOUT_MS`) sized from the measured latency, strictly under the pg-boss job expiry.

## Boundaries & Constraints

**Always:**
- Live verification precedes implementation: one curl campaign against `POST https://openrouter.ai/api/v1/videos` (operator key, 30 min max), findings (required fields, 202 response shape, measured latency) recorded in `_bmad-output/planning-artifacts/docs/sprint2-debug-learnings.md` under the verified-contracts section.
- The key for the curl is recovered through the existing local unwrap path only (dev DB `api_keys` row + `unwrapKey` over `NOVA_MASTER_KEY`) — dev-tool usage, nothing key-shaped is ever committed (CI: grep key-shaped).
- Any created test video job is cancelled immediately after the check (`DELETE /api/v1/videos/{id}`, best-effort) — the check must not leave paid work running.
- Body composition happens at the transport seam exactly like `submitImage`: `{ ...request.params, model: request.providerModelId, prompt: request.prompt }` — spread first, `model`/`prompt` last (a params key must never clobber them).
- Numeric-typed surface params are coerced back to numbers at the compose seam over a CLOSED map (documented, `duration` first), because the schema seam stringifies select values (5.2 `deferred`, verified). Non-numeric-typed params pass through verbatim.
- A dedicated `VIDEO_SUBMIT_TIMEOUT_MS` constant is added next to `IMAGE_SUBMIT_TIMEOUT_MS`, applied to the video submit call only, sized ≥ the measured live latency with margin and strictly under the generation job's 40 min pg-boss expiry (`expireInSeconds: 2400`).

**Never:**
- No video UI, no estimator, no poll/status vocabulary, no `ProviderPort` shape change (GenerationRequest already carries `prompt` + `providerModelId`), no catalog-sync change, no wave in Story 5.4.
- No change to the schema seam (`parameters.ts` keeps stringifying select values — coercion is transport-side, single-sourced at the compose).
- No new env var, no migration, no proxy layer between the curl and the provider.
- No raw key or raw response body propagated into fixtures/docs (sanitized shapes only, per the fixtures README convention).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Current bug: params-only submit | body `{aspect_ratio: "16:9"}` (no model) | provider Zod `model undefined` (the image-failure class) | body composed `{...params, model, prompt}` at the seam |
| Stringified numeric surface param | `params.duration: "5"` (schema seam stringified) | wire receives `duration: 5` (number) | closed coercion map at compose (unknown keys verbatim) |
| Slow synchronous-ish submit | measured latency > 10 s | default 10 s budget would classify a healthy submit as `timeout` | `VIDEO_SUBMIT_TIMEOUT_MS` applied to the submit fetch |
| Params key named `model`/`prompt` | hostile/mis-recorded params | transport values win | spread order: params first, model/prompt last |
| Submit returns non-202/4xx Zod | wrong field name or shape | classified via existing `assertOpenRouterOk` idiom (unchanged) | provider_error/key_invalid per existing classification |
| 202 without `id` | malformed success envelope | existing no-id → provider_error guard | unchanged |

</intent-contract>

## Code Map

- `src/adapters/openrouter/adapter.ts` -- EDIT (the fix). `submitVideo` (~line 317): currently `body: JSON.stringify(request.params)` with the default 10 s timeout. Compose like `submitImage` (~line 258: the verified pattern + its live-verification comment), add `VIDEO_SUBMIT_TIMEOUT_MS` next to `IMAGE_SUBMIT_TIMEOUT_MS` (~line 110) and pass it as the `openRouterFetch` third arg. Response parse (`id` guard, 202) stays as-is unless the live check contradicts the fixture.
- `src/adapters/openrouter/parameters.ts` -- READ-ONLY evidence: `videoSurfaceFields` stringifies `supported_durations` (5 → "5") at the schema seam; `stringOptions` passes values through unnormalized. No change here (5.2 `deferred` assigns coercion to this story's transport compose).
- `src/ports/provider.port.ts` -- READ-ONLY: `GenerationRequest` already carries `kind`, `providerModelId`, `prompt`, `params` — no port change.
- `src/core/vault/index.ts` (+ `unwrapKey`) -- REUSE for the curl: unwrap the stored openrouter key from the dev DB (`DATABASE_URL`, `api_keys` ciphertext + `wrapped_data_key`, `NOVA_MASTER_KEY` from `.env.local`). One-off dev script, not committed.
- `fixtures/openrouter/videos-submit-202.json` -- UPDATE if the live 202 shape differs from `{id, status, polling_url}`; sanitized fields only.
- `tests/openrouter-generation.test.ts` -- EDIT: the video submit test (~line 236) pins method/url only; add the body-composition pin (mirror the image pin at line 86: `JSON.stringify({...params, model, prompt})`), the duration coercion pin ("5" → 5 on the wire), and the submit timeout pin. Existing fixtures via `stubFetch` need no infra change.
- `_bmad-output/planning-artifacts/docs/sprint2-debug-learnings.md` -- EDIT: append the verified `/videos` contract under "Contrats API OpenRouter vérifiés en live" (same format as the `/images` entry), and remove/annotate the ⚠️ paragraph saying the submit contract was never verified.
- `_bmad-output/implementation-artifacts/epic-5-context.md` -- READ-ONLY: "Video submit composes the body as `{...params, model: providerModelId, prompt}`" is the epic-level technical decision this story implements.

## Tasks & Acceptance

**Execution:**
- Live check (curl, ≤30 min, BEFORE code) -- verify `POST /api/v1/videos`: unwrap the operator key via the local vault path, submit one composed-body video request on a real video model (e.g. Veo 3.1), capture required fields, 202 shape, measured latency; `DELETE /videos/{id}` right after -- findings are implementation constraints (S2FR-1/S2FR-2 inputs), never guessed.
- `_bmad-output/planning-artifacts/docs/sprint2-debug-learnings.md` -- RECORD the verified contract (required fields, 202 shape, latency, timeout budget chosen) -- the story's first AC deliverable.
- `fixtures/openrouter/videos-submit-202.json` -- UPDATE to match the live 202 shape (if it differs) -- the fixture is the pinned contract.
- `src/adapters/openrouter/adapter.ts` -- IMPLEMENT: compose `{...params, model, prompt}`, coerce the closed numeric-typed map at compose, add + apply `VIDEO_SUBMIT_TIMEOUT_MS` -- the observable fix (FR: video submits conform to the `/videos` contract).
- `tests/openrouter-generation.test.ts` -- PIN the composed body, the duration coercion, and the timeout (fixture-driven, mirrors the image-submit pins) -- house verification.

**Acceptance Criteria:**
- Given the real `POST /api/v1/videos` contract, when the live check is done (curl with the operator key, ≤30 min, before implementation), then required fields, 202 shape, and latency are consigned in `sprint2-debug-learnings.md` and the submit fixture matches the live shape.
- Given a video launch, when the worker submits, then the transport body is composed `{...params, model: providerModelId, prompt}` (pattern `submitImage`) — no UI-schema field reaches transport under an unaccepted name (S2FR-1), pinned by test.
- Given a numeric-typed surface param (`duration: "5"` stringified at the schema seam), when the body is composed, then the wire value is the number `5` (closed coercion map, pinned by test).
- Given the measured submit latency exceeds 10 s, when the video submit runs, then the dedicated `VIDEO_SUBMIT_TIMEOUT_MS` (pattern `IMAGE_SUBMIT_TIMEOUT_MS`) is applied and stays strictly under the pg-boss job expiry (S2FR-2).

## Design Notes

- **Why a closed coercion map instead of re-deriving types from the surface:** the transport compose is surface-blind (adapter `submit` receives only `GenerationRequest`); re-reading the stored surface per submit would add a store dependency to the hot path. The recorded wire shape (fixture `videos-models-200.json`: `supported_durations: [5, 8]` numbers) makes `duration` the only known numeric-typed video param; the map is the deterministic pin, extended only when the live contract shows another numeric field.
- **Timeout sizing:** mirror the image reasoning — the dedicated budget must exceed the measured submit latency with margin but stay far under `expireInSeconds: 2400` (40 min). Expect ~120 s unless the live measurement says otherwise; the chosen value is justified in the learnings entry.
- **Golden compose:**
  ```ts
  // closed numeric-typed wire map (live-contract-arbitrated)
  body: JSON.stringify({
    ...coerceNumericParams(request.params, /* duration */),
    model: request.providerModelId,
    prompt: request.prompt,
  })
  ```

## Verification

**Commands:**
- `npx vitest run tests/openrouter-generation.test.ts` -- expected: green, including the new composed-body/coercion/timeout pins.
- `npx vitest run` -- expected: full suite green (no pin deleted).
- `npm run test:arch` -- expected: green (no new boundary crossing).
- `npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p tsconfig.worker.json` -- expected: no type errors.
- `grep -rInE "sk-or-[a-zA-Z0-9]{8,}" src fixtures tests` (or the CI key-shape grep) -- expected: no match (the live-check key never lands in the repo).

## Auto Run Result

Status: done

### Summary

Story 5.3 implemented: the video submit now conforms to the live-verified `POST /api/v1/videos` transport contract. The live check ran FIRST (operator key unwrapped via the existing vault path, composed-body POST on google/veo-3.1-fast → 202 in ~2.8 s, shape `{id, polling_url, status: "pending"}` identical to the existing fixture, DELETE best-effort) and its findings are consigned in `sprint2-debug-learnings.md` (required fields: `model` + `prompt` at root, wire-typed numeric durations, chosen 120 s budget, the DELETE-404 ambiguity). `submitVideo` composes `{...coerceNumericParams(params), model: providerModelId, prompt}` at the transport seam (spread first, model/prompt last), coerces the closed numeric-typed map (`duration` — stringified at the schema seam per Story 5.2's deferred) with an integer-positive guard, and applies a dedicated `VIDEO_SUBMIT_TIMEOUT_MS = 120_000` (pattern `IMAGE_SUBMIT_TIMEOUT_MS`, strictly under the pg-boss 2400 s job expiry). The submit fixture needed no change (live shape matched); no schema-seam, port, poll, or sync change.

### Files changed

- `src/adapters/openrouter/adapter.ts` — submitVideo compose + closed numeric coercion map (`duration`, integer-positive guard) + `VIDEO_SUBMIT_TIMEOUT_MS` applied to the submit call only; comment attributing fixture pin vs live measurement correctly.
- `tests/openrouter-generation.test.ts` — composed-body pin (with duration "5" → wire 5), hostile model/prompt-params pin (transport values win), verbatim-passthrough + poll-budget-10s pin, no-id guard pin.
- `_bmad-output/planning-artifacts/docs/sprint2-debug-learnings.md` — verified `POST /api/v1/videos` contract entry (required fields, 202 shape, latency, budget, DELETE-404 ambiguity noted); the ⚠️ never-verified paragraph replaced by the re-verified `/videos/models` state (30 models).
- `_bmad-output/planning-artifacts/stories/5.3-unresolved.md` — deleted (stale artifact of the misrouted folder+id dispatch this run corrected).
- `fixtures/openrouter/videos-submit-202.json` — unchanged (live 202 shape identical to the pinned fixture).

### Review findings breakdown

- Review pass (2026-10-05): 15 findings — 0 high, 1 medium, 14 low, 2 false, 0 maybe-false (intent-alignment: descriptive OK).
- Patches applied (4 groups, all low): adapter comment fixture/live attribution reworded; test now exercises `adapter.poll` and pins the 10 s default poll budget (title corrected); `coerceNumericParams` hardened to integer-positive coercion (`Number("") === 0` class can no longer reach the wire); learnings DELETE-404 line records the ambiguity instead of the overstated "no paid work running" conclusion.
- Deferred (1, medium unverified): the 202 `polling_url` vs the constructed `GET /videos/{id}` equivalence never verified live — pre-existing poll path (unchanged since 2.1), out of this story's boundaries; settles with one live GET or the Story 5.4 end-to-end test.
- Rejected (2 false, 3 low): synthetic videos-models fixture "staleness" (declared synthetic, not the live anchor); S2FR-1 for non-coerced fields (closed surface-derived ids + validator close the set by construction); golden-snippet arity (fix would edit the spec); duration/aspect_ratio optionality omission (needs a second live campaign; the consigned required fields satisfy the AC); single-model timeout extrapolation (the budget mirrors the verified image pattern, it is not measurement-derived).
- Follow-up review recommendation: false (0 patched high, 0 patched medium; the one medium finding is deferred with a settling path).

### Verification performed

- `npx vitest run tests/openrouter-generation.test.ts` — 31/31 green (composed body, coercion, hostile params, poll budget, no-id guard, unchanged poll vocabulary).
- `npx vitest run` (full suite, post-patch) — 897 passed, 10 skipped, 0 failed; `npm run test:arch` — 7/7 green.
- `npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p tsconfig.worker.json` — no type errors.
- Key-shape grep over `src fixtures tests` — no match.
- Matrix test audit: all 6 I/O-matrix rows covered by ran-and-passed tests (params-only bug → composed body pin; duration "5" → 5 pin; slow submit → 120 s pin; hostile model/prompt → spread-order pin; non-202 classification → shared idiom tests; 202 without id → no-id guard pin).

### Residual risks

- The deferred polling_url-vs-constructed-path equivalence (medium, unverified) — surfaces as 404'd polls only if the provider diverges; Story 5.4's end-to-end video test will exercise the real path.
- The 120 s submit budget is sized from one live measurement on the fastest model (pattern-consistent, huge margin over 2.8 s); a pathological slow provider queue could still classify a submit as timeout — the pattern's accepted risk.
- The live check left one billable ambiguity: the DELETE 404 does not prove the check job never completed/billed; the key balance read (limit_remaining) settles it on the next balance check.

## Review Triage Log

### 2026-10-05 — Review pass
- verdicts: 15 findings — high 0, medium 1, low 14, false 2, maybe-false 0 (blind-hunter 10, edge-case-hunter 2, verification-gap 3 [no gaps; 3 other findings], intent-alignment 0 [descriptive OK, merge verdict "OK with notes"])
- findings:
  - `[low]` `[patch]` Blind-hunter: adapter comment misattributes the live-measured `supported_durations: [4, 6, 8]` to `videos-models-200.json` — verified: the fixture pins `[5, 8]` (line 16), the `[4, 6, 8]` values are the live Veo 3.1 Fast measurement — FIXED: comment reworded to attribute the fixture pin and the live measurement separately.
  - `[false]` Blind-hunter: the videos-models fixture is now known-wrong (resolutions `[720p, 1080p]` vs live `[720p, 1080p, 4K]`) and left untouched — refuted: the model fixture is a declared SYNTHETIC fixture (fixtures README) pinned by catalog tests, not the live-contract anchor; the live truth is consigned in the learnings doc; reconciling one model's values into a synthetic fixture would falsify the other entries and churn Story 5.1's pins (out of this story's surface). The motivating confusion is resolved by the comment-reword patch above.
  - `[low]` `[patch]` Blind-hunter (also edge-case-hunter, verification-gap): test title claims "video poll keeps the default 10 s budget" but never exercises `poll` — verified: no poll call in the test — FIXED: the test now also exercises `adapter.poll` and asserts `AbortSignal.timeout(10_000)` for the poll budget.
  - `[low]` `[patch]` Blind-hunter (also edge-case-hunter): `coerceNumericParams` accepts `Number()` semantics wholesale — `Number("") === 0`, whitespace-padded values silently trimmed/coerced — verified: `Number.isFinite` guards only Infinity/NaN, so `""` would reach the wire as `duration: 0` — FIXED: coercion now requires `Number.isInteger(numeric) && numeric > 0` (wire values are positive integers; anything else stays verbatim and fails visibly at the provider).
  - `[low]` `[patch]` Blind-hunter (also verification-gap): the learnings entry concludes "the check leaves no paid work running" from the `DELETE → 404`, but 404 is ambiguous (already gone vs cancel unsupported, per the adapter's own cancel contract) — verified: the doc's conclusion overstates the evidence — FIXED: the learnings line now records the ambiguity explicitly (money truth rides the key balance, not the 404).
  - `[medium]` `[defer]` Blind-hunter: the 202 returns `polling_url` but `pollVideo` constructs `${API_BASE}/videos/{id}` and ignores it; the constructed-GET-path equivalence was never verified live — verified as a real open question, but the poll path is pre-existing (unchanged since 2.1) and this story's spec excludes poll changes; what would settle it: one live GET on the constructed path, or the Story 5.4 end-to-end video test.
  - `[false]` Blind-hunter: S2FR-1 unverified for non-coerced fields because `allowed_passthrough_parameters` was never compared — refuted: the params reaching the transport are the surface-driven schema's closed ids (`aspect_ratio`/`duration`/`resolution`), whose names are read verbatim from the provider's own synced surface; the closed validator (validate.ts) emits nothing outside them, so no UI-schema field can travel under an unaccepted name by construction.
  - `[low]` `[reject]` Blind-hunter: the Design Notes golden-compose snippet shows a second `coerceNumericParams` argument the implementation doesn't take — verified, but the fix is a spec edit (the `/* duration */` is an annotation in an illustrative snippet); findings whose fix edits this build's spec are rejected.
  - `[low]` `[reject]` Blind-hunter: the learnings entry never states whether `duration`/`aspect_ratio` are required or optional on `/videos` — verified as an omission, but settling it requires another live curl campaign (more than a direct correction); the consigned required fields (model + prompt, the Zod failure class) are what the AC demanded, and the type-driven coercion design does not depend on the missing fact.
  - `[low]` `[reject]` Blind-hunter: the 120 s budget is extrapolated from a single 2.8 s measurement on the fastest of 30 models — refuted as a defect: the budget does not derive from the measurement; it mirrors the established `IMAGE_SUBMIT_TIMEOUT_MS` pattern at the same value (spec Design Notes), with the measurement only confirming the latency class; sizing from a per-model campaign would require paid live spend for a rare-outlier guard.
  - `[low]` `[patch]` Edge-case-hunter: `params.duration` empty/whitespace string → `duration: 0` on the wire — verified — FIXED: same integer-bounds guard as above (grouped, same root cause).
  - `[low]` `[patch]` Edge-case-hunter: poll-budget claim in the test title untested — verified — FIXED: same poll-budget pin as above (grouped, same root cause).
  - `[low]` `[patch]` Verification-gap (other): fixture misattribution in the adapter comment (same as the blind-hunter finding) — verified — FIXED: same comment reword (grouped).
  - `[low]` `[patch]` Verification-gap (other): test title overstates the poll budget (same as the blind-hunter finding) — verified — FIXED: same poll-budget pin (grouped).
  - `[low]` `[patch]` Verification-gap (other): `DELETE → 404` does not establish "no paid work running" (same as the blind-hunter finding) — verified — FIXED: same learnings reword (grouped).
