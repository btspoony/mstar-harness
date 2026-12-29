# Browser evidence

Load `ego-browser` (`ego-browser skill`) first; prefer it for interaction, DOM assertions and static screenshots while it reaches the surface; never substitute built-in/other tools. Use authorized context only.

## Stills

1. Bind scenario to build/head, input, viewport, theme and step; assert DOM/state in `ego-browser`. Stills never replace assertions.
2. Save stills to `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/{prototype,base,cp-<k>}/<attempt>/captures/<scenario>.png` (never `{SDD_DIR}/`) and `<attempt>/design-metrics.json` (numeric px, `controls` keys, `[top,right,bottom,left]` borders): `{"body":{"fontSizePx":13},"controls":{"inputPx":30},"table":{"rowHeightPx":40},"card":{"borderRadiusPx":6,"borders":["1px","1px","1px","1px"]},"badge":{"fontSizePx":11},"overflow":{"scrollWidth":1440,"innerWidth":1440}}`. Pair Base/CP unless `feature-absent` (`--base-reason`) or `not-applicable`.
3. Read back state. Visual UI packs `--surface visual` with prototype/base/CP stills and metrics.

Fallback only if `ego-browser` is unavailable: `agent-browser` or headless Chromium; note why. Close sessions (`agent-browser --session <id> close` or `browser.close()`) in `finally`; verify no orphan Chromium.

## Flow video

Use an independent Playwright Chromium context: drive from action one, ack screencast frames, encode. Never pre-drive in `ego-browser` or splice sessions; `ego-browser` 2.2 cannot record reliably. No fallback: repair or block.

## Privacy

Exclude credentials, tokens and personal data; note observed and unobserved states. Static frames miss tab order, persistence and announced errors — add a minimal state check.
