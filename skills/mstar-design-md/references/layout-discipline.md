# Layout & Interaction Discipline

Default composition rules for the body section defined in `design-md-spec.md` §2.10. An implementation reads these when the project's `DESIGN.md` is silent; a project overrides one only by recording the rule, its replacement, and the reason in its own body.

## Why these exist

Tokens fix values; they do not fix composition. Generators still converge on the same habits: a frame around every block, a subtitle or tagline under every heading, a gradient to look current, and a menu that switches on the way to its submenu. These rules remove the composition failure a token list cannot catch.

## Layout

- No card in a card and no extra dividers. One surface level per information block; a nested border or shadow used to group content is a defect.
- No taglines, subtitles, secondary labels, or copy that explains the interface.
- Separate levels with alignment and spacing only. A block that needs a sentence to explain its place has the wrong hierarchy.

## Color and whitespace

- Area budget: roughly 90% neutral (`background-*`, `gray-*`), roughly 10% accent. Accent marks the primary action or the one key value on the view.
- No gradients, saturated fills, neon, or decorative multi-layer shadows.
- Weight and contrast carry hierarchy: headings heavier and higher-contrast against the current surface; body lighter and lower-contrast while staying readable.
- Leave space empty rather than filling it; start near 1.5x a typical page's padding, then tighten only where density is required.

## Type, grid, icons

- Every spacing value is a whole multiple of `spacing.base`; `7px` or `13px` is a defect.
- Font size and text color come from the frontmatter tokens; never set them by hand.
- Icons share one optical size inside one transparent square frame with one stroke width (a common default is an 18px glyph at 1.5px stroke inside a 24px frame), so a row of icons shares one center line. The glyph library is a project choice.

## Interaction

- Reveal secondary actions by intent: on devices with a pointer, hide row-level and input-level secondary buttons until the pointer approaches, the row gains focus, or its region scrolls into view; keep the primary action always visible. Where hover does not exist, keep those actions visible or expose them through an explicit action menu — never hover-only.
- Desktop multi-level menus need an open delay, a close delay, and a safe triangle together. While the pointer travels from the parent item toward the open submenu, hold that submenu and do not switch to the items it passes over.

## Acceptance

The rendered page is the standard, not the values in the code. After writing UI, open the real page and check alignment, wrapping, whitespace, and overlap: code that says "40px, centered" still draws a label spilling its border. Converging that rendered result onto a tracked baseline is the parity workflow in `mstar-design-system`.
