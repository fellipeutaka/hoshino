---
name: Hoshino Nova
description: A focused, neutral workspace for finding and organizing saved GitHub repositories.
colors:
  canvas: "oklch(1 0 0)"
  ink: "oklch(0.145 0 0)"
  surface: "oklch(1 0 0)"
  subtle-surface: "oklch(0.97 0 0)"
  muted-ink: "oklch(0.556 0 0)"
  line: "oklch(0.922 0 0)"
  focus: "oklch(0.708 0 0)"
  danger: "oklch(0.577 0.245 27.325)"
typography:
  body:
    fontFamily: '"Geist Variable", sans-serif'
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: '"Geist Variable", sans-serif'
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.25
  compact:
    fontFamily: '"Geist Variable", sans-serif'
    fontSize: "0.8rem"
    fontWeight: 500
    lineHeight: 1.25
  heading:
    fontFamily: '"Geist Variable", sans-serif'
    fontSize: "clamp(1.875rem, 4vw, 2.25rem)"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.025em"
rounded:
  sm: "0.375rem"
  md: "0.5rem"
  lg: "0.625rem"
  xl: "0.875rem"
spacing:
  sm: "0.5rem"
  md: "1rem"
  lg: "1.5rem"
  xl: "3rem"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.canvas}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0.5rem 0.75rem"
  button-outline:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "0.5rem 0.75rem"
  search-input:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0.5rem 0.75rem"
  repository-item:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: "0.75rem 1rem"
---

## Overview

Hoshino is a focused working surface for a developer's saved GitHub knowledge. The visual system uses the shadcn Base Nova defaults: a neutral canvas, a near-black primary action, quiet gray borders, and a restrained dark-mode counterpart.

The UI should feel like a well-made tool, not a marketing page. The repository index is the subject. Identity, authentication, synchronization, search, and filtering form one clear operating sequence, while loading, error, and empty states explain what the user can do next.

## Colors

- Use the semantic shadcn tokens from `src/styles.css`: `background`, `foreground`, `card`, `muted`, `primary`, `border`, `input`, and `ring`.
- The default theme is neutral and light; `.dark` provides the official dark counterpart.
- Use `primary` for the clearest action and links. Use `muted-foreground` for supporting copy, never for essential content.
- Use `destructive` only for errors or destructive actions. Do not introduce feature colors as decoration.
- Keep component classes semantic (`bg-card`, `text-muted-foreground`, `border-border`) so light and dark themes remain coherent.

## Typography

Geist is self-hosted through `@fontsource-variable/geist` and imported by the generated stylesheet. Body text is 1rem with a 1.5 line height. Labels are compact and medium-weight. Headings use a modest size step and tight tracking, with no oversized hero treatment on this operating surface.

## Layout

The home surface is a centered, full-height column capped at `max-w-6xl`. The header establishes product identity on the left and authentication/synchronization actions on the right, then separates the repository index with generous vertical rhythm. Search and owner filtering share a responsive two-column working panel and stack on narrow screens. Results remain a single readable list.

## Elevation & Depth

The system uses Base Nova's one-pixel borders and `shadow-sm` for the filter panel. Use elevation only to distinguish a working surface from the canvas. Avoid gradients, glass effects, decorative patterns, and custom shadow stacks unless a future surface has a concrete interaction reason.

## Shapes

The generated root radius is `0.625rem`; component radii derive from it through the shadcn `--radius-*` scale. Controls are compact and consistently rounded. Result rows use the Item component rather than bespoke cards. Focus rings use the semantic `ring` token and must remain visible for keyboard users.

## Components

- **Header:** A semantic `header` and `main` establish identity, purpose, and the two account actions without adding navigation chrome the product does not need.
- **Authentication action:** `Button` with a Lucide login/logout icon and an outline variant for the signed-in state.
- **Synchronization action:** `Button` with a spinner-compatible rotating icon, plus `Item` feedback for success and error.
- **Search:** `InputGroup` with `InputGroupAddon` and `InputGroupInput`; the search field is the primary control in the filter panel.
- **Owner filter:** Hamur `Combobox` with a clearable input, GitHub avatars, and an empty result message. Omit avatars in the signed-out demo so browsing owners makes no external requests.
- **Repository results:** `ItemGroup` and `Item` rendered as list items, with the repository link first and its description second.
- **Empty/loading/error states:** `Empty`, `Item`, and semantic live regions explain the current state and expose a next action when appropriate.

## Do's and Don'ts

### Do

- **Do** use the generated Base Nova CSS and semantic tokens as the visual source of truth.
- **Do** compose existing shadcn components before introducing new markup.
- **Do** keep the repository name and description visually ahead of interface chrome.
- **Do** preserve keyboard focus, live-region announcements, and meaningful labels.
- **Do** keep the layout useful at mobile widths without hiding the search workflow.

### Don't

- **Don't** reintroduce the removed sea/lagoon palette, amber observatory theme, or custom global gradients.
- **Don't** use raw `button`, `input`, `select`, or `textarea` controls where a project component exists.
- **Don't** use literal color utilities or hard-code a light-only color.
- **Don't** fabricate repository metadata, counts, testimonials, or product claims.
- **Don't** turn this operating surface into a hero, dashboard mosaic, or decorative card grid.
