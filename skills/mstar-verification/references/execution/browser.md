# Browser evidence

Load `ego-browser` (`ego-browser skill`) first; prefer it for interaction, DOM assertions and static screenshots while it reaches the surface; never substitute built-in/other tools. Use authorized context only.

## Stills

1. Bind scenario to build/head, input, viewport, theme and step; assert DOM/state in `ego-browser`. Stills never replace assertions.
2. Capture to `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/{prototype,base,cp-<k>}/<attempt>/captures/<scenario-id>.png` (never `{SDD_DIR}/`) plus `design-metrics.json` (`viewport`, `theme`, `body`, `controls`, `table`, `card`, `badge`, `overflow`); pair Base/CP unless `feature-absent` (`--base-reason`) or `not-applicable`.
3. Read back state. Confirmed-prototype UI packs `--surface visual` with prototype/base/CP stills and metrics.

Fallback only when `ego-browser` is unavailable: `agent-browser` or headless Chromium; note why. Close every fallback session (`agent-browser --session <id> close` or `browser.close()`) in `finally`/cleanup; confirm no orphan Chromium remains.

## Flow video

Use an independent Playwright Chromium context: drive from the first action, acknowledge screencast frames and encode. Never pre-drive in `ego-browser`, attach to its bridge or splice sessions; `ego-browser` 2.2 cannot record reliably. Flow video has no fallback: repair or block.

## Privacy

Exclude credentials, tokens and personal data; note observed and unobserved states. Static frames cannot prove tab order, persistence or announced errors — add the smallest state check.
