# Browser evidence

Read the current `ego-browser` skill and run its version-matched guide before a browser task. Use the user's authorized tab or a project-owned local context; opening another tab or environment needs matching authorization.

## Still of a display or interactive form

1. Bind scenario to build/head, input, viewport, theme, and step.
2. Drive the surface in `ego-browser`; keep it interactive rather than forcing a recorder.
3. Capture to `{HARNESS_DIR}/evidence/<workflow-id>/{base,cp-<k>}/<attempt>/captures/<scenario-id>.png` (never `{SDD_DIR}/`), pairing Base/CP unless `base_status` is `feature-absent` (`--base-reason`) or `not-applicable`.
4. Read back state; stills alone cannot prove persistence.

If `ego-browser` is unavailable or refuses, use `agent-browser` or headless Chromium for the same still and record why. If none can reach it, repair or block.

## Flow video

Use an independent Playwright Chromium context for the full flow (drives first action, acknowledges screencast frames, encodes clip). Never pre-drive in `ego-browser`, attach to its bridge, or splice sessions.

`ego-browser` 2.2 exposes no stable continuous-recording API and its restricted CDP bridge drops screencast acknowledgements; treat it as stills/interaction only. Flow videos have no automated fallback: repair recording or block (never substitute a still). Recordly is human-only polish, not an agent fallback.

## Privacy and coverage

Exclude credentials, tokens, and personal data. Note observed transitions and unobserved states; static frames cannot prove tab order, persistence, or announced errors — add the smallest transition or accessible-state check.
