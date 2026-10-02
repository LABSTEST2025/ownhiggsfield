# Accessibility Review — Nova Studio Spine Pair

Reviewed: DESIGN.md (locked tokens) + EXPERIENCE.md (behavioral spine) + .memlog.md, as of 2026-10-01/02. Lens: accessibility completeness as a downstream-buildable contract (desktop web, native dark, French UI, single operator). All contrast figures below are computed (WCAG 2.x relative-luminance formula), not estimated.

## Overall verdict

The spines state the right commitments (§7 Accessibility Floor is genuinely good: keyboard reachability, non-color status, reduced-motion, aria-live) but most are asserted as principles rather than specified as mechanisms — a story-dev cannot build the focus ring, the hover-action keyboard path, the viewer trap, or the media alt strategy from what's written. Contrast is the one place with a hard, math-confirmed AA failure: `text-tertiary #6B6B74` is 3.51:1 on surface — it passes 3:1 (large/UI) but fails the 4.5:1 body-text requirement DESIGN.md assigns it to (metadata, placeholders at 12–13 px).

## Contrast audit

All ratios computed with the WCAG relative-luminance formula. AA thresholds: 4.5:1 body text, 3:1 large text (≥24 px / ≥18.66 px bold) and non-text UI (WCAG 1.4.11).

| Pair | Ratio | AA verdict | Notes |
|---|---|---|---|
| text-primary `#EDEDEF` on app `#0B0B0D` | 16.82:1 | ✅ pass 4.5 | excellent |
| text-primary on surface `#131316` | 15.86:1 | ✅ pass 4.5 | |
| text-primary on raised `#1B1B20` | 14.67:1 | ✅ pass 4.5 | |
| text-secondary `#A0A0A8` on app | 7.57:1 | ✅ pass 4.5 | |
| text-secondary on surface | 7.14:1 | ✅ pass 4.5 | |
| text-secondary on raised | 6.61:1 | ✅ pass 4.5 | |
| **text-tertiary `#6B6B74` on app** | **3.73:1** | ⚠️ pass 3.0 only | fails 4.5 body |
| **text-tertiary on surface** | **3.51:1** | ⚠️ pass 3.0 only | **fails 4.5 body — confirmed suspect** |
| text-tertiary on raised | 3.25:1 | ⚠️ pass 3.0 only | worst case, fails 4.5 body |
| accent `#D1FE17` on app | 16.76:1 | ✅ pass 4.5 | focus ring / Generate text superb |
| accent on surface | 15.81:1 | ✅ pass 4.5 | |
| text `#0B0B0D` on accent `#D1FE17` | 16.76:1 | ✅ pass 4.5 | locked Generate-button pair is safe |
| running `#58C4DD` on surface (text/icon) | 9.14:1 | ✅ pass 4.5 | |
| running on raised (dot) | 8.46:1 | ✅ pass 3.0 non-text | |
| success `#3DDC97` on surface | 10.49:1 | ✅ pass 4.5 | |
| success on raised (dot) | 9.71:1 | ✅ pass 3.0 non-text | |
| warning `#F5B54A` on surface | 10.24:1 | ✅ pass 4.5 | |
| warning on raised (dot) | 9.47:1 | ✅ pass 3.0 non-text | |
| error `#F16A6A` on surface | 6.19:1 | ✅ pass 4.5 | weakest status color, still clears |
| error on raised (dot) | 5.73:1 | ✅ pass 3.0 non-text | |
| border `#26262C` on app | 1.31:1 | ❌ fail 3.0 | decorative separators are exempt (1.4.11), but see finding |
| border `#26262C` on surface | 1.23:1 | ❌ fail 3.0 | fails as interactive-element boundary |
| border `#26262C` on raised | 1.14:1 | ❌ fail 3.0 | |
| text-secondary on accent (not a locked pair) | 2.21:1 | ❌ fail | guardrail: never use gray text on accent surfaces |

Bottom line: **all locked text/status/accent pairs pass**; the only body-text failure is text-tertiary (math-confirmed, not intuition), and the only non-text failure is the border when used as an interactive boundary.

## Findings

### 1. Contrast math

- **[high]** `text-tertiary #6B6B74` fails WCAG AA body-text contrast everywhere it appears — 3.51:1 on surface, 3.25:1 on raised, 3.73:1 on app (DESIGN.md Colors table; token notes say "metadata, placeholders", and body text is 13–14 px per Typography). Metadata on gallery cards, placeholder text in the prompt bar, and helper text near the Generate button are all body-size, so this is not large-text-exempt. *Fix:* lighten the token to a value that clears 4.5:1 on the worst surface (raised): `#84848E` gives 4.63:1 on raised / 5.01:1 on surface / 5.31:1 on app while staying visibly below text-secondary `#A0A0A8` (hierarchy preserved); or explicitly restrict `#6B6B74` in DESIGN.md to non-text uses (disabled-state fills, decorative marks) and forbid it for any 12–14 px text.
- **[medium]** Border `#26262C` fails 3:1 non-text contrast as a component boundary (1.23:1 on surface — Contrast audit table). Decorative separators are exempt from WCAG 1.4.11, but the reference slots, prompt-bar input, and chips have no other identifying boundary (flat design, no shadows). *Fix:* split the border role in DESIGN.md: keep `#26262C` for decorative separation between panels; give interactive elements (slots, inputs, chips) a resting boundary at `#6B6B74`-level gray (3.51:1 on surface) or place inputs on raised surface with an explicit note that the fill + label carries identification, and add an "active/hover" border step.
- **[low]** Guardrail worth locking: gray text on accent is 2.21:1 (text-secondary on accent). DESIGN.md locks only `#0B0B0D` on accent. *Fix:* add a Don't: "text on accent is always `#0B0B0D` — never gray text or gray icons on accent surfaces."

### 2. Focus management

- **[high]** Focus-visible ring is claimed but not buildable as written (EXPERIENCE.md §7 item 2: "Focus visible using the accent ring {colors.accent}"). No width, no offset, no relationship to the 1 px border, no exception list. Accent-on-surface contrast is excellent (15.81:1), so the token choice is right — the geometry is missing. *Fix:* specify in §7: 2 px `#D1FE17` ring with 2 px offset (`outline-offset`), applied to all interactive elements (chips, slots, cards, card actions, viewer actions, toast Annuler, nav, balance pill); on media (where an outer ring may be clipped by rounded corners) an inset ring variant; never remove outlines without providing this ring.
- **[high]** Fullscreen viewer and modal-ish surfaces (viewer, and any future confirmation dialogs) have no focus-trap, Escape-to-close, or focus-return spec (EXPERIENCE.md §4.5; DESIGN.md says overlays sit on a scrim). v1 ships the viewer, so this is in scope, not deferred. *Fix:* add to §4.5: opening the viewer moves focus to the media/actions container, focus is trapped while open, `Escape` closes and returns focus to the originating card, and the parameter panel is reachable in a defined order (media → actions → parameter panel).
- **[medium]** Focus order within Créer is not specified (§4.1–4.3 describe components but no tab sequence). With the prompt bar anchored at the bottom and the job strip live-updating, default DOM order will produce a bad tab path. *Fix:* add one line to §6: tab order = nav → balance pill → job strip (reading order) → parameter chips (model → ratio → duration → count) → reference slots (Départ → Fin → Personnage → Style) → prompt textarea → Generate; live job-status changes must not move focus.

### 3. Keyboard paths

- **[high]** "Keyboard equivalents exist (§7)" for hover actions is asserted, not specified (EXPERIENCE.md §6 Interaction Primitives claims the mechanism lives in §7; §7 item 1 only restates the requirement). A story-dev cannot implement "Télécharger · Variation · Utiliser comme référence · Voir" keyboard access from that. *Fix:* specify the mechanism in §4.3: each card is a focusable article; actions are permanently in the tab order (visible on focus-within, not only hover), or the card exposes a single "Actions" button opening a menu — pick one and write it down; also give Relancer and toast Annuler explicit key paths (Enter/Space) and state that nothing is hover-only.
- **[medium]** Reference slots: drag-drop and paste are specified (§4.1, §6) but there is no keyboard file-selection path — paste requires a file already on the clipboard. *Fix:* add a per-slot "Ajouter" button (opens file picker) to §4.1; paste/drag remain accelerants. This also gives the slot a focus target so the incompatible-reference explanation ("grayed with an explanation") is keyboard-readable.
- **[medium]** Viewer navigation between results has no v1 keyboard path: arrow keys are a deferred NOTE (§10 item 3), and no alternative is scoped in. That is an allowed scoping decision, but v1 must at minimum state: Escape closes, Tab reaches Réutiliser/Variation, and closing returns focus. *Fix:* either pull arrow navigation into v1 scope (cheap, high value) or add the explicit v1 minimum (Escape + trap + return focus, per dimension-2 finding) to §4.5 so the deferred NOTE is the only missing piece.

### 4. Non-color status

- **covered** — the strongest dimension. DESIGN.md locks "always paired with an icon or a label" for all four status colors; EXPERIENCE.md §7 item 4 restates it as behavior; failed cards carry the plain-French cause plus « non débité »/« remboursé » text (§4.3); balance-pill warning is specified as {colors.status-warning} + icon/label (§4.4). All status colors also pass non-text contrast as dots (5.73–9.71:1), so the icon+label pairing is belt-and-suspenders rather than a fix for a failing dot.
- **[low]** The five card states and the job-strip statuses are implied to comply but only the failed state is spelled out with its icon/label pairing (§4.3, §5.2). *Fix:* one sentence in §4.3: each of the five states (file d'attente · en cours · terminé · échoué · annulé) renders its status as icon + French label, with the state name also present as text for assistive tech (not color/shimmer only).
- **[low]** The low-balance warning near the Generate button (§5.1) says "visible warning" without restating the icon+label rule that §4.4 applies to the pill. *Fix:* reference the same DESIGN rule for the near-button warning.

### 5. Media accessibility

- **[high]** No alt-text strategy exists for the hero content itself — gallery cards, viewer media, and reference-slot thumbnails are unspecified (absent from §4.3, §4.5, §4.1). For a product whose artifact is generated media, this is the largest gap: screen-reader users get an unlabeled grid. *Fix:* add a Media Accessibility block (§4.3 or new §4.8): card alt = prompt excerpt + model + format (image/vidéo) as a label, e.g. alt from the prompt's first ~80 chars; viewer alt = full prompt; reference-slot thumbnails named by slot type (« Départ », « Personnage »…); generated-content disclosure (e.g. visually hidden "image générée par IA" or a visible label per emerging AI-content norms); decorative hover states excluded from the accessibility tree.
- **[medium]** Video playback in the viewer is unspecified (§4.5): no controls, no mute default, no autoplay rule. v1 has **no uncontrolled autoplay** — the only hover-video behavior is a deferred NOTE (§10 item 1, "silent video preview on hover") — but nothing prevents that deferred note from being built without constraints. *Fix:* add to §4.5: viewer video uses native controls with visible play/pause, mute, and duration (mono type per DESIGN); nothing autoplays in v1; when the deferred hover preview is built it must be muted, autoplay-suppressed under `prefers-reduced-motion`, and never the only access to the video.
- **[low]** Empty/degraded media states (queued/running cards before media exists) have no announced placeholder semantics. *Fix:* the shimmer area gets `aria-hidden` decorative treatment with the state carried by the icon+label (dimension 4).

### 6. Motion

- **[covered]** `prefers-reduced-motion` is claimed three times consistently (DESIGN.md Motion; §6; §7 item 5) and the shimmer's non-essential nature is explicit — §7.5 says reduced motion "disables shimmer and non-essential transitions," and §6 scopes shimmer to running-job media only. That is buildable.
- **[low]** "Non-essential transitions" is undefined for the 150–200 ms system (DESIGN.md Motion; §6 item 1). Story-devs will guess. *Fix:* classify in one line: disabled under reduced-motion = shimmer, hover/video previews, toast entrance animation; kept (instant or ≤ms) = state flips (queued→running→done), focus ring appearance, disabled-state changes. Nothing content-bearing depends on motion in v1, so this is a labeling task.

### 7. Screen reader semantics

- **[medium]** `aria-live` politeness is unspecified (§4.6, §7 item 6). Completion vs failure may deserve different urgency; "announced to assistive tech" alone will yield inconsistent implementation. *Fix:* specify in §4.6: toast container = `aria-live="polite"` + `role="status"` for completion/save confirmations; failure notifications use `role="alert"` (assertive) or stay polite with the card's error text as the primary channel — pick one and record it.
- **[medium]** Live job-status changes inside the job strip (§5.2/§5.3: up to 10 parallel jobs polling) have no announcement strategy — only completion toasts have aria-live. A naive per-poll live region would be catastrophically chatty. *Fix:* specify: job-strip status text is NOT a live region (updates are visible-only); the completion/failure toast (§4.6) is the single announcement point; on page-load restore (§5.2 "jobs survive tab close"), running states render statically without announcement.
- **[medium]** Semantic roles for the media grid/cards are unspecified (§5.4, §4.3). Grid-of-cards vs list, card as clickable container vs nested action buttons, favorites/filters semantics — none stated. *Fix:* add to §4.3/§5.4: gallery = `ul`/`li` or `role="list"` of cards; each card's primary label = prompt excerpt (see dimension 5); hover actions are real `button`s; filters/search use standard labeled controls.
- **[low]** `lang` handling is unstated: UI copy is French (§1, §3) while docs are English. *Fix:* one line in §1: root `html lang="fr"`; any English strings inside the UI (provider names, "timeout"-class technical terms) get `lang="en"` inline when they would be mispronounced.

### 8. French microcopy & plain language

- **[covered]** Failure causes in plain French are exemplary — five concrete register examples with no raw JSON (§3), the billed flag (« non débité » / « remboursé » / « détermination du débit en cours ») is mandatory on every terminal card, and "silence about money is a bug" is exactly the right plain-language posture. Numbers are mono and exact.
- **[low]** Number formatting for screen readers: `0,057 $` (§8 step 6, French decimal comma) reads correctly with a French-locale screen reader under `lang="fr"` (comma decimals are native French SR behavior), but two risks are unaddressed: (a) an English-locale SR without `lang="fr"` will misread "0,057" as "zero," and (b) if devs add `aria-label`s they may "helpfully" substitute point decimals, breaking parity with the visible mono text. *Fix:* one guidance line in §3: numbers render as literal French-formatted text (comma decimal, non-breaking space before $), never duplicated in aria-labels; `lang="fr"` per dimension 7 is the prerequisite.

## Summary for story-dev

Highest-priority, cheapest fixes: (1) lighten text-tertiary to `#84848E`, (2) write the focus-ring geometry into §7, (3) specify the hover-action keyboard mechanism in §4.3, (4) add viewer trap/Escape/return-focus to §4.5, (5) add the media alt-text block. Everything else is one-to-three-line spec additions.