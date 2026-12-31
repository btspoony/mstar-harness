---
name: design-system
description: "Use before editing UI styles, tokens, primitives, or layout components in this repository: read DESIGN.md tokens, resolved fixture, surface patterns, and single-source rules. Read-only; no Morning Star CLI required."
sync_commit: "c4d3014b53628c0e89a591ef3c390f87f237d433"
kind: "design-system"
covered_paths:
  - "DESIGN.md"
  - "design-system/**"
source_refs: []
---

# design-system

Read-only guidance for UI and style changes in this repository. No Morning Star CLI, store, or plugin is required.

## 1. Read the token contract first

- Read `DESIGN.md` (and `DESIGN.dark.md` when present) at the repository root.
- Parse the YAML frontmatter first: it is the SSOT for `colors`, `typography`, `spacing`, `rounded`, `components`, and optional `geometry`, `surfacePatterns`, `primitiveGlobs`, and `designSystem`.
- If `designSystem.fixture` is declared, read that resolved JSON fixture for exact runtime token values; never hand-edit generated fixtures or stylesheets.

## 2. Enforce DS-first changes

- Reuse existing semantic tokens and component primitives. Do not patch consumer pages with arbitrary dimensions or inline overrides (such as `h-7.5` or `text-[13px]`).
- Inside `primitiveGlobs`, bind heights, font sizes, and radii to design-system tokens instead of hardcoded literals.
- Keep light and dark themes symmetric and preserve WCAG AA contrast (`>= 4.5:1` text, `>= 3.0:1` non-text/chart fills).
- If a change requires new density, control height, radius, or container grammar, propose a `Token & Pattern Delta` first instead of silently patching a single view.
