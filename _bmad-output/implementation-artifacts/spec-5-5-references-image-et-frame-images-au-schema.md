---
title: 'Story 5.5 — Références image et frame images au schéma'
type: 'feature'
created: '2026-10-05'
status: 'done'
baseline_revision: '1e9f5d8cb29e92810c856036813379e4b11aad9d'
route: 'dispatch'
review_loop_iteration: 0
warnings: ['oversized']
followup_review_recommended: false
deferred: []
context:
  - '_bmad-output/implementation-artifacts/epic-5-context.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Every model gets the same four typed reference slots (Départ·Fin·Personnage·Style, max 4, Story 2.4) and references never reach the provider (`GenerationRequest` carries no references) — image-to-image and frame-seeded video animation are impossible even on models whose synced surface exposes `input_references` (0–14) or `supported_frame_images` (`first_frame`/`last_frame`).

**Approach:** Make the stored surface the single slot authority: the schema emits a reference-capacity field and frame-slot fields; the Prompt bar becomes model-driven (slots bounded by the surface's exact max / exact frame values); launch validation enforces the model's slot set; the worker inlines stored reference bytes into the OpenRouter transport as `{type:"image_url", image_url:{url}}` — under `input_references` for images, under the frame keys for video.

## Boundaries & Constraints

**Always:**
- Schema stays the single authority (AD-10): the new fields are emitted by `schemaFromOpenRouterSurface` from the verbatim surface, in the pinned canonical order (images: `aspect_ratio → resolution → n → input_references`; videos: `aspect_ratio → duration → resolution` then frame slots in surface order). `CONSERVATIVE_IMAGE_SCHEMA` stays verbatim — fallback models expose NO reference/frame slots (AC 3).
- Slot count is bounded by the surface's exact `input_references` maximum; frame slots are exactly the surface's `supported_frame_images` values (no slot the surface does not list).
- Reference/frame bytes ride the worker: row reference keys → `storage.get` → neutral `GenerationRequest.references` (`slot`, `contentType`, bytes). The OpenRouter adapter composes the wire objects as `data:` URLs from the stored bytes — the adapter never touches storage; the jobs payload stays ids-only.

**Locked decisions (human-approved 2026-10-05, via the orchestrator):**
- URL value = `data:` URL composed from the stored bytes (self-contained, mirrors the existing `data:` output idiom; verified by a non-billable live probe before implementation).
- Frame-image wire shape = top-level `first_frame`/`last_frame` keys, each carrying `{type:"image_url", image_url:{url}}` (mirrors the documented `input_references` shape; verified by the same live probe).
- Slot visibility above 4 = exactly the 4 typed slots with the mono counter at the surface's true max (« N / {max} ») — no invented generic slots.
- Non-billable live verification probes (5.3 precedent) confirm the wire shapes before implementation; findings consigned in `sprint2-debug-learnings.md`.
- Existing French rejection messages kept; any new rejection is French. Pinning tests are UPDATED, never deleted (NFR-4).

**Never:**
- No estimator change (references/frame ids are not priced; reconciliation rides Story 2.7), no catalog-sync change, no storage or jobs-payload contract change, no signed-URL minting toward the provider (AD-9), no numeric-stringification change at the schema seam.
- No WaveSpeed change (its surfaces expose neither key → behavior byte-identical).
- No invented generic slots beyond the four typed ones, and no reference/frame slots on models whose surface lacks the capacity — including surface-less fallback models, even though today every model shows 4 slots (this AC-3 behavior change is pinned, not smuggled in).
- No raw key or unsanitized live payload committed (key-shape grep stays clean).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Image model, refs allowed | surface `input_references: {minimum:0, maximum:14}` | schema emits capacity field (max 14); 4 typed slots all visible, counter « N / 14 »; launch sends `input_references: [{type:"image_url", image_url:{url}}, …]` in slot order (attached refs only) | N/A |
| Image model, small max | surface `input_references` max 2 | only Départ·Fin slots; 3rd reference → French count rejection naming the model max | nothing enqueued |
| No refs in surface | no `input_references` key, or max 0, or surface-less model | NO reference slots (today: 4) — pinned behavior change | attaching impossible in UI |
| Video frames, both | surface `supported_frame_images: ["first_frame","last_frame"]` | Départ·Fin slots in surface order; transport composes `first_frame`/`last_frame` keys with the image_url object | N/A |
| Video frames, partial | surface `supported_frame_images: ["first_frame"]` | only Départ slot; attaching Fin → French rejection | nothing enqueued |
| Video without frames | no `supported_frame_images` | no image slots at all | N/A |
| Oversized reference | > 10 MB upload | existing size rejection (unchanged) | French message |
| Vary/relaunch across models | carried references onto a model lacking the needed slot/max | French rejection | nothing enqueued |
| Provider rejects reference body | live probe refutes the composed shape | existing failed-row classification + French provider message; learnings doc updated | reconcile, retry |

</frozen-after-approval>

## Code Map

- `src/adapters/openrouter/parameters.ts` -- EDIT: emit the `input_references` capacity field after `n` (image branch) and the frame-slots field from `supported_frame_images` (video branch); the `minimum < 1` skip guard must not drop a max-bearing capacity entry; header comment (lines 21–25 naming the skipped keys) updated.
- `src/ports/catalog.port.ts` -- EDIT: extend the closed `ParameterField` union with the two new kinds (reference capacity / frame slots); comment at ~line 141 updated.
- `src/core/providers/validate.ts` -- EDIT: new kinds validate as non-scalar capacity (no user param required); `validateLaunchInput` unknown-param logic (generation.ts:485) is kind-agnostic — untouched.
- `src/core/references/slots.ts` -- EDIT (pure): per-model slot derivation (capacity → typed-slot subset; frame values → Départ/Fin subset); `REFERENCE_SLOTS`/`MAX_REFERENCES` stay the default-free vocabulary.
- `src/components/prompt-bar.tsx` + `src/components/parameter-chips.tsx` -- EDIT: slot set/counter become model-driven (chips already owns references state and renders the bar; launch builder lines 287–324 passes references through unchanged).
- `src/core/jobs/generation.ts` -- EDIT: `validateLaunchReferences` (~line 452) takes the model's slot set/max; relaunch/vary re-validate (launch path 756–780 already resolves the row schema); reuse/duplicate/size/type checks kept.
- `src/ports/provider.port.ts` -- EDIT (additive): `GenerationRequest.references?: ReadonlyArray<{slot, contentType, bytes}>`.
- `src/worker/handlers.ts` -- EDIT: generation handler resolves row reference keys via the injected storage port into `request.references` before `submit`.
- `src/adapters/openrouter/adapter.ts` -- EDIT: `submitImage`/`submitVideo` compose `input_references` / frame keys from request references (bytes → data URL); no reference in params.
- Tests -- UPDATE: `tests/openrouter-parameters.test.ts` (skip-pins at 118–126/177/210 become emit-pins; order pins), `tests/reference-slots.test.ts`, `tests/prompt-bar.test.tsx` (pinned markup), `tests/generation-core.test.ts` (validation matrix), `tests/parameter-chips*.test.tsx`, `tests/creer-page.test.tsx` (video fixture ~358 now yields frame slots), `tests/openrouter-generation.test.ts` + worker test (wire bodies pinned on stubbed fetch).

## Tasks & Acceptance

**Execution:**
- [x] `src/ports/catalog.port.ts` + `src/adapters/openrouter/parameters.ts` -- emit capacity + frame-slot fields from the surface -- the schema becomes the slot authority.
- [x] `src/core/references/slots.ts` + `src/components/prompt-bar.tsx` + `src/components/parameter-chips.tsx` -- model-driven slots and counter -- AC 1/2/3 rendering.
- [x] `src/core/providers/validate.ts` + `src/core/jobs/generation.ts` -- per-model slot/max validation, relaunch/vary re-validation -- the model never receives what it rejects.
- [x] `src/ports/provider.port.ts` + `src/worker/handlers.ts` + `src/adapters/openrouter/adapter.ts` -- neutral reference carriage and wire composition -- references actually reach OpenRouter.
- [x] Live probes + `_bmad-output/planning-artifacts/docs/sprint2-debug-learnings.md` -- record the verified `input_references`/frame wire contract -- 5.3 precedent.
- [x] Tests listed in the Code Map -- pin the matrix rows -- update, never delete.

**Acceptance Criteria:**
- Given a model whose surface exposes `input_references` (max > 0), when the Créer page renders the slots, then the typed reference slots appear bounded by the exact surface max with a mono « N / {max} » counter, and a launch sends the attached references as `input_references: [{type:"image_url", image_url:{url}}, …]` (slot order).
- Given a video model with `supported_frame_images`, when the slots render, then exactly those frame slots appear (surface values/order) and the transport composes the frame keys with the image_url object.
- Given a model without references in its surface (or surface-less), when the slots render, then no reference/frame slot appears — pinned as a deliberate change from today's always-4-slot bar.
- Given references carried onto a model lacking the slot/max, when a launch/vary runs, then the launch is refused in French and nothing is enqueued; all pins green, none deleted.

## Review Triage Log

### 2026-10-05 — Review pass
- verdicts: 26 findings — high 0, medium 2, low 9, false 15, maybe-false 0 (blind-hunter 14, edge-case-hunter 9, verification-gap 3)
- findings:
  - `[medium]` `[patch]` Verification-gap G1 (grouped with blind-hunter 2 and edge-case-hunter claim 2 — same root cause): the new worker reference seam (`resolveGenerationReferences`, resolve-before-submit, storage-miss → failed row) has ZERO test pin — `tests/worker-generations.test.ts` only runs empty-reference rows, adapter tests bypass the worker; a silent carriage drop would bill prompt-only generations with the suite green. VERIFIED (grep + suite read). FIX: two worker tests (carriage + storage-miss failure).
  - `[medium]` `[patch]` Edge-case-hunter E1: the chips render loop (`parameter-chips.tsx` `fields.map`) has no `isUserParamField` filter — `reference_capacity`/`frame_slots` descriptors render as EMPTY selects (« Références »/« Images de cadrage ») on every surface-capable video model page. VERIFIED in source (`const fields = schema?.fields ?? []`; only `chipOptions` filters). FIX: filter the render loop.
  - `[low]` `[patch]` Blind-hunter 1: the video frame comments/tests claim "live-verified 2026-10-05" while the same diff's learnings doc records `/videos` accepted malformed frame keys with 202 and IGNORED them ($0.96 billed) — the comment overreaches the evidence. VERIFIED (learnings vs adapter comment). FIX: reword to "202-accepted; provider consumption unproven".
  - `[low]` `[patch]` Blind-hunter 8: the `prompt-bar.tsx` slot comment still says "pinned order Départ → Fin → … — the DOM/tab order" while `modelSlotSet` emits video frame slots in SURFACE order (test pins Fin-before-Départ). VERIFIED. FIX: comment.
  - `[low]` `[patch]` Blind-hunter 10: `submitImage` calls `imageReferenceWire` twice (length guard + value) — every reference base64-encoded twice per submit. VERIFIED in diff. FIX: compute once.
  - `[low]` `[patch]` Edge-case-hunter 9 / verification-gap G3: `MAX_REFERENCE_BAR_BOUND` exported "kept for the mounted-bar default and tests" but referenced NOWHERE (repo-wide grep) — newly dead export contradicting its comment. FIX: delete.
  - `[low]` `[patch]` Verification-gap G2: the bar's max-0 count-rejection branch (`countRejectionText(0)` → « Ce modèle n'accepte pas de référence. ») is never observed by any test — the mount count test runs at max 4 only. FIX: one mount test pasting on a capacity-less model.
  - `[low]` `[patch]` Edge-case-hunter 5: a ZERO-BYTE upload passes the byte cap (`byteLength > REFERENCE_MAX_BYTES` only) and — new in this story — is sent to the provider as an empty `data:` URL (post-launch provider rejection). Previously the bytes were never sent, so the visible consequence is new. FIX: reject 0-byte uploads with the existing size copy + pin.
  - `[low]` `[patch]` Blind-hunter 11: no wire pin for references TOGETHER WITH non-empty params on /images (the new test uses `params: {}`), leaving the spread/`input_references` interaction unpinned. FIX: one exact-body pin.
  - `[false]` Blind-hunter 3 (transient storage failure permanently fails the row, no retry): refuted — the policy IS spec'd (spec Code Map: "a missing/unreadable object throws — the caller fails the row"), the failure is visible in French, and the existing ProviderError path uses the identical failed-then-continue idiom; retry classification would be a new mechanism the spec did not settle.
  - `[false]` Blind-hunter 4 (byte cap not re-enforced on the carried path): refuted — uploads are size-checked at launch (generation.ts:524) and reuse claims re-checked at resolution time (generation.ts:902 `claimed.bytes > REFERENCE_MAX_BYTES`), so a carried reference was size-validated at record time; the comment is accurate.
  - `[false]` Blind-hunter 5 (early `continue` bypasses required bookkeeping): refuted — the existing in-loop ProviderError failure path uses the same `transition(failed) → continue` idiom (handlers.ts), and job ack happens at the framework level after the handler; nothing in the skipped tail is unique to the success path.
  - `[low]` `[reject]` Blind-hunter 6 (capacity > 4 advertised but unreachable — duplicate rule caps at 4): the counter at the TRUE max with 4 typed slots visible is LOCKED decision #3 (human-approved, frozen block) — the fix would reverse a locked decision, not a defect.
  - `[low]` `[reject]` Blind-hunter 7 / edge-case-hunter 2 (model switch strands hidden references): the state persists by the house "never silently removed or reset" idiom (validate.ts header), the launch surfaces a French rejection naming the slot, and a recovery path exists (switch back to a capacity model — the slots reappear); silent pruning on model change is a UX addition the spec did not settle and contradicts the house idiom.
  - `[low]` `[reject]` Blind-hunter 9 (no estimator treatment for reference-attached generations): the frozen Boundaries say "No estimator change" and reconciliation rides Story 2.7 — the exclusion IS the captured intent.
  - `[false]` Blind-hunter 12 (carried re-validation skips duplicate/vocabulary checks): refuted — a validated launch cannot record duplicate slots or out-of-vocabulary slots (both rejected pre-write), and rows are only written through that path; the "corrupted row" state was never shown reachable.
  - `[low]` `[reject]` Blind-hunter 13 (other adapters silently drop references): unreachable today — launch validation derives slots from the model's OWN schema, so any model an adapter other than OpenRouter serves exposes no capacity and carries no references; guarding a future adapter adds complexity with no demonstrated caller.
  - `[low]` `[reject]` Blind-hunter 14 (sequential storage.get): ≤4 small objects before a 120 s submit budget — negligible latency, and `Promise.all` changes failure attribution for no demonstrated harm.
  - `[low]` `[reject]` Edge-case-hunter 4 (no total body-size guard for 4×10 MB refs): a ~53 MB submit body fails VISIBLY as a provider/HTTP error with NO billing (cost rides success), the state needs four maximal uploads, and the guard adds a new constant + branch for a visible, non-silent outcome.
  - `[low]` `[reject]` Edge-case-hunter 3 (launch collector iterates REFERENCE_SLOTS, not the model slot set): collecting everything the user attached and letting the server decide is the same never-silently-drop idiom; pruning client-side would hide user data silently — the server rejection is the designed surface.
  - `[low]` `[reject]` Edge-case-hunter 6 (spec said "non-billable probes" but the video probe billed $0.96): true and already consigned — the learnings doc records the falsified hypothesis verbatim; the only remaining "fix" edits this build's spec (rejected per rule).
  - `[low]` `[reject]` Edge-case-hunter 8 (WaveSpeed no-slot behavior contradicts the "byte-identical" Never bullet): AC-3 (frozen) explicitly mandates NO reference slots for models whose surface lacks the capacity — WaveSpeed included; the Never bullet reads on transport/sync, and resolving the wording would edit the frozen spec.
  - `[false]` Verification-gap G3-other / blind-hunter claims: reuse-size and continue-tail claims refuted above; adapter wire composition, surface descriptors, modelSlotSet, launch/carried validation, byte-identical no-reference bodies, and the removed `LAUNCH_REFERENCE_COUNT_MESSAGE` importers all traced clean by the verification-gap layer itself.

## Design Notes

- Slot → wire mapping (closed, adapter-side): image `input_references` = attached refs in `REFERENCE_SLOTS` order; video `depart → first_frame`, `fin → last_frame`. Personnage/Style never map to video frames (they are reference-typed, not frames) — a vary carrying them onto a video model is rejected.
- Wire sketch: `body = {...params, model, prompt, ...(refs.length ? {input_references: refs.map(r => ({type:"image_url", image_url:{url: dataUrl(r)}}))} : {})}`; frames add only the supplied keys. `dataUrl(bytes, contentType) = \`data:${contentType};base64,${b64}\`` — new tiny helper, adapter-side (the worker already parses the reverse direction in `downloadOutput`).
- Why bytes-in-request over key-in-request: the adapter must stay storage-blind (hexagonal); the worker already holds the storage port and the row's reference keys, so resolution stays out of the adapter and the jobs payload stays ids-only.

## Verification

**Commands:**
- `npx vitest run tests/openrouter-parameters.test.ts tests/reference-slots.test.ts tests/prompt-bar.test.tsx tests/generation-core.test.ts tests/parameter-chips.test.tsx tests/parameter-chips-launch.test.tsx tests/creer-page.test.tsx tests/openrouter-generation.test.ts` -- expected: green, every matrix row pinned.
- `npx vitest run` -- expected: full suite green (pins updated, none deleted).
- `npm run test:arch` -- expected: green (new kinds/fields cross no boundary rule).
- `npx tsc --noEmit -p tsconfig.json && npx tsc --noEmit -p tsconfig.worker.json` -- expected: no type errors.
- `grep -rInE "sk-or-[a-zA-Z0-9]{8,}" src fixtures tests` -- expected: no match.
- Live probe (non-billable): malformed-shape curl against `/api/v1/images` with `input_references` (and `/api/v1/videos` frame keys) expecting a Zod validation error that names the key — proving the shape is accepted; output consigned in the learnings doc.
