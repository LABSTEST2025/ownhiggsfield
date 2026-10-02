---
name: 'Nova Studio — DESIGN'
type: ux-design
status: final
created: 2026-10-01
updated: 2026-10-02
description: "Nova Studio visual identity — neutral-gray precision tool with a single lime accent; the generated media is the hero."
sources:
  - _bmad-output/planning-artifacts/prds/prd-ownhiggsfield-pi-2026-10-01/prd.md
  - _bmad-output/planning-artifacts/prds/prd-ownhiggsfield-pi-2026-10-01/addendum.md
  - _bmad-output/specs/spec-ownhiggsfield-pi/SPEC.md
  - _bmad-output/planning-artifacts/architecture/architecture-ownhiggsfield-pi-2026-10-01/ARCHITECTURE-SPINE.md
tokens:
  colors:
    app: "#0B0B0D"
    surface: "#131316"
    surface-raised: "#1B1B20"
    border: "#26262C"
    border-interactive: "#6B6B74"
    border-interactive-hover: "#A0A0A8"
    text-primary: "#EDEDEF"
    text-secondary: "#A0A0A8"
    text-tertiary: "#84848E"
    accent: "#D1FE17"
    accent-contrast: "#0B0B0D"
    status-running: "#58C4DD"
    status-success: "#3DDC97"
    status-warning: "#F5B54A"
    status-error: "#F16A6A"
  typography:
    ui:
      family: "Geist or Inter"
      weights: [400, 500, 600]
    mono:
      family: "Geist Mono or JetBrains Mono"
      rule: "every numeric display (balance, cost, seed, duration, resolution)"
    scale: [12, 13, 14, 16, 20, 28]
    body: "13–14"
  rounded:
    controls-media: "8px"
    cards-panels: "12px"
  spacing:
    base: 4
    steps: [8, 12, 16, 24, 32, 48]
    media-grid-gutter: "12–16"
  motion:
    transitions: "150–200ms"
    running-jobs: "subtle shimmer"
    reduced-motion: "prefers-reduced-motion honored everywhere"
  components:
    top-bar: "{colors.app} bg · 1px {colors.border} bottom · brand 14/600 (accent on “VA”) · nav 13px (active = {colors.surface-raised} pill) · balance pill mono 12 on {colors.surface}"
    job-strip: "{colors.surface} bg · rows 8px pad, 12px type · 10px running spinner · mono cost right · overflow counter row"
    generation-card: "12px radius · {colors.surface} · 1px {colors.border} · media on {colors.surface-raised} · meta 12px mono · hover/focus-within action chips"
    prompt-bar: "{colors.surface} · 1px top {colors.border} · 4 typed slots · chips 12px with {colors.border-interactive} · Generate = {colors.accent} bg, {colors.accent-contrast} text"
    balance-pill: "mono 12px · {colors.surface} bg · success dot 7px · opens Key panel"
    fullscreen-viewer: "scrim · media ⅔ · record panel 380px {colors.surface} · outline actions"
    toasts: "{colors.surface-raised} · 1px {colors.border} · 13px · Annuler = accent text button · bottom-right"
    empty-state: "centered · secondary title 16 · tertiary line 13 · CTA outline button"
    spend-blocks: "breakdown rows: name / 6px bar ({colors.surface-raised} fill on {colors.app} track) / mono amount · selected = 2px {colors.accent} left bar"
  component-visual-reference: "mockups/ key-screens (authoritative composition); spines win on conflict"
---

# Nova Studio — DESIGN.md

> Visual spine. Every token below is **locked** (user decisions, 2026-10-01). Direction A adopted: strictly neutral grays + lime accent. The A/B/C comparison board is archived in `.working/directions-1.html`.
> Product UI copy is French (product decision); this contract and all downstream documents are English. French strings quoted in examples are product content, not documentation language.
> On any conflict between this spine pair and any mockup, wireframe, or imported visual, the spines win.

## Brand & Style

**Guiding principle: the generated media is the hero; the interface stays neutral.**

No tinted backgrounds, no decorative gradients: color perception of generated images and videos must never be distorted. Identity comes from rigor — 1 px borders, mono for every number, a single rare accent — never from ornament. Nova reads as a precision tool in a creator's evening workflow: quiet, fast, exact about money.

## Colors — locked

| Role | Value | Notes |
|---|---|---|
| App background | `#0B0B0D` | native dark, no light/dark switch |
| Surface | `#131316` | cards, panels |
| Raised surface | `#1B1B20` | Balance pill, inputs, hovers |
| Border | `#26262C` | **the only separator** — no drop shadows |
| Border — interactive | `#6B6B74` | resting boundary of slots, inputs, chips (decorative #26262C stays for panel separation) |
| Border — interactive hover | `#A0A0A8` | hover/focus-adjacent boundary step |
| Text primary | `#EDEDEF` | |
| Text secondary | `#A0A0A8` | |
| Text tertiary | `#84848E` | metadata, placeholders — 5.31:1 app / 5.01:1 surface / 4.63:1 raised (AA body) |
| Accent | `#D1FE17` | ONE color: primary action (Generate), focus, selection — nothing else. Text on accent: `#0B0B0D` |
| Running | `#58C4DD` | always paired with an icon or a label |
| Success | `#3DDC97` | same rule |
| Warning | `#F5B54A` | same rule |
| Error | `#F16A6A` | same rule |
| Note | — | #6B6B74 (legacy tertiary) is reserved for NON-TEXT uses only: resting borders of interactive elements (3.51:1 ≥ 3:1 non-text) and disabled-state fills — never for 12–14 px text |

Grayscale temperature: **strictly neutral** (direction A).

## Typography — locked

- **Interface**: Geist or Inter — weights 400 / 500 / 600 only.
- **Mono** (Geist Mono or JetBrains Mono) for **every number**: balance, cost, seed, duration, resolution, limits.
- Scale: 12 / 13 / 14 / 16 / 20 / 28 — body text 13–14.

## Layout & Spacing — locked

- Base 4 px — used steps: 8 / 12 / 16 / 24 / 32 / 48.
- Media grid: 12–16 px gutters (airy density — anti-clutter).
- Page composition (extracted from key-screen mocks): content column **max-width 1200 px, centered**, 24 px side padding; every surface renders as a full-height page under the Top bar; the Prompt bar is the last element of Créer (inner column 1200 px, anchored visually at the bottom); native-ratio media is capped in height (440 px in Créer's 2-column grid, 360 px in Bibliothèque's 3-column grid, 14 px gutters) and centered in its cell on {colors.surface} — never cropped to a uniform cell.

## Elevation & Depth

Flat. Depth is expressed by surface level (`#131316` → `#1B1B20`) and 1 px borders only — never by shadow. Overlays (Fullscreen viewer, Toasts) sit on a scrim, still shadow-free.

## Shapes — locked

- Radii: 8 px controls and media · 12 px cards and panels.

## Motion — locked

- Transitions 150–200 ms.
- Subtle shimmer on running job media only.
- `prefers-reduced-motion` honored everywhere.

## Components

Visual specs extracted from the key-screen mocks ([Créer](mockups/key-créer.html) · [Bibliothèque](mockups/key-bibliothèque.html) · [Visionneuse](mockups/key-visionneuse.html) · [Dépenses](mockups/key-dépenses.html)); on any conflict, the spines win. Behavioral detail lives in EXPERIENCE.md §4.

### Top bar — [Créer mock](mockups/key-créer.html)
- {colors.app} background, 1 px {colors.border} bottom border; content column 1200 px, 12/24 padding.
- Brand: 14 px / 600, "NO**VA**" with the "VA" span in {colors.accent}.
- Nav: 13 px links, tertiary → secondary on hover; active destination = {colors.surface-raised} pill, radius 8.
- **Balance pill** (also its own component, below): mono 12 px on {colors.surface}, 1 px {colors.border}, 7 px success dot; opens the Key panel.

### Job strip — [Créer mock](mockups/key-créer.html)
- {colors.surface} band under the Top bar, 1 px bottom border; one row per queued/running job: 8 px vertical padding, 12 px type, 1 px {colors.border} separators.
- Running: 10 px spinner ring (2 px {colors.status-running}, transparent top); label « En cours · 42 s » + type·model (secondary) + mono cost right-aligned + tertiary « Annuler » (→ secondary on hover).
- Queued: two 3×10 px tertiary bars as the queue icon (invented from the icon+label rule — approved in mock review); overflow row « +3 en file d'attente » in tertiary.

### Generation card — [Créer mock](mockups/key-créer.html) / [Bibliothèque mock](mockups/key-bibliothèque.html)
- 12 px radius, {colors.surface} background, 1 px {colors.border}; media area on {colors.surface-raised}; native ratio preserved (capped heights per Layout & Spacing).
- Meta row: 8/12 padding, 12 px — model + ratio/duration secondary, cost **mono primary**, favorite ★ tertiary.
- Hover/focus-within action row: dark scrim strip at the media's bottom edge with raised chips (Télécharger · Variation · Utiliser comme référence · Voir) — visible on focus-within, not hover-only.
- Failed: {colors.status-error} icon + label, cause in secondary 12 px, **Relancer** = accent button, billed flag in mono tertiary; card persists in place.
- Focus: 2 px {colors.accent} outline, 2 px offset, on the whole card (focus-within).

### Prompt bar — [Créer mock](mockups/key-créer.html)
- Anchored as Créer's last element: {colors.surface} background, 1 px top {colors.border}, inner column 1200 px.
- **Reference slots** (4 typed): filled = {colors.surface-raised} fill, solid 1 px {colors.border-interactive}, thumbnail + slot label (500) + filename; empty = dashed 1 px {colors.border}, slot label + « + Ajouter » affordance (the keyboard path). Reference limit counter (« 1 / 4 références ») in mono tertiary.
- Prompt text: 13 px primary, 2-line min-height, accent text cursor.
- **Parameter chips**: 12 px, 5/10 padding, radius 8, 1 px {colors.border-interactive} (hover → {colors.border-interactive-hover}); label secondary + value primary, values in mono (ratio, duration, count).
- **Generate button**: {colors.accent} background, {colors.accent-contrast} text, 13 px / 600, radius 8, 8/14 padding; live cost inside in mono (lower opacity, same color).

### Fullscreen viewer — [Visionneuse mock](mockups/key-visionneuse.html)
- Scrim over the dimmed grid; media occupies ~⅔ left (16:9 video with native-style controls bar: play/pause, mute, duration in mono, progress); record panel fixed **380 px** on {colors.surface}: full prompt, model, seed (mono), parameters, reference thumbnails labeled by slot type, cost block (« Coût estimé » / « Coût réel », mono), « estimé » chip on variants without a returned figure.
- Actions: outline buttons (Réutiliser les paramètres · Variation · Télécharger · Utiliser comme référence), 1 px {colors.border-interactive}; focus ring 2 px {colors.accent} + 2 px offset; Escape hint « Échap pour fermer » in tertiary.

### Toasts — [Bibliothèque mock](mockups/key-bibliothèque.html)
- Bottom-right; {colors.surface-raised} background, 1 px {colors.border}, radius 12, 13 px; destructive confirmations carry an **Annuler** accent text-button; entrance animation disabled under reduced motion.

### Empty state — [Bibliothèque mock](mockups/key-bibliothèque.html) / [Dépenses mock](mockups/key-dépenses.html)
- Centered in the content column: 16 px secondary title (« Bibliothèque vide »), 13 px tertiary line, CTA outline button (« Créer ») using the Generate-button shape minus the fill (1 px {colors.border-interactive}).

### Spend blocks (Dépenses) — [Dépenses mock](mockups/key-dépenses.html)
- Breakdown rows (per provider / per model): name secondary · 6 px bar ({colors.surface-raised} fill on an {colors.app} track — **neutral, never accent**) · mono amount + mono share; the selected row is marked by a 2 px {colors.accent} left bar only.
- Day-bucket table: header tertiary 12 px, figures mono; totals equal gallery records exactly (AD-5).

## Do's and Don'ts

- ✅ Separate with a 1 px border — ❌ drop shadows, decorative gradients, tinted backgrounds.
- ✅ One rare accent (Generate, focus, selection) — ❌ accent on status colors, decorative badges, gratuitous color.
- ✅ Mono for every number — ❌ numbers in proportional type or decorative weights.
- ✅ Gray carries hierarchy — ❌ saturation to grab attention.
- ✅ Text on accent is always `#0B0B0D` — ❌ gray text or gray icons on accent surfaces (2.21:1).
- ✅ Interactive elements carry the `#6B6B74` boundary — ❌ relying on the decorative `#26262C` border alone to identify an input.
