---
name: Gris ADE
description: Multi-repo worktree AI development environment — one task, coordinated worktrees, zero destructive surprises.
colors:
  abyssal: "oklch(0.165 0.012 265)"
  deep-slate: "oklch(0.205 0.013 265)"
  tide-shelf: "oklch(0.24 0.014 265)"
  foam: "oklch(0.93 0.006 260)"
  sonar-gray: "oklch(0.6 0.016 260)"
  glacier: "oklch(0.78 0.075 255)"
  glacier-ink: "oklch(0.17 0.012 265)"
  signal-red: "oklch(0.66 0.18 25)"
  signal-red-wash: "oklch(0.66 0.18 25 / 15%)"
  buoy-green: "oklch(0.765 0.177 163)"
  buoy-green-wash: "oklch(0.696 0.17 162 / 15%)"
  beacon-amber: "oklch(0.828 0.189 84)"
  beacon-amber-wash: "oklch(0.769 0.188 70 / 15%)"
  hairline: "oklch(1 0 0 / 7%)"
  input-line: "oklch(1 0 0 / 12%)"
  hover-wash: "oklch(1 0 0 / 6%)"
  term-deep: "oklch(0.145 0.01 265)"
typography:
  display:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.25
  headline:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.25
  body:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  prose:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.65
  meta:
    fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, 'Cascadia Code', monospace"
    fontSize: "11px"
    fontWeight: 400
  microhead:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    letterSpacing: "0.05em"
  label:
    fontFamily: "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, 'Cascadia Code', monospace"
    fontSize: "10px"
    fontWeight: 500
    letterSpacing: "0.05em"
  chip:
    fontFamily: "ui-sans-serif, system-ui, sans-serif"
    fontSize: "9px"
    fontWeight: 500
    letterSpacing: "0.05em"
rounded:
  xs: "4px"
  sm: "3.2px"
  md: "5.2px"
  lg: "7.2px"
  xl: "12px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
components:
  button-primary:
    backgroundColor: "{colors.glacier}"
    textColor: "{colors.glacier-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "6px 16px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.foam}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "4px 12px"
  chip-ok:
    backgroundColor: "{colors.buoy-green-wash}"
    textColor: "{colors.buoy-green}"
    typography: "{typography.chip}"
    rounded: "{rounded.xs}"
    padding: "2px 6px"
  chip-pending:
    backgroundColor: "{colors.beacon-amber-wash}"
    textColor: "{colors.beacon-amber}"
    typography: "{typography.chip}"
    rounded: "{rounded.xs}"
    padding: "2px 6px"
  chip-danger:
    backgroundColor: "{colors.signal-red-wash}"
    textColor: "{colors.signal-red}"
    typography: "{typography.chip}"
    rounded: "{rounded.xs}"
    padding: "2px 6px"
  input-field:
    backgroundColor: "transparent"
    textColor: "{colors.foam}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "6px 8px"
  card-surface:
    backgroundColor: "{colors.deep-slate}"
    textColor: "{colors.foam}"
    rounded: "{rounded.lg}"
    padding: "12px"
  dialog-surface:
    backgroundColor: "{colors.deep-slate}"
    textColor: "{colors.foam}"
    rounded: "{rounded.xl}"
    padding: "20px"
---

# Design System: Gris ADE

## Overview

**Creative North Star: "The Tide Chart"**

Gris ADE is a navigator's instrument, not a dashboard. Like a tide chart, it makes invisible forces — repo boundaries, branch states, agent activity, cleanup risk — legible at a glance, in cold exact ink, without decoration. The whole shell is a single committed near-black theme with a cold blue cast: calm water, not a carnival. Information density is high and the chrome is quiet; every pixel either navigates or gets out of the way.

The aesthetic philosophy is *dense but never loud*. The base type size is small (13px), the chrome labels are smaller still (9–11px, often mono), and hierarchy comes from weight, spacing, and tonal steps rather than from size theatrics. Color is rationed: the ice-blue accent speaks only for primary actions and focus, status arrives as small tonal chips, and the one expressive color system — per-repo identity hues — exists because repo boundaries are the product.

Confirmed anti-references: candy-rounded SaaS, playful gradients, decorative illustration, marketing-style hero type, and any light theme (there is one committed dark theme, not a theme system).

**Key Characteristics:**
- Near-black cold-blue shell (OKLCH hue 265) with a faint radial glow bleeding from the top edge — depth without decoration
- Hairline borders (7% white) instead of shadows or dead space between regions
- Mono-first chrome: paths, refs, SHAs, branches, commands, and compact labels are monospace
- One chip primitive for all status (ok / pending / danger / neutral), 15% tonal wash over the shell
- Per-repo "pod marker" hue dots threading identity through sidebar, tabs, tables, and file tree
- Flat at rest: shadows exist only on floating UI (menus, dialogs, lightboxes)

## Colors

The palette is a cold OKLCH scale (hue ~265) from abyssal background to pale ice accent, plus a small set of semantic signal tones. Everything is derived from 14 tokens in `src/renderer/src/assets/main.css`; there is no second source of truth.

### Primary
- **Glacier** (oklch(0.78 0.075 255)): the single accent — primary action fills, focus rings, links in rendered markdown, active selection (at 30% alpha). Always paired with **Glacier Ink** (oklch(0.17 0.012 265)) as its foreground.

### Neutral
- **Abyssal** (oklch(0.165 0.012 265)): application background. Carries a fixed radial glow from the top edge (`oklch(0.24 0.03 265 / 55%)` fading out at 60%) — the shell's only atmospheric gesture.
- **Deep Slate** (oklch(0.205 0.013 265)): panel and card surfaces — sidebar, right panel, dialogs, table containers.
- **Tide Shelf** (oklch(0.24 0.014 265)): secondary/muted step — table header strip, inset fills.
- **Foam** (oklch(0.93 0.006 260)): primary text on all surfaces.
- **Sonar Gray** (oklch(0.6 0.016 260)): secondary text — labels, paths, placeholders, inactive tabs.
- **Hairline** (oklch(1 0 0 / 7%)): borders between regions and containers. **Input Line** (oklch(1 0 0 / 12%)): the slightly stronger stroke for form fields. **Hover Wash** (oklch(1 0 0 / 6%)): the universal hover state on rows and ghost buttons.
- **Term Deep** (oklch(0.145 0.01 265)): terminal surface — the one place darker than Abyssal.

### Signal tones
- **Buoy Green** (oklch(0.765 0.177 163)) on **Buoy Green Wash** (oklch(0.696 0.17 162 / 15%)): healthy/ready/clean states.
- **Beacon Amber** (oklch(0.828 0.189 84)) on **Beacon Amber Wash** (oklch(0.769 0.188 70 / 15%)): in-flight, waiting, dirty, attention.
- **Signal Red** (oklch(0.66 0.18 25)) on **Signal Red Wash** (oklch(0.66 0.18 25 / 15%)): broken, blocked, destructive. Destructive actions also use Signal Red directly for text.

### Pod markers (repo identity)
Each registered repo gets a deterministic hue from its name (FNV-1a hash × golden angle, `oklch(0.75 0.14 H)`), rendered as a small dot beside the repo name everywhere it appears, plus a 14% wash for backgrounds/underlines. The marker is computed, never chosen from a palette — identity through physics, not taste.

**The One Glacier Rule.** The ice-blue accent is reserved for primary actions, focus rings, and links. It never decorates, never appears in large fills beyond buttons and selections, and never competes with status tones. Its rarity is what makes a primary action findable on a dense screen.

**The Pod Marker Rule.** Repo identity is always the computed hue dot (or its wash). Never substitute a folder icon, a letter avatar, or a hand-picked brand color for it, and never recolor a repo to match surrounding chrome.

## Typography

**Display/Body Font:** system sans (ui-sans-serif, system-ui, sans-serif)
**Label/Mono Font:** ui-monospace, SF Mono, Menlo, Cascadia Code

**Character:** utilitarian and machined. The system has no display face and no decorative type; voice comes from the sans/mono pairing and aggressive size discipline. Sans is for human sentences; mono is for machine truth.

### Hierarchy
- **Display** (600, 16px, 1.25): dialog titles only ("New task"). Nothing else earns 16px.
- **Headline** (600, 15px, 1.25): screen header bars ("Mission control", "Review — Primary checkouts").
- **Body** (400, 13px, 1.5): the shell's default — buttons, rows, menus, settings prose. Rendered markdown reading view relaxes to 14px/1.65 for long-form comfort.
- **Meta** (400, 11px, mono): dense chrome rows — menu items, sync buttons, badges, file rows.
- **Microhead** (500, 12px, 0.05em, often uppercase): table and section headers, secondary buttons.
- **Label** (500, 10px, 0.05em, often uppercase, mono): sidebar meta, keyboard hints, compact badges.
- **Chip** (500, 9px, 0.05em, uppercase): the status-chip text.

**The 13-Pixel Rule.** Chrome lives at 9–11px, content at 13px, titles at 15–16px. There is no hero size and no clamp(); if a heading wants to be bigger than 16px, it is decoration and the answer is no.

**The Mono-for-Machines Rule.** Paths, git refs, SHAs, branch names, commands, and slugs are always monospace; human sentences are never monospace. A repo name is sans; its path is mono. This pairing is how a dense screen stays scannable.

## Layout

A three-region IDE shell under a tab strip, over a status bar:

- **Left sidebar** (~255px): workspace tree — workspaces, Primary, tasks, repos with pod markers. Compact rows, 13px names, 10px mono meta.
- **Main region**: tab strip (lowercase labels: `overview`, `mission control`, `board`, file names) over a context-scoped editor grid. Grids split into panes; inactive contexts stay mounted but hidden so terminals and editors never lose state.
- **Right panel** (resizable, ≥320px when showing Agents): Files / Git / Agents modes.
- **Status bar**: full-width hairline-topped strip — workspace, repo count, dirty/ahead indicators, context chip (`PRIMARY · LIVE CHECKOUT`), usage chips.

Density is the layout's thesis: table cells pad at 10–12px, panel sections at 8px, dialogs at 20px. The app is a desktop Electron shell designed for ~1440px; tables truncate with tooltips rather than wrapping, and dense regions scroll instead of paginating.

**The Dense-First Rule.** When a screen feels empty, the fix is more signal (another section, live data, a placeholder with guidance) — never bigger padding or larger type to fill space.

## Elevation & Depth

The system is flat by default. Depth is conveyed by tonal steps (Abyssal → Deep Slate → Tide Shelf), hairline borders, and the body's fixed top-edge glow — not by shadows on resting surfaces.

### Shadow Vocabulary
- **Menu Float** (`0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)` — shadow-lg): context menus, popovers, pickers. Signals "floating above the shell".
- **Dialog Float** (`0 25px 50px -12px rgb(0 0 0 / 0.25)` — shadow-2xl): modal dialogs and lightboxes over a `bg-black/60` backdrop. The heaviest elevation the system allows.

**The Flat-by-Default Rule.** No shadow may appear on a resting surface — not on cards, tables, panels, or chips. Shadows exist only when an element is physically floating over other UI, and only menus (shadow-lg) and modals (shadow-2xl) float.

## Shapes

The form language is slightly rounded engineering: small radii that take the edge off without ever becoming soft.

- Radius scale: a 4px utility step (the default `rounded`, used by chips and inline code pills) over tight steps (**3.2px** small controls, **5.2px** buttons/inputs, **7.2px** cards/tables), derived from a 0.45rem base.
- **Dialogs break the scale upward** (12px) as an elevation signal — the bigger radius says "modal", not "friendly".
- Pod markers, status dots, and dirty indicators are full circles.
- Containers are separated by hairline borders, not by shadow or generous whitespace; table and panel corners clip their content to the container radius.

**The Hairline Rule.** Region separation is a 7%-alpha line, full stop. If two areas need stronger separation, the answer is a tonal step in background, never a thicker border, a colored border, or a shadow.

**The Side-Tab Exception.** The one permitted thick stroke is the rendered-markdown blockquote marker (3px left edge in Hairline color): it marks quote *semantics* inside prose, not region separation, and it may never leak into chrome.

## Components

### Buttons
- **Shape:** gently rounded (5.2px)
- **Primary:** Glacier fill with Glacier Ink text (6px 16px padding, 13px medium). Hover: 90% opacity, no translation, no shadow. Disabled: 40% opacity + `cursor: not-allowed`.
- **Ghost:** transparent with a Hairline border (4–6px 12px padding, 11–13px), Hover Wash background on hover. This is the default button; Primary is the exception.
- **Destructive:** never a red button. Destructive actions are text/ghost buttons that turn Signal Red on hover, placed after a separator in menus, and always carry an explicit confirmation with precise consequences.

### Chips
- **Style:** the one status primitive — 9px uppercase text on a 15% tonal wash (Buoy Green / Beacon Amber / Signal Red / neutral Tide Shelf), 3.2px radius, 2px 6px padding. Every inline state label (CLEAN, DIRTY, ROOT, NOT RUN, READY…) renders through it.
- **State:** chips are descriptive, never clickable; actions live in adjacent buttons.

### Cards / Containers
- **Corner Style:** 7.2px (12px for dialogs)
- **Background:** Deep Slate on Abyssal; table headers get a Tide Shelf strip
- **Border:** Hairline, always; **Shadow:** none at rest (see Flat-by-Default)
- **Internal Padding:** 12px panels, 20px dialogs

### Inputs / Fields
- **Style:** transparent background with an Input Line stroke (12% white), 5.2px radius, 13px — mono (10–12px) when the content is a path, ref, branch, or command
- **Focus:** the stroke brightens to Glacier; no glow, no ring offset, no default browser outline
- **Disabled:** 40% opacity

### Navigation
- **Sidebar rows:** 13px names with pod markers; Hover Wash on hover; agent launchers and actions appear only on row hover; 10px mono meta (branch, badges) in Sonar Gray.
- **Tab strip:** lowercase labels; the active tab lifts with a Deep Slate fill against the strip; context tabs (`primary`) are plain text, closable tabs show their state (dirty dot).
- **Menus:** Deep Slate surface, 5.2px radius, Menu Float shadow, 11px rows with leading icons; destructive items last, after a separator, in Signal Red.

### Tables (signature)
- Compact data tables are the shell's workhorse: uppercase 10px Sonar Gray headers on a Tide Shelf strip, 13px rows separated by Hairlines, mono for path/ref columns. Cell content truncates with a tooltip rather than wrapping; horizontal scroll is acceptable only when task-scoped columns are active.

### Status bar (signature)
- A full-width strip of ambient truth: workspace, repo count, dirty/ahead counts, context chip highlighted in Beacon Amber when a live checkout is active, and provider usage chips — 10px mono, icons inline, every cryptic value carrying a tooltip.

## Do's and Don'ts

### Do:
- **Do** render every inline state through the one Chip primitive (The One Chip Rule) — ok, pending, danger, neutral; nothing else invents a status color.
- **Do** keep repo identity as the computed pod-marker dot, even next to file-type icons; the folder icon communicates entry type, the dot communicates repo.
- **Do** use mono for paths, refs, SHAs, branches, and commands (The Mono-for-Machines Rule), with truncation + tooltip instead of wrapping.
- **Do** show explicit loading and failure states for async and destructive operations; a failed status refresh shows an error chip, never eternal "loading…".
- **Do** keep every interactive element keyboard-reachable and visibly focused: a 1px Glacier outline on `:focus-visible` (keyboard-only), and hover-revealed actions must also appear when their row has `:focus-within` — a `hidden`-until-hover control inside a non-focusable row is an accessibility defect.
- **Do** place destructive actions last in menus, after a Hairline separator, in Signal Red, with a confirmation that states precise consequences.

### Don't:
- **Don't** add shadows to resting surfaces (The Flat-by-Default Rule) or borders stronger than Input Line (The Hairline Rule).
- **Don't** use the Glacier accent decoratively or at large fill areas (The One Glacier Rule); it is for primary actions, focus, and links only.
- **Don't** introduce type sizes above 16px, a second accent hue, rounded-candy radii, or a light theme (The 13-Pixel Rule; one committed dark theme).
- **Don't** hide repo boundaries: no flattening multi-repo identity into a single generic project color, icon, or label.
- **Don't** let empty space stay empty by stretching padding or type (The Dense-First Rule) — add signal or honest guidance instead.
