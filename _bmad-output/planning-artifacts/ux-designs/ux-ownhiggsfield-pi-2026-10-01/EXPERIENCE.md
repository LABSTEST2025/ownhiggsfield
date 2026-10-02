---
name: 'Nova Studio — EXPERIENCE'
type: ux-experience
status: draft
created: 2026-10-01
updated: 2026-10-02
sources:
  - _bmad-output/planning-artifacts/prds/prd-ownhiggsfield-pi-2026-10-01/prd.md
  - _bmad-output/planning-artifacts/prds/prd-ownhiggsfield-pi-2026-10-01/addendum.md
  - _bmad-output/specs/spec-ownhiggsfield-pi/SPEC.md
  - _bmad-output/planning-artifacts/architecture/architecture-ownhiggsfield-pi-2026-10-01/ARCHITECTURE-SPINE.md
---

# Nova Studio — EXPERIENCE.md

> Behavioral spine. Visual identity, tokens, and component look live in [DESIGN.md](./DESIGN.md); this document owns **behavior only** and references DESIGN.md tokens by name (`{colors.accent}`-style). Product UI copy is French; French strings below are product content. On any conflict, the upstream spines (PRD, addendum, SPEC, ARCHITECTURE-SPINE) win — this document distills, never overrides.

## 1. Foundation

- **Desktop web only** — explicit user decision: no mobile, no phone status consultation. No responsive fallback is specified for v1.
- **Native dark** — the app ships dark only, no light/dark switch ({colors.app} base).
- **Visual identity = DESIGN.md** — every visual aspect (colors, type, spacing, radii, motion values) inherits from DESIGN.md tokens. This document specifies behavior, not look.
- **UI copy in French** — all interface microcopy is French (contract documents stay English). See Voice and Tone.
- `html lang="fr"` is the document language; occasional English technical terms inside the UI (provider names, « timeout »-class terms) carry an inline `lang="en"` only where mispronunciation would occur.
- **Single-operator product** — one operator (CAP-8, FR-14): no teams, no sharing, no per-member anything. UX assumes exactly one person's keys, jobs, gallery, and money.
- **Working mode**: "Mode Coaching" was chosen as the default working mode for the UX session itself (process decision, memlog entry 1) — not a product behavior.
- Priorities from the brain dump (memlog direction): the interface reads as a **creative studio**, not an admin dashboard; **speed to launch a generation** is the primary measure of quality; density stays airy.

## 2. Information Architecture

Five **closed surfaces** (surface closure validated in memlog; journey scope is closed — no discovery-catalog session, no dedicated first-connection journey):

| # | Surface | Purpose | Inherited by reference |
|---|---|---|---|
| 1 | **Connect / Clés** | Add, test, rename, delete API keys; provider balance display. Prerequisite of journey step 1. | CAP-1, FR-1–FR-3 |
| 2 | **Créer** | Image + video creation: prompt, typed references, parameters, live cost estimate, launch. | CAP-2–CAP-4, FR-4–FR-9 |
| 3 | **Track (suivi)** | Live job status + in-app notification on completion. | CAP-4, FR-13b (in-app portion), FR-13a |
| 4 | **Bibliothèque / Galerie** — *climax surface* | Every artifact with its record: real billed cost, duration, parameters; re-run; projects. | CAP-7, FR-13 |
| 5 | **Dépenses** | Spend dashboard by day, model, provider. | CAP-6, FR-10 |

**Navigation model:**

- Top bar with three destinations: **Créer · Bibliothèque · Dépenses**.
- The **Balance pill is always visible** (Top bar) on every surface — see Component Patterns.
- When a provider exposes no balance (FR-3 "where exposed"), the pill shows « — » with a tooltip « Solde non exposé par ce fournisseur ».
- **Connect / Clés** is reached from the Balance pill area (Solde & clés detail); it is also the surface proposed at first launch when no key is connected (see Empty state).
- **Track is not a separate destination**: running jobs are visible live inside Créer (Job strip) and a finished job announces itself via in-app notification (see State Patterns). The gallery is where results collect.

```mermaid
flowchart TD
    PILL[Balance pill — always visible, top bar] -->|opens| KEYS[Connect / Clés]
    TB[Top bar nav] --> CREATE[Créer]
    TB --> LIB[Bibliothèque / Galerie — climax]
    TB --> SPEND[Dépenses]
    CREATE -->|launch| JOBS[Live job strip — Track, in Créer]
    JOBS -->|completion notification| LIB
    KEYS -->|key connected| CREATE
    LIB -->|re-run with params| CREATE
    SPEND -.derived from.-> LIB
```

On any conflict between this spine pair and any mockup or wireframe, the spines win (rule owned at the top of DESIGN.md).

**Library organization** (memlog decision): one-level **projects** (named folders, no hierarchy, no sharing), **favorites**, filters **image / vidéo / modèle**, **search by prompt**; deletion is **cancelable**; downloaded filenames are exploitable (meaningful, not opaque hashes).

## 3. Voice and Tone

French microcopy rules:

- **Plain, direct, zero marketing fluff.** No exclamations, no adjectives of delight, no « Magique ! » buttons. The interface talks like a precision tool.
- **Numbers are exact and always real**: costs, balances, durations, limits are shown in mono type ({typography.mono}) with the exact figure — never "≈", never rounded for comfort, never a proprietary "credits" unit (no-markup principle: dollars only).
- **Numbers render as literal French-formatted text** — comma decimal, non-breaking space before $ (« 0,057 $ ») — and are never duplicated or reformatted inside aria-labels; the root `html lang="fr"` makes French-locale screen readers read them natively.
- **Failure causes are translated to plain French**, never raw provider JSON (FR-13a, `plainMessage` per ARCHITECTURE-SPINE conventions). Examples of register:
  - « Le prompt a été refusé par le fournisseur (politique de contenu). »
  - « Solde de la clé insuffisant chez le fournisseur. »
  - « La clé a été révoquée. »
  - « Le fournisseur n'a pas répondu à temps (timeout). »
  - « Paramètre invalide : le ratio 21:9 n'est pas accepté par ce modèle. »
- **Billed state is explicit on every failed or cancelled job**: « non débité » or « remboursé » appears on the card itself. If reconciliation is pending: « détermination du débit en cours » (per AD-6, the row's `billed` flag is the only displayed truth). Silence about money is a bug, not a default.

## 4. Component Patterns

Behavioral rules only — visual specs live in DESIGN.md (§ Components).

### 4.1 Prompt bar
- Anchored at the **bottom** of Créer, **multi-line**.
- **Four typed reference slots**: **Départ · Fin · Personnage · Style** (image references, memlog decision). Slots accept **drag-drop and paste**. Each slot also has an « Ajouter » button opening the file picker — the keyboard path; drag-drop and paste remain accelerants. The slot is a focus target, so the incompatible-reference explanation is keyboard-readable.
- **Per-model reference limits are visible** (e.g. « 2 / 4 références » in mono).
- If a model change makes a reference **incompatible**: the slot is **grayed with an explanation** — never silently removed. (What a model change otherwise resets is the recorded OPEN QUESTION — see §10.)
- The Generate button is part of this bar — see Generate button economics (§5).

### 4.2 Parameter chips
- **Model · ratio · duration · output count** — one row of chips above/attached to the Prompt bar; forms are generated from the provider parameter schema (CAP-3, FR-6); the adapter schema is the single validation authority (AD-10) — invalid chips are flagged before launch, never at the provider's expense.
- **Model change behavior (what is kept / reset / how it is signaled) = OPEN QUESTION** — recorded, not decided (§10).
- Every chip change **recalculates the live cost estimate** (< 500 ms target, FR-8).

### 4.3 Generation card
- **Five states**: file d'attente (queued) · en cours (running) · terminé (done) · échoué (failed) · annulé (cancelled).
- **State semantics**: each of the five states renders its status as icon + French label, with the state name present as text for assistive tech — never color or shimmer only. The shimmer area of queued/running cards is aria-hidden decorative.
- **Card primary label**: prompt excerpt (~80 first chars) + model + format (image/vidéo).
- **Native ratio preserved** per artifact — no uniform cropping to grid cells.
- **Hover actions** on done cards: **Télécharger · Variation · Utiliser comme référence · Voir**.
- **Keyboard mechanism**: each card is a focusable article; its four actions are real buttons in the permanent tab order — visible on hover AND on focus-within (hover is an accelerant, never the only path). Relancer and toast Annuler activate on Enter/Space. Nothing is hover-only.
- **A failed card never disappears**: it stays at its place in the grid in error state ({colors.status-error} + icon/label per DESIGN rule) with:
  1. the **readable cause** in plain French (§3);
  2. a **Relancer** button — same parameters, one click;
  3. the **billed flag**: « non débité » or « remboursé » (see §3; cancelled jobs included — mid-run cancels may still incur charges, AD-4).
- Cancelled cards behave like failed cards regarding persistence and billed flag.

### 4.4 Balance pill
- **Always visible**, live, in the Top bar. The pill shows the **live provider balance per FR-3** (read via the key balance endpoint, never persisted — per AD-10's data currency rule); the **Dépenses surface** is what shows spend-to-date (AD-5/AD-10), never a derived "remaining" that could drift. When no provider exposes a balance: « — » + tooltip (§2).
- Updates live (worker path, AD-3); numbers in mono.
- Low-balance behavior: see §5 threshold rule; the pill signals it with {colors.status-warning} + icon/label.

### 4.5 Fullscreen viewer
- **Media and parameter panel side by side** — the full record is readable without leaving the view: prompt, model, seed, parameters, references, estimated cost, real cost + « estimé » flag when the provider didn't return a figure (FR-9, AD-6).
- Actions: **Réutiliser les paramètres** (loads everything back into the Prompt bar) and **Variation** (re-run with same params, new seed).
- Every result **conserves prompt, model, seed, parameters and references** — reproducibility is a decision, not a nicety (CAP-7).
- **Focus management**: opening the viewer moves focus to the media/actions container; focus is trapped while open; Escape closes and returns focus to the originating card; panel order is media → actions → parameters. v1 keyboard minimum: Escape + Tab-reachable actions (arrow navigation between results stays deferred, §10).
- **Video**: viewer video uses native controls with visible play/pause, mute, and duration (mono). Nothing autoplays in v1. When the deferred hover preview (§10) is built it must be muted, suppressed under prefers-reduced-motion, and never the only access to the video.

### 4.6 Toasts
- Used for: job completion/failure notifications, deletion with **Annuler** (cancelable delete), key test results, copy/save confirmations.
- Job-completion toasts are announced to assistive tech (aria-live — see §7).
- **Toast semantics**: the toast container is `aria-live="polite"` with `role="status"` for completions and confirmations; failure notifications use `role="alert"` (assertive) — the failed card remains the primary persistent channel.

### 4.7 Empty state
- Defined from v1 (component decision). **First launch = Empty state with a sample prompt**: the operator can launch a real generation immediately, before configuring anything custom — the Connect / Clés step is proposed first (no key, no generation — journey step 1 prerequisite).

### 4.8 Key panel (Connect / Clés)
- **Add-key flow**: a guided link opens the provider's key-creation page; the operator pastes the key into a paste field.
- **Immediate test**: a **test-in-progress** state runs on add; the result lands as a toast — success or failure (key errors are visually distinct from job failures, §5.3).
- **Key list rows**: provider, user label, **last-4 characters only** (FR-2 — the key is never re-displayed), **live balance where exposed**; when the provider exposes no balance: « — » + tooltip (§2 Navigation model rule).
- **Rename inline**; **delete with confirmation**.
- **Low-balance on a key** surfaces the warning treatment ({colors.status-warning} + icon/label).

### 4.9 Job strip
- **Placement**: horizontal strip at the **top of Créer's content area** — below the Top bar, above the grid.
- One compact row per queued/running job: spinner icon + « En cours · 42 s » or « File d'attente » label + model + estimated cost (mono, {typography.mono}).
- **Up to 10 concurrent**; overflow renders as a counter row « +3 en file d'attente ».
- Clicking a row **scrolls to and briefly highlights** the card.
- The strip is a **status echo only** — all actions live on the cards.
- The strip is **NOT a live region** (§5.2 announcement rule).

### 4.10 Media accessibility
- **Card alt** = prompt excerpt (~80 chars) + model + format (image/vidéo) — same label as the card primary label (§4.3).
- A visually-hidden « image générée par IA » / « vidéo générée par IA » disclosure accompanies every artifact label.
- **Viewer alt** = full prompt.
- Reference-slot thumbnails are labeled by slot type (« Départ », « Personnage »…).
- Decorative hover states are excluded from the accessibility tree.

## 5. State Patterns

Per surface, where they apply.

### 5.1 Créer — Generate button economics
- The **live cost estimate lives in the button itself**, updated on every chip change (model, duration, output count) — e.g. « Générer · 0,019 $ » in mono.
- **Insufficient balance → button disabled** and shows the **shortfall**: « il manque 4 $ ». **Currency normalized to $** (memlog decision: no "credits", no proprietary unit — no-markup principle).
- **Low-balance warning** below a threshold: visible warning on the pill and near the button — the near-button warning follows the same icon+label rule as the pill ({colors.status-warning}, never color-only) — without blocking launch while balance covers the job.

### 5.2 Job lifecycle (all surfaces)
- **Jobs survive tab close** (CAP-4, AD-4): state lives server-side; reopening the tab restores the exact grid, running jobs included.
- **Parallel jobs**: up to 10 concurrent (solo spec); the Job strip shows each with live status.
- **Cancel** is possible on queued/running jobs with a **clear refund rule**: if not billed, « remboursé »; if partially billed, the `billed` flag states it (« débité partiellement » is only shown if the row says so — AD-6 is the sole truth).
- **Video completion notification**: in-app notification specific to videos (long jobs) — pattern set in v1; push/email is FR-13b, out of v1 scope.
- Stuck jobs are swept to failed with an « estimé » cost and flagged — money possibly spent is never silently unrecorded (AD-4 crash recovery).
- **Announcement strategy**: job-strip status text is not a live region — updates are visible-only; the completion/failure toast is the single announcement point; on page-load restore (tab close survival) running states render statically without announcement.

### 5.3 Track (suivi)
- Live status per job: file d'attente → en cours → terminal state; polling from the row, never from provider APIs (AD-4).
- **API key errors (key revoked, quota/provider-account errors) are visually distinct from job failures** — they concern the key/connect surface, not the artifact; memlog flags the full visual differentiation as a NOTE FOR UX refinement (deferred, §10), but the distinction itself is required from v1.

### 5.4 Bibliothèque / Galerie
- Grid of generation cards (§4.3); failed/cancelled cards persist in place.
- Filters image/vidéo/modèle, prompt search, favorites, one-level projects.
- Delete is cancelable (toast with **Annuler** within a grace window).
- **Semantics**: the gallery grid is a semantic list (`role="list"`) of card articles; hover actions are real buttons; filters and search use standard labeled controls.

### 5.5 Dépenses
- Spend by day, model, provider — **derived from generation rows** (AD-5); labeled day buckets (AD-10). No separate ledger, no manual entries; figures match the gallery records exactly.
- **The surface is a table-first dashboard**: day-bucket rows (date, generation count, image/vidéo split, cost in mono), with per-provider and per-model breakdowns as neutral surface-raised bars (the accent never decorates data — it marks selection only).

### 5.6 Loading / offline / no-match
- **Loading**: every surface renders static skeleton blocks (surface-colored, no shimmer — shimmer stays exclusive to running jobs) for grid, catalog, key list, dashboard while rows load.
- **Offline**: stale data stays browsable; a single plain-French banner « Connexion interrompue — affichage hors ligne » appears; launch and mutation actions are disabled with explanation; state reconnects silently.
- **Filter/search no-match (Bibliothèque)**: « Aucun résultat » + the active filters restated + a « Réinitialiser » action.
- **Gallery emptied by deletion**: « Bibliothèque vide » + CTA to Créer.
- **Dépenses empty**: « Aucune génération pour l'instant » + CTA to Créer.

## 6. Interaction Primitives

- **Transitions 150–200 ms** for every state change ({motion.transitions}).
- **Shimmer on running job media only** — never on controls, never on the whole page.
- **`prefers-reduced-motion`** honored everywhere (see §7).
- **Hover actions on cards** (pointer users): Télécharger · Variation · Utiliser comme référence · Voir; keyboard equivalents exist (§7) so hover is an accelerant, not the only path.
- **Drag-drop (and paste) for references** into typed slots, with a visible drop target per slot and a rejection explanation when the type/count is wrong for the current model.
- **Tab order in Créer**: nav → Balance pill → Job strip (reading order) → parameter chips (model → ratio → duration → output count) → reference slots (Départ → Fin → Personnage → Style) → prompt textarea → Generate. Live job-status changes never move focus.
- **Motion classification under `prefers-reduced-motion`**: disabled = shimmer, hover/video previews, toast entrance animation; kept = state flips (queued→running→terminal), focus-ring appearance, disabled-state changes.

## 7. Accessibility Floor

Accessibility is a stated requirement in memlog ("exigence, plancher à préciser"); this is the proposed concrete floor:

1. **Keyboard reachability of all actions** — every hover action, chip, slot, Relancer, toast Annuler has a keyboard path; no action is hover-only.
2. **Focus visible**: a 2 px `{colors.accent}` ring with 2 px outline-offset on every interactive element (nav, Balance pill, chips, slots, cards, card actions, viewer actions, toast Annuler, Relancer, Generate); an inset ring variant where the outer ring would be clipped by rounded media corners; native outlines are never removed without substituting this ring.
3. **Contrast**: ≥ 4.5:1 for body text, ≥ 3:1 for large text and UI state boundaries (borders, icons, status colors against their surfaces).
4. **Status is never color-only** — icon + label always accompany {colors.status-running}/{colors.status-success}/{colors.status-warning}/{colors.status-error} (DESIGN.md rule, restated as behavior).
5. **`prefers-reduced-motion`** disables shimmer and non-essential transitions.
6. **`aria-live` on job-completion toasts** so finished/failed jobs are announced without focus hunting.

## 8. Key Flows

**The single locked journey — image (memlog decision). Video follows the same path in v1 — explicit decision, no dedicated video journey, no additional journeys (journey scope closed).**

**Protagonist: Tom, créateur short-form. 22h47 — demain matin il publie.**

1. **Connect** — Tom pastes his **OpenRouter key**, guided to the key-creation page; the key tests immediately; balance appears in the pill. (First run only; then this step is invisible.) — CAP-1
2. **Create** — his **favorite model is resumed from the recent gallery**; he types the prompt, sets ratio **9:16**; the **cost estimate recalculates live** in the Generate button. — CAP-3 + CAP-5 (FR-6, FR-8)
3. **Launch** — he fires **3 variants in one click** (output count = 3), then **closes the tab** — the jobs survive server-side. — CAP-4
4. **Track** — live status in Créer when he's gone; an **in-app notification** waits for him on return. — CAP-4
5. **Collect (climax — the gallery)** — each artifact's card shows its **real billed cost + duration + parameters**. He **downloads 2** thumbnails, **re-runs 1 with an adjusted prompt** (Réutiliser les paramètres → tweak → Générer). — CAP-7
6. **Review spend** — the **evening spend, 0,057 $, is visible on the Dépenses dashboard**, day-bucketed, matching the gallery records. — CAP-6

**Failure-path variant:** a job lands **échoué** → Tom reads the **cause in plain French** on the card (it never disappeared) → clicks **Relancer** (same parameters) → the card shows **« non débité »** until the retry's real cost replaces it. No money question left open, no lost context, no re-typing.

## 9. Inspiration & Anti-patterns

- **Anti-pattern (explicit reject)**: **cluttered aggregator/playground interfaces** — dense tool palettes, parameter JSON, everything-visible dashboards. Density stays airy; the anti-clutter principle governs every layout decision.
- **Inspiration**: the **Higgsfield register — tool-like precision** — sits at the threshold of the adopted direction A (neutral grays + one lime accent, {colors.accent}); it is **rejected wherever it turns cluttered**. The tool register is kept; the clutter is not.
- **Brand**: "Nova" reads as a professional universe; the full brand expression is deferred (memlog scan note) — v1 identity is DESIGN.md, nothing more.

## 10. Open Items (deferred — verbatim intent from memlog)

**OPEN QUESTION (to be settled when the parameter chips are specified):**
- **Model change** — what is **kept**, what is **reset** (prompt? ratio? references? seed?), and **how the change is signaled** in the UI. Related locked rule meanwhile: references made incompatible by the change are grayed with an explanation, never silently removed (§4.1).

**NOTE FOR UX (all deferred, intent preserved):**
1. **Video hover preview + poster choice** — silent video preview on hover; user-chosen poster image.
2. **Side-by-side comparison** of two results.
3. **Keyboard shortcuts** — Cmd+Entrée = generate; arrow keys = viewer navigation.
4. **Key/quota errors visually distinct from job failures** — distinction required from v1 (§5.3); the full dedicated visual treatment is deferred.
5. **First-launch Empty state with sample prompt** — defined in v1 scope (§4.7); the sample-prompt content/detail is the deferred refinement.

## Coverage checklist — memlog entries 1–19 → spine

| # | Memlog entry | Lands in |
|---|---|---|
| 1 | Mode Coaching (défaut) + sources confirmées | §1 Foundation (process decision, classified — not product behavior) |
| 2 | Brain dump: studio ambiance / anti-clutter / speed | §1 Foundation, §9 Inspiration & Anti-patterns |
| 3 | Desktop only, native dark | §1 Foundation |
| 4 | Scan enjeux (dark, density, motion, in-app notifications, i18n, accessibility, marque Nova) | §1, §6, §5.2 (notifications), §7, §9 (marque deferred) |
| 5 | i18n FR microcopy / docs English | §3 Voice and Tone |
| 6 | Journey 1 (Tom, 22h47, image) | §8 Key Flows |
| 7 | Vidéo = même parcours; journeys closed; 5 surfaces closure | §2 IA, §8 (video note) |
| 8 | Invariants visuels figés | DESIGN.md (owned there); referenced §1 |
| 9 | Composants v1 (prompt bar, chips, card, pill, viewer, toasts, empty state) | §4 Component Patterns |
| 10 | Échec d'un job (carte persiste, cause, Relancer, non débité/remboursé) | §3, §4.3, §5.2 |
| 11 | Solde avant lancement (coût dans bouton, manque X, seuil bas, normalisation $) | §5.1 |
| 12 | Références image (4 slots typés, drag/paste, limites, incompatibles grisées) | §4.1 |
| 13 | Cycle de vie job long (survit, parallèle, annulation/remboursement, notif vidéo) | §5.2 |
| 14 | Reproductibilité (record + Réutiliser les paramètres / Variation) | §4.5 |
| 15 | Bibliothèque (projets, favoris, filtres, recherche, suppression annulable, filenames) | §2 IA, §5.4 |
| 16 | OPEN QUESTION: changement de modèle | §4.2, §10 Open Items |
| 17 | NOTE FOR UX (5 items) | §10 Open Items (+ §5.3, §4.7 partial v1 coverage as noted) |
| 18 | Comparaison directions A/B/C | DESIGN.md (owned there; archived `.working/directions-1.html`); referenced §9 |
| 19 | Direction A adoptée (grays + lime + status colors) | DESIGN.md (owned there); referenced §1, §7 |

**Count: 19/19 covered or explicitly deferred — 0 silently dropped.** Open items remaining: 1 OPEN QUESTION + 5 NOTE FOR UX (all §10).

**Review-driven additions (2026-10-02 validation pass):** Job strip (§4.9), Key panel (§4.8), media accessibility (§4.10), loading/offline/no-match states (§5), focus-ring geometry, tab order, toast semantics, keyboard paths — from validation-report.md (0 critical · 5 high · 14 medium · 16 low, all high/medium resolved here; low items applied).
