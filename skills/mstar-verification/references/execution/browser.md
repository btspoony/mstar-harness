# Browser evidence

Load `ego-browser` (`ego-browser skill`) first; prefer it for interaction, DOM assertions and static screenshots while it reaches the surface; never substitute built-in/other tools. Use authorized context only.

## Stills

1. Bind scenario to build/head, input, viewport, theme and step; drive and assert DOM/state in `ego-browser`. Screenshots never replace assertions/readback.
2. Capture to `{HARNESS_DIR}/evidence/<run-id>[/<plan-id>]/{prototype,base,cp-<k>}/<attempt>/captures/<scenario-id>.png` (never `{SDD_DIR}/`); prototype baseline uses `prototype_file`; pair Base/CP unless `base_status` is `feature-absent` (`--base-reason`) or `not-applicable`.
3. Read back state; stills cannot prove persistence. Confirmed-prototype UI packs `--surface visual` with prototype/base/CP stills.

Fallback only when `ego-browser` is unavailable/refuses: `agent-browser` or headless Chromium for the same evidence kind; record why. Before exit explicitly close every fallback session (`agent-browser --session <id> close` or `browser.close()`), with `finally`/cleanup on errors/timeouts; verify no orphan `Google Chrome for Testing` remains. Otherwise repair or block.

## Flow video

Use an independent Playwright Chromium context: drive from the first action, acknowledge screencast frames and encode. Never pre-drive in `ego-browser`, attach to its bridge or splice sessions; `ego-browser` 2.2 cannot record reliably. Flow video has no fallback: repair or block.

## Privacy

Exclude credentials, tokens and personal data; note observed and unobserved states. Static frames cannot prove tab order, persistence or announced errors — add the smallest state check.
